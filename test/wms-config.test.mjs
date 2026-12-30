import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  WmsConfigStore,
  normalizeAccountSettings,
  resolveAccountSettings,
} from '../src/channels/wms/config.mjs';

test('normalizeAccountSettings accepts snake_case and camelCase keys', () => {
  const settings = normalizeAccountSettings({
    name: 'shop',
    api_key: 'key-1',
    api_base_url: 'https://api.example.com',
    allowed_users: 'wxid_a, wxid_b',
    group_policy: 'ALLOWLIST',
    groups: ['room1'],
    group_allow_from: ['小明'],
    require_mention: 'true',
  });
  assert.equal(settings.name, 'shop');
  assert.equal(settings.apiKey, 'key-1');
  assert.equal(settings.apiBaseUrl, 'https://api.example.com');
  assert.deepEqual(settings.allowedUsers, ['wxid_a', 'wxid_b']);
  assert.equal(settings.groupPolicy, 'allowlist');
  assert.deepEqual(settings.groups, ['room1']);
  assert.deepEqual(settings.groupAllowFrom, ['小明']);
  assert.equal(settings.requireMention, true);
  assert.equal(settings.maxReconnectAttempts, 10);
});

test('normalizeAccountSettings rejects invalid account names', () => {
  assert.throws(() => normalizeAccountSettings({ name: 'bad name' }), /invalid account name/);
  assert.throws(() => normalizeAccountSettings({ name: 'a/b' }), /invalid account name/);
  assert.throws(() => normalizeAccountSettings({ name: 'x'.repeat(33) }), /invalid account name/);
});

test('resolveAccountSettings merges env, plugin config and stored accounts', () => {
  const accounts = resolveAccountSettings({
    pluginConfig: {
      apiBaseUrl: 'https://plugin.example.com',
      requireMention: true,
      accounts: [{ name: 'shop', apiKey: 'key-shop' }],
    },
    storedAccounts: [{ name: 'shop', apiKey: 'key-shop-2', allowedUsers: ['wxid_x'] }],
    env: {
      WMS_CHAT_API_KEY: 'key-default',
      WMS_CHAT_ALLOWED_USERS: 'wxid_env',
      WMS_CHAT_MAX_RECONNECT_ATTEMPTS: '3',
      WMS_CHAT_RECONNECT_BASE_DELAY: '5',
    },
  });
  assert.equal(accounts.length, 2);
  const byName = Object.fromEntries(accounts.map((a) => [a.name, a]));
  assert.equal(byName.default.apiKey, 'key-default');
  assert.equal(byName.default.apiBaseUrl, 'https://plugin.example.com');
  assert.deepEqual(byName.default.allowedUsers, ['wxid_env']);
  assert.equal(byName.default.requireMention, true);
  assert.equal(byName.default.maxReconnectAttempts, 3);
  assert.equal(byName.default.reconnectBaseDelayMs, 5000);
  assert.equal(byName.shop.apiKey, 'key-shop-2');
  assert.deepEqual(byName.shop.allowedUsers, ['wxid_x']);
});

test('resolveAccountSettings drops accounts without apiKey', () => {
  assert.deepEqual(resolveAccountSettings({ pluginConfig: { accounts: [{ name: 'x' }] }, env: {} }), []);
});

test('WmsConfigStore persists and reloads accounts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-wms-config-'));
  try {
    const path = join(dir, 'config.json');
    const store = await new WmsConfigStore(path).load();
    assert.deepEqual(store.list(), []);
    await store.upsert({ name: 'default', apiKey: 'key-1', allowedUsers: ['wxid_a'] });
    await store.upsert({ name: 'shop', apiKey: 'key-2' });

    const reloaded = await new WmsConfigStore(path).load();
    assert.equal(reloaded.list().length, 2);
    assert.equal(reloaded.get('default').apiKey, 'key-1');
    assert.deepEqual(reloaded.get('default').allowedUsers, ['wxid_a']);
    assert.equal(await reloaded.remove('shop'), true);
    assert.equal(await reloaded.remove('missing'), false);
    assert.equal((await new WmsConfigStore(path).load()).list().length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
