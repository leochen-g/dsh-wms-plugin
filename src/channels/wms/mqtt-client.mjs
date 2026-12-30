import { randomBytes } from 'node:crypto';
import mqtt from 'mqtt';

import { stripScheme } from './wms-api.mjs';

export const WMS_MQTT_KEEPALIVE_S = 60;
export const WMS_MQTT_CONNECT_TIMEOUT_MS = 15_000;
export const WMS_MQTT_PUBLISH_TIMEOUT_MS = 10_000;
export const WMS_MQTT_MAX_BACKOFF_MS = 60_000;

/** 后端 clientId + 随机后缀：broker 对同一 clientId 只保留一条连接，每次建连换新避免互踢。 */
export function makeClientId(base) {
  return `${base}-${randomBytes(3).toString('hex')}`;
}

/** 指数退避，±10% 抖动。 */
export function reconnectDelayMs(baseDelayMs, attempts, { random = Math.random, maxDelayMs = WMS_MQTT_MAX_BACKOFF_MS } = {}) {
  const base = Math.max(0, Number(baseDelayMs) || 0);
  const delay = Math.min(base * (2 ** Math.min(attempts, 16)), maxDelayMs);
  const jitter = delay * 0.1 * (random() * 2 - 1);
  return Math.max(0, Math.round(delay + jitter));
}

export class WmsMqttClient {
  #fetchConfig;
  #onMessage;
  #onStateChange;
  #onExhausted;
  #logger;
  #maxAttempts;
  #reconnectBaseDelayMs;
  #random;
  #mqttConnect;
  #setTimeout;
  #clearTimeout;
  #client = null;
  #generation = 0;
  #connected = false;
  #running = false;
  #attempts = 0;
  #timer = null;
  #firstAttempt;
  #resolveFirstAttempt;
  #stopped = false;
  #config = null;
  #connectWaiters = new Set();
  #lostWaiter = null;

  constructor({
    fetchConfig,
    onMessage = () => {},
    onStateChange = () => {},
    onExhausted = null,
    logger = console,
    maxAttempts = 10,
    reconnectBaseDelayMs = 2_000,
    random = Math.random,
    mqttConnect = (url, options) => mqtt.connect(url, options),
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout,
  }) {
    if (typeof fetchConfig !== 'function') throw new TypeError('fetchConfig is required');
    this.#fetchConfig = fetchConfig;
    this.#onMessage = onMessage;
    this.#onStateChange = onStateChange;
    this.#onExhausted = onExhausted;
    this.#logger = logger;
    this.#maxAttempts = Number.isInteger(maxAttempts) && maxAttempts >= 0 ? maxAttempts : 10;
    this.#reconnectBaseDelayMs = Number.isFinite(reconnectBaseDelayMs) && reconnectBaseDelayMs >= 0
      ? reconnectBaseDelayMs : 2_000;
    this.#random = random;
    this.#mqttConnect = mqttConnect;
    this.#setTimeout = setTimeoutImpl;
    this.#clearTimeout = clearTimeoutImpl;
    this.#firstAttempt = new Promise((resolve) => { this.#resolveFirstAttempt = resolve; });
    // 避免未等待首个连接结果时产生 unhandled rejection。
    this.#firstAttempt.catch(() => undefined);
  }

  get connected() { return this.#connected; }
  get config() { return this.#config; }
  get robotId() { return this.#config?.robotId ?? null; }

  /** 启动后台重连循环；返回首个连接尝试（成功为 true，失败为 false，不会 reject）。 */
  async start() {
    if (this.#running) return this.#firstAttempt;
    this.#running = true;
    this.#stopped = false;
    void this.#connectLoop();
    return this.#firstAttempt;
  }

  async stop() {
    this.#stopped = true;
    this.#running = false;
    if (this.#timer !== null) {
      this.#clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#generation += 1;
    this.#connected = false;
    this.#settleWaiters(false);
    this.#lostWaiter?.();
    const client = this.#client;
    this.#client = null;
    if (client) {
      try { client.end(true); } catch { /* ignore */ }
    }
    this.#resolveFirstAttempt?.(false);
  }

  /** 向 sendTopic 发布一条 JSON 消息，等待 broker 确认（QoS 1）。 */
  async publish(payload, { timeoutMs = WMS_MQTT_PUBLISH_TIMEOUT_MS } = {}) {
    const client = this.#client;
    if (!client || !this.#connected || !this.#config) {
      const error = new Error('WMS MQTT is not connected');
      error.code = 'wms-mqtt-not-connected';
      throw error;
    }
    const body = JSON.stringify(payload);
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const error = new Error('WMS MQTT publish timed out');
        error.code = 'wms-mqtt-publish-timeout';
        reject(error);
      }, timeoutMs);
      timer?.unref?.();
      const done = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve({ ok: true });
      };
      try {
        client.publish(this.#config.sendTopic, body, { qos: 1 }, (error) => done(error));
      } catch (error) {
        done(error);
      }
    });
  }

  #settleWaiters(value) {
    for (const waiter of this.#connectWaiters) waiter(value);
    this.#connectWaiters.clear();
  }

  #waitForConnect(client, generation, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.#connectWaiters.delete(finish);
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      timer?.unref?.();
      this.#connectWaiters.add(finish);
      client.once('connect', () => { if (generation === this.#generation) finish(true); });
      client.once('error', () => { if (generation === this.#generation) finish(false); });
      client.once('close', () => { if (generation === this.#generation) finish(false); });
    });
  }

  async #connectLoop() {
    while (!this.#stopped) {
      const generation = ++this.#generation;
      const ok = await this.#attempt(generation);
      if (this.#stopped) break;
      if (ok) {
        this.#attempts = 0;
        this.#resolveFirstAttempt?.(true);
        this.#resolveFirstAttempt = null;
        // 连接成功后等待断开，由 #handleLost 驱动下一次重连。
        await new Promise((resolve) => { this.#lostWaiter = resolve; });
        this.#lostWaiter = null;
        if (this.#stopped) break;
      }
      if (this.#attempts >= this.#maxAttempts) {
        const error = new Error(`WMS MQTT reconnect attempts exhausted (${this.#maxAttempts})`);
        error.code = 'wms-mqtt-exhausted';
        this.#logger.warn?.('[dsh-wms]', error.message);
        this.#onExhausted?.(error);
        this.#resolveFirstAttempt?.(false);
        this.#resolveFirstAttempt = null;
        this.#running = false;
        return;
      }
      const delay = reconnectDelayMs(this.#reconnectBaseDelayMs, this.#attempts, { random: this.#random });
      this.#attempts += 1;
      this.#logger.info?.(`[dsh-wms] MQTT reconnect in ${delay}ms (attempt ${this.#attempts}/${this.#maxAttempts})`);
      await new Promise((resolve) => {
        this.#timer = this.#setTimeout(resolve, delay);
        this.#timer?.unref?.();
      });
    }
  }

  async #attempt(generation) {
    let config;
    try {
      config = await this.#fetchConfig();
    } catch (error) {
      if (generation !== this.#generation || this.#stopped) return false;
      this.#onStateChange({ state: 'failed', error });
      this.#logger.warn?.('[dsh-wms] failed to fetch MQTT config:', error?.message ?? error);
      return false;
    }
    if (generation !== this.#generation || this.#stopped) return false;
    this.#config = config;
    const clientId = makeClientId(config.clientId);
    const url = `mqtt://${stripScheme(config.host)}:${config.port}`;
    let client;
    try {
      client = this.#mqttConnect(url, {
        clientId,
        username: config.username,
        password: config.password,
        clean: true,
        keepalive: WMS_MQTT_KEEPALIVE_S,
        connectTimeout: WMS_MQTT_CONNECT_TIMEOUT_MS,
        reconnectPeriod: 0,
        resubscribe: false,
      });
    } catch (error) {
      this.#onStateChange({ state: 'failed', error });
      this.#logger.warn?.('[dsh-wms] MQTT connect failed:', error?.message ?? error);
      return false;
    }
    this.#client = client;
    const connected = await this.#waitForConnect(client, generation, WMS_MQTT_CONNECT_TIMEOUT_MS);
    if (!connected || generation !== this.#generation || this.#stopped) {
      this.#safeEnd(client);
      if (this.#client === client) this.#client = null;
      this.#connected = false;
      if (!this.#stopped) this.#onStateChange({ state: 'failed', error: new Error('MQTT connect failed or timed out') });
      return false;
    }
    // 只处理当前 generation 的回调：旧 client 的事件一律丢弃。
    client.on('message', (topic, payload) => {
      if (generation !== this.#generation) return;
      if (topic !== config.reciveTopic) return;
      try {
        this.#onMessage(payload.toString('utf8'));
      } catch (error) {
        this.#logger.warn?.('[dsh-wms] inbound message handler failed:', error);
      }
    });
    client.on('error', (error) => {
      if (generation !== this.#generation) return;
      this.#logger.warn?.('[dsh-wms] MQTT error:', error?.message ?? error);
    });
    client.on('close', () => {
      if (generation !== this.#generation) return;
      this.#handleLost(generation);
    });
    client.on('offline', () => {
      if (generation !== this.#generation) return;
      this.#logger.warn?.('[dsh-wms] MQTT offline');
    });
    try {
      await new Promise((resolve, reject) => {
        client.subscribe(config.reciveTopic, { qos: 1 }, (error) => (error ? reject(error) : resolve()));
      });
    } catch (error) {
      this.#safeEnd(client);
      if (this.#client === client) this.#client = null;
      this.#onStateChange({ state: 'failed', error });
      this.#logger.warn?.('[dsh-wms] MQTT subscribe failed:', error?.message ?? error);
      return false;
    }
    if (generation !== this.#generation || this.#stopped) {
      this.#safeEnd(client);
      return false;
    }
    this.#connected = true;
    this.#onStateChange({ state: 'connected', config });
    return true;
  }

  #handleLost(generation) {
    if (generation !== this.#generation) return;
    this.#connected = false;
    this.#generation += 1; // 丢弃旧 client 的后续回调
    const client = this.#client;
    this.#client = null;
    if (client) this.#safeEnd(client);
    this.#onStateChange({ state: 'lost' });
    this.#lostWaiter?.();
  }

  #safeEnd(client) {
    try { client.end(true); } catch { /* ignore */ }
  }
}
