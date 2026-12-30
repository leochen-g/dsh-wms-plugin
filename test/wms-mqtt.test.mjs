import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { makeClientId, reconnectDelayMs, WmsMqttClient } from '../src/channels/wms/mqtt-client.mjs';

class FakeClient extends EventEmitter {
  constructor() {
    super();
    this.subscribed = [];
    this.published = [];
    this.ended = false;
    this.failSubscribe = false;
    this.failPublish = false;
  }
  subscribe(topic, options, cb) {
    this.subscribed.push({ topic, options });
    cb(this.failSubscribe ? new Error('subscribe failed') : null);
  }
  publish(topic, body, options, cb) {
    this.published.push({ topic, body, options });
    cb(this.failPublish ? new Error('publish failed') : null);
  }
  end() { this.ended = true; }
}

const baseConfig = {
  host: 'broker.local',
  port: 1883,
  username: 'u',
  password: 'p',
  clientId: 'cid',
  reciveTopic: 'recv',
  sendTopic: 'send',
};

test('makeClientId appends a random suffix', () => {
  assert.match(makeClientId('abc'), /^abc-[0-9a-f]{6}$/);
  assert.notEqual(makeClientId('abc'), makeClientId('abc'));
});

test('reconnectDelayMs backs off exponentially and caps at 60s', () => {
  assert.equal(reconnectDelayMs(1000, 0, { random: () => 0.5 }), 1000);
  assert.equal(reconnectDelayMs(1000, 1, { random: () => 0.5 }), 2000);
  assert.equal(reconnectDelayMs(1000, 2, { random: () => 0.5 }), 4000);
  assert.equal(reconnectDelayMs(1000, 20, { random: () => 0.5 }), 60_000);
  assert.ok(reconnectDelayMs(1000, 0, { random: () => 1 }) > 1000);
});

test('WmsMqttClient connects, subscribes, receives messages and publishes', async () => {
  const created = [];
  const messages = [];
  const states = [];
  const client = new WmsMqttClient({
    fetchConfig: async () => baseConfig,
    onMessage: (raw) => messages.push(raw),
    onStateChange: (event) => states.push(event.state),
    mqttConnect: (url, options) => {
      const fake = new FakeClient();
      created.push({ url, options, fake });
      queueMicrotask(() => fake.emit('connect'));
      return fake;
    },
    random: () => 0.5,
  });
  assert.equal(await client.start(), true);
  assert.equal(client.connected, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'mqtt://broker.local:1883');
  assert.equal(created[0].options.username, 'u');
  assert.equal(created[0].options.clean, true);
  assert.equal(created[0].options.reconnectPeriod, 0);
  assert.match(created[0].options.clientId, /^cid-[0-9a-f]{6}$/);
  assert.deepEqual(created[0].fake.subscribed, [{ topic: 'recv', options: { qos: 1 } }]);

  created[0].fake.emit('message', 'recv', Buffer.from('{"a":1}'));
  created[0].fake.emit('message', 'other', Buffer.from('{"a":2}'));
  assert.deepEqual(messages, ['{"a":1}']);

  await client.publish({ isGroup: false, contactId: 'wxid_a', messages: [] });
  assert.equal(created[0].fake.published[0].topic, 'send');
  assert.equal(created[0].fake.published[0].options.qos, 1);
  assert.deepEqual(JSON.parse(created[0].fake.published[0].body), {
    isGroup: false, contactId: 'wxid_a', messages: [],
  });
  await client.stop();
  assert.equal(client.connected, false);
  assert.equal(created[0].fake.ended, true);
});

test('publish fails when not connected', async () => {
  const client = new WmsMqttClient({
    fetchConfig: async () => baseConfig,
    mqttConnect: () => new FakeClient(),
  });
  await assert.rejects(client.publish({}), /not connected/);
  await client.stop();
});

test('reconnect refetches config and ignores stale client events', async () => {
  let fetches = 0;
  const created = [];
  const messages = [];
  const delays = [];
  const client = new WmsMqttClient({
    fetchConfig: async () => {
      fetches += 1;
      return { ...baseConfig, clientId: `cid-${fetches}` };
    },
    onMessage: (raw) => messages.push(raw),
    mqttConnect: (url, options) => {
      const fake = new FakeClient();
      created.push({ url, options, fake });
      queueMicrotask(() => fake.emit('connect'));
      return fake;
    },
    reconnectBaseDelayMs: 0,
    random: () => 0.5,
    setTimeoutImpl: (fn) => {
      delays.push(fn);
      return { unref() {} };
    },
    clearTimeoutImpl: () => {},
  });
  assert.equal(await client.start(), true);
  assert.equal(created.length, 1);

  // 断开旧连接 → 触发重连调度
  created[0].fake.emit('close');
  assert.equal(client.connected, false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(delays.length, 1);
  delays.shift()();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(created.length, 2);
  assert.equal(fetches, 2);
  assert.match(created[1].options.clientId, /^cid-2-[0-9a-f]{6}$/);
  assert.equal(client.connected, true);

  // 旧 client 的消息回调不应再进入 handler
  created[0].fake.emit('message', 'recv', Buffer.from('stale'));
  created[1].fake.emit('message', 'recv', Buffer.from('fresh'));
  assert.deepEqual(messages, ['fresh']);
  await client.stop();
});

test('gives up after max reconnect attempts', async () => {
  let fetches = 0;
  const delays = [];
  let exhausted = null;
  const client = new WmsMqttClient({
    fetchConfig: async () => {
      fetches += 1;
      throw new Error('config down');
    },
    maxAttempts: 2,
    reconnectBaseDelayMs: 0,
    random: () => 0.5,
    onExhausted: (error) => { exhausted = error; },
    setTimeoutImpl: (fn) => {
      delays.push(fn);
      return { unref() {} };
    },
    clearTimeoutImpl: () => {},
  });
  const run = client.start();
  // 首轮失败后进入定时器调度
  await new Promise((resolve) => setTimeout(resolve, 0));
  while (fetches < 3) {
    assert.equal(delays.length > 0, true);
    delays.shift()();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(fetches, 3);
  assert.equal(await run, false);
  assert.match(exhausted.message, /exhausted \(2\)/);
  await client.stop();
});
