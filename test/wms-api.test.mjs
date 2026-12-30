import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseWmsConfigResponse,
  fetchWmsMqttConfig,
  stripScheme,
  WmsConfigError,
} from '../src/channels/wms/wms-api.mjs';

const VALID = {
  host: 'mqtt.example.com',
  port: 1883,
  username: 'user',
  password: 'pass',
  clientId: 'client-1',
  reciveTopic: 'recv-topic',
  sendTopic: 'send-topic',
};

test('stripScheme removes mqtt:// and tcp:// prefixes', () => {
  assert.equal(stripScheme('mqtt://broker.local'), 'broker.local');
  assert.equal(stripScheme('tcp://broker.local/'), 'broker.local');
  assert.equal(stripScheme('broker.local'), 'broker.local');
});

test('parseWmsConfigResponse accepts a valid response and strips scheme from host', () => {
  const parsed = parseWmsConfigResponse({ ...VALID, host: 'mqtt://broker.local', robotId: 'wxid_bot' });
  assert.equal(parsed.host, 'broker.local');
  assert.equal(parsed.port, 1883);
  assert.equal(parsed.clientId, 'client-1');
  assert.equal(parsed.robotId, 'wxid_bot');
});

test('parseWmsConfigResponse rejects non-objects, missing fields, and business errors', () => {
  assert.throws(() => parseWmsConfigResponse(null), WmsConfigError);
  assert.throws(() => parseWmsConfigResponse([]), WmsConfigError);
  assert.throws(
    () => parseWmsConfigResponse({ ...VALID, reciveTopic: '' }),
    /missing field "reciveTopic"/,
  );
  assert.throws(
    () => parseWmsConfigResponse({ code: 403, msg: '请检查apiKey是否填写错误' }),
    /WMS backend rejected the request \(code 403\)/,
  );
  assert.throws(
    () => parseWmsConfigResponse({ ...VALID, port: 'abc' }),
    /invalid port/,
  );
  assert.throws(
    () => parseWmsConfigResponse({ ...VALID, port: 0 }),
    /invalid port/,
  );
});

test('fetchWmsMqttConfig requests the expected URL with encoded apiKey', async () => {
  let requested;
  const fetchImpl = async (url, options) => {
    requested = { url, options };
    return { ok: true, status: 200, json: async () => VALID };
  };
  const config = await fetchWmsMqttConfig({
    apiBaseUrl: 'https://api.example.com/',
    apiKey: 'a b&c',
    fetchImpl,
  });
  assert.equal(config.host, VALID.host);
  assert.equal(
    requested.url,
    'https://api.example.com/openapi/v1/openclaw/chat/config?apiKey=a%20b%26c',
  );
  assert.equal(requested.options.headers.Accept, 'application/json');
});

test('fetchWmsMqttConfig surfaces HTTP and network failures', async () => {
  await assert.rejects(
    fetchWmsMqttConfig({
      apiKey: 'k',
      fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    }),
    /HTTP 500/,
  );
  await assert.rejects(
    fetchWmsMqttConfig({
      apiKey: 'k',
      fetchImpl: async () => { throw new Error('boom'); },
    }),
    /failed to fetch WMS config: boom/,
  );
  await assert.rejects(
    fetchWmsMqttConfig({ apiKey: '', fetchImpl: async () => ({ ok: true }) }),
    /apiKey is required/,
  );
});
