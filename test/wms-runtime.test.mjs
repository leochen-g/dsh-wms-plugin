import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { WmsController } from '../src/channels/wms/wms-controller.mjs';
import { WmsRuntime } from '../src/channels/wms/wms-runtime.mjs';
import { WmsStateStore } from '../src/channels/wms/state-store.mjs';
import { createWmsRpcHandler } from '../plugin-src/host/channels/wms/rpc.mjs';

const MQTT_CONFIG = {
  host: 'broker.local',
  port: 1883,
  username: 'u',
  password: 'p',
  clientId: 'cid',
  reciveTopic: 'recv',
  sendTopic: 'send',
  robotId: 'wxid_bot',
};

class FakeMqtt extends EventEmitter {
  constructor() { super(); this.published = []; this.subscribed = []; }
  subscribe(topic, options, cb) { this.subscribed.push(topic); cb(null); }
  publish(topic, body, options, cb) { this.published.push({ topic, body: JSON.parse(body) }); cb(null); }
  end() {}
}

function fakeFetchImpl() {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => MQTT_CONFIG,
  });
}

test('WmsRuntime sends text as sendTopic payloads and splits long messages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wms-runtime-'));
  try {
    const state = await new WmsStateStore(join(dir, 'state.json')).load();
    const fake = new FakeMqtt();
    const runtime = new WmsRuntime({
      config: {
        name: 'default', apiKey: 'key', apiBaseUrl: 'https://api.example.com',
        maxMessageChars: 5, maxReconnectAttempts: 1, reconnectBaseDelayMs: 0,
      },
      harness: {},
      state,
      fetchImpl: fakeFetchImpl(),
      mqttConnect: () => { queueMicrotask(() => fake.emit('connect')); return fake; },
    });
    await runtime.start();
    assert.equal(runtime.robotId, 'wxid_bot');
    await runtime.sendText({ chatId: 'wxid_user' }, '123456');
    assert.equal(fake.published.length, 2);
    assert.deepEqual(fake.published[0].body, {
      isGroup: false, contactId: 'wxid_user', messages: [{ type: 1, content: '12345' }],
    });
    assert.deepEqual(fake.published[1].body.messages, [{ type: 1, content: '6' }]);

    await runtime.sendText({ chatId: 'group:room@1' }, 'hi');
    assert.deepEqual(fake.published[2].body, {
      isGroup: true, groupId: 'room@1', messages: [{ type: 1, content: 'hi' }],
    });
    await runtime.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('WmsRuntime sends local image artifacts as type 3 base64 (never a local path)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wms-runtime-'));
  try {
    const state = await new WmsStateStore(join(dir, 'state.json')).load();
    const fake = new FakeMqtt();
    const runtime = new WmsRuntime({
      config: {
        name: 'jarvis', apiKey: 'key', apiBaseUrl: 'https://api.example.com',
        maxMediaBytes: 1024, maxReconnectAttempts: 1, reconnectBaseDelayMs: 0,
      },
      harness: {},
      state,
      fetchImpl: fakeFetchImpl(),
      mqttConnect: () => { queueMicrotask(() => fake.emit('connect')); return fake; },
    });
    await runtime.start();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await runtime.sendImage({ chatId: 'jarvis/wxid_user' }, {
      fileName: '/tmp/result.png', mediaType: 'image/png', bytes,
    });
    assert.deepEqual(fake.published[0].body, {
      isGroup: false,
      contactId: 'wxid_user',
      messages: [{ type: 3, url: bytes.toString('base64') }],
    });

    await runtime.sendImage({ chatId: 'jarvis/group:room@1' }, {
      fileName: 'result.png', mediaType: 'image/png', data: new Uint8Array(bytes),
    });
    assert.deepEqual(fake.published[1].body, {
      isGroup: true,
      groupId: 'room@1',
      messages: [{ type: 3, url: bytes.toString('base64') }],
    });

    await assert.rejects(
      runtime.sendImage({ chatId: 'wxid_user' }, { fileName: 'a.txt', mediaType: 'text/plain', bytes: Buffer.from('x') }),
      (error) => error.code === 'artifact-provider-rejected',
    );
    await assert.rejects(
      runtime.sendImage({ chatId: 'wxid_user' }, { fileName: 'a.png', mediaType: 'image/png', bytes: Buffer.alloc(0) }),
      (error) => error.code === 'artifact-empty',
    );
    await assert.rejects(
      runtime.sendImage({ chatId: 'wxid_user' }, { fileName: 'a.png', mediaType: 'image/png', bytes: Buffer.alloc(1025) }),
      (error) => error.code === 'artifact-too-large',
    );
    await runtime.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('WmsRuntime admits inbound messages and drops self echo / unaddressed group messages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wms-runtime-'));
  try {
    const state = await new WmsStateStore(join(dir, 'state.json')).load();
    const fake = new FakeMqtt();
    const runtime = new WmsRuntime({
      config: {
        name: 'default', apiKey: 'key', apiBaseUrl: 'https://api.example.com',
        allowedUsers: ['wxid_user'], groupPolicy: 'allowlist', groups: ['room@1'],
        requireMention: true, maxReconnectAttempts: 1, reconnectBaseDelayMs: 0,
      },
      harness: {},
      state,
      fetchImpl: fakeFetchImpl(),
      mqttConnect: () => { queueMicrotask(() => fake.emit('connect')); return fake; },
    });
    await runtime.start();
    const received = [];
    runtime.bridge.accept = (message) => { received.push(message); return Promise.resolve(); };

    const base = {
      robotId: 'wxid_bot', senderId: 'wxid_user', senderName: '小明',
      messageId: 'm-1', type: '文字', timestamp: 1,
    };
    fake.emit('message', 'recv', Buffer.from(JSON.stringify({ ...base, content: 'hello' })));
    fake.emit('message', 'recv', Buffer.from(JSON.stringify({ ...base, content: 'echo', isMyself: true })));
    fake.emit('message', 'recv', Buffer.from(JSON.stringify({ ...base, content: 'no mention', isGroup: true, groupId: 'room@1' })));
    fake.emit('message', 'recv', Buffer.from(JSON.stringify({ ...base, content: '@wxid_bot hi', isGroup: true, groupId: 'room@1', isGroupMention: true })));
    fake.emit('message', 'recv', Buffer.from(JSON.stringify({ ...base, content: 'other group', isGroup: true, groupId: 'room@2', isGroupMention: true })));
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(received.length, 2);
    assert.equal(received[0].kind, 'direct');
    assert.equal(received[0].content, 'hello');
    assert.equal(received[1].kind, 'group');
    assert.equal(received[1].conversationId, 'room@1');
    assert.equal(received[1].replyTarget.chatId, 'group:room@1');
    assert.equal(runtime.status.lastRejectedReason, 'group_not_allowlisted');
    await runtime.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function makeAccount(name, apiKey = `key-${name}`) {
  return {
    name, apiKey, apiBaseUrl: 'https://api.example.com',
    allowedUsers: [], groups: [], groupAllowedChats: [], groupPolicy: 'open',
    groupAllowFrom: [], requireMention: false, freeResponseGroups: [],
    maxReconnectAttempts: 10, reconnectBaseDelayMs: 2000, replyTimeoutMs: 600000,
    maxMessageChars: 4000, maxMediaBytes: 1024,
  };
}

function fakeRuntimeFactory({ connected = true } = {}) {
  const created = [];
  const createRuntime = async (account) => {
    const runtime = {
      account: account.name,
      started: false,
      stopped: false,
      state: {},
      status: {
        ready: true,
        connectionState: connected ? 'connected' : 'connecting',
        lastError: null,
        bridge: { messagesReceived: 0 },
        connectedAt: connected ? 1 : null,
      },
      async start() { this.started = true; },
      async stop() { this.stopped = true; },
      async sendText() { return { deliveryOutcome: 'sent' }; },
    };
    created.push(runtime);
    return runtime;
  };
  return { created, createRuntime };
}

test('WmsController initializes, reports status and handles account lifecycle', async () => {
  let accounts = [makeAccount('default')];
  const saved = [];
  const removed = [];
  const deletedStates = [];
  const { created, createRuntime } = fakeRuntimeFactory();
  const controller = new WmsController({
    accounts: () => accounts,
    createRuntime,
    saveAccount: async (payload) => { saved.push(payload); },
    removeAccount: async (name) => {
      removed.push(name);
      accounts = accounts.filter((a) => a.name !== name);
    },
    deleteState: async ({ botId }) => { deletedStates.push(botId); },
  });
  const status = await controller.initialize();
  assert.equal(status.totals.configured, 1);
  assert.equal(status.totals.connected, 1);
  assert.equal(status.bots[0].botId, 'default');
  assert.equal(status.bots[0].state, 'connected');
  assert.equal(created.length, 1);

  // 再次 initialize 不重复启动
  await controller.initialize();
  assert.equal(created.length, 1);

  await controller.addBot({ name: 'shop', apiKey: 'key-shop' });
  assert.equal(saved[0].name, 'shop');
  assert.equal(saved[0].apiKey, 'key-shop');

  accounts = [makeAccount('default'), makeAccount('shop')];
  await controller.initialize();
  assert.equal(controller.status().totals.configured, 2);
  assert.equal(created[1].account, 'shop');

  const reconnected = await controller.reconnectBot('shop');
  assert.equal(reconnected.totals.connected, 2);
  const after = await controller.deleteBot('shop', { confirm: true });
  assert.equal(after.totals.configured, 1);
  assert.deepEqual(removed, ['shop']);
  assert.deepEqual(deletedStates, ['shop']);
  assert.equal(created[1].stopped, true);

  await assert.rejects(controller.deleteBot('default'), /confirm=true/);
  await assert.rejects(controller.reconnectBot('missing'), /找不到微秘书账号/);
  await controller.close();
});

test('WMS RPC handler validates payloads and wraps results', async () => {
  const calls = [];
  const controller = {
    status: async () => ({ bots: [], totals: { configured: 0, connected: 0 } }),
    addBot: async (payload) => { calls.push(['add', payload]); return { bots: [], totals: { configured: 1, connected: 0 } }; },
    reconnectBot: async (botId, options) => { calls.push(['reconnect', botId, options]); return { bots: [], totals: { configured: 1, connected: 1 } }; },
    deleteBot: async (botId) => { calls.push(['delete', botId]); return { bots: [], totals: { configured: 0, connected: 0 } }; },
  };
  const handler = createWmsRpcHandler(controller, { logger: { warn() {} } });

  const status = await handler('connection.status', {});
  assert.equal(status.ok, true);
  assert.equal(status.value.totals.configured, 0);

  const added = await handler('bot.add', { botId: 'shop', apiKey: 'k' });
  assert.equal(added.ok, true);
  assert.deepEqual(calls[0], ['add', { botId: 'shop', name: 'shop', apiKey: 'k' }]);

  const invalidName = await handler('bot.add', { botId: 'bad name', apiKey: 'k' });
  assert.equal(invalidName.ok, false);
  assert.equal(invalidName.error.code, 'invalid-bot-id');

  const missingKey = await handler('bot.add', { botId: 'shop' });
  assert.equal(missingKey.error.code, 'invalid-api-key');

  const reconnected = await handler('bot.reconnect', { botId: 'shop', sendTest: true });
  assert.equal(reconnected.ok, true);
  assert.deepEqual(calls[1], ['reconnect', 'shop', { sendTest: true }]);

  const badDelete = await handler('bot.delete', { botId: 'shop' });
  assert.equal(badDelete.error.code, 'confirmation-required');

  const deleted = await handler('bot.delete', { botId: 'shop', confirm: true });
  assert.equal(deleted.ok, true);
  assert.deepEqual(calls[2], ['delete', 'shop']);

  const unknown = await handler('nope', {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'unknown-endpoint');

  const aborted = new AbortController();
  aborted.abort();
  assert.equal((await handler('connection.status', {}, aborted.signal)).error.code, 'cancelled');
});


test('WmsRuntime strips the account prefix from reply targets before publishing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wms-runtime-'));
  try {
    const state = await new WmsStateStore(join(dir, 'state.json')).load();
    const fake = new FakeMqtt();
    const runtime = new WmsRuntime({
      config: {
        name: 'jarvis', apiKey: 'key', apiBaseUrl: 'https://api.example.com',
        maxReconnectAttempts: 1, reconnectBaseDelayMs: 0,
      },
      harness: {},
      state,
      fetchImpl: fakeFetchImpl(),
      mqttConnect: () => { queueMicrotask(() => fake.emit('connect')); return fake; },
    });
    await runtime.start();
    await runtime.sendText({ chatId: 'jarvis/wxid_123' }, 'hi');
    assert.equal(fake.published[0].body.contactId, 'wxid_123');
    await runtime.sendText({ chatId: 'jarvis/group:room@1' }, 'hi');
    assert.equal(fake.published[1].body.groupId, 'room@1');
    await runtime.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
