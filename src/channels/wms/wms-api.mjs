/**
 * 微秘书（WMS Chat）开放接口：用 apiKey 换取 MQTT 连接参数。
 *
 * 接口：GET {apiBaseUrl}/openapi/v1/openclaw/chat/config?apiKey=<key>
 * 后端业务错误也是 HTTP 200（{code:403,msg:"..."} / {error|message}），需要显式识别。
 */

export const DEFAULT_WMS_API_BASE_URL = 'https://api-bot.aibotk.com';
export const WMS_CONFIG_PATH = '/openapi/v1/openclaw/chat/config';
export const WMS_REQUIRED_CONFIG_FIELDS = Object.freeze([
  'host', 'port', 'username', 'password', 'clientId', 'reciveTopic', 'sendTopic',
]);

export class WmsConfigError extends Error {
  constructor(message, { code = 'wms-config-invalid', cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'WmsConfigError';
    this.code = code;
  }
}

export function normalizeApiBaseUrl(value) {
  const text = String(value ?? '').trim().replace(/\/+$/u, '');
  return text || DEFAULT_WMS_API_BASE_URL;
}

/** `mqtt://host` / `tcp://host` → `host`。 */
export function stripScheme(host) {
  let text = String(host ?? '').trim();
  for (const scheme of ['mqtt://', 'tcp://']) {
    if (text.toLowerCase().startsWith(scheme)) {
      text = text.slice(scheme.length);
      break;
    }
  }
  return text.replace(/\/+$/u, '');
}

/** 校验并规范化接口返回的配置对象。 */
export function parseWmsConfigResponse(data) {
  let payload = data;
  // 兼容把配置放在 data 字段里的返回形态。
  if (payload && typeof payload === 'object' && !Array.isArray(payload)
    && !('host' in payload) && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
    payload = payload.data;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new WmsConfigError('config response is not an object');
  }
  if (!('host' in payload)) {
    const detail = payload.msg ?? payload.error ?? payload.message;
    if (detail !== undefined && detail !== null && String(detail) !== '') {
      const code = 'code' in payload ? ` (code ${payload.code})` : '';
      throw new WmsConfigError(
        `WMS backend rejected the request${code}: ${String(detail).slice(0, 200)}`,
        { code: 'wms-config-rejected' },
      );
    }
  }
  for (const key of WMS_REQUIRED_CONFIG_FIELDS) {
    if (!payload[key] && payload[key] !== 0) {
      throw new WmsConfigError(`missing field "${key}" in config response`);
    }
  }
  const port = Number(payload.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new WmsConfigError(`invalid port "${payload.port}" in config response`);
  }
  const host = stripScheme(payload.host);
  if (!host) throw new WmsConfigError('missing field "host" in config response');
  return {
    host,
    port,
    username: String(payload.username),
    password: String(payload.password),
    clientId: String(payload.clientId),
    reciveTopic: String(payload.reciveTopic),
    sendTopic: String(payload.sendTopic),
    ...(typeof payload.robotId === 'string' && payload.robotId ? { robotId: payload.robotId } : {}),
  };
}

export async function fetchWmsMqttConfig({
  apiBaseUrl = DEFAULT_WMS_API_BASE_URL,
  apiKey,
  timeoutMs = 10_000,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof apiKey !== 'string' || apiKey.trim() === '') {
    throw new WmsConfigError('WMS apiKey is required', { code: 'wms-config-missing-key' });
  }
  if (typeof fetchImpl !== 'function') {
    throw new WmsConfigError('fetch is unavailable', { code: 'wms-config-fetch-unavailable' });
  }
  const url = `${normalizeApiBaseUrl(apiBaseUrl)}${WMS_CONFIG_PATH}?apiKey=${encodeURIComponent(apiKey.trim())}`;
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw new WmsConfigError(`failed to fetch WMS config: ${error?.message ?? error}`, {
      code: 'wms-config-network-error',
      cause: error,
    });
  }
  if (!response?.ok) {
    throw new WmsConfigError(`WMS config endpoint returned HTTP ${response?.status ?? 'unknown'}`, {
      code: 'wms-config-http-error',
    });
  }
  let data;
  try {
    data = await response.json();
  } catch (error) {
    throw new WmsConfigError('config response is not valid JSON', {
      code: 'wms-config-invalid-json',
      cause: error,
    });
  }
  return parseWmsConfigResponse(data);
}
