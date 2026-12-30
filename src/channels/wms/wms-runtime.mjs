import { fetchWmsMqttConfig } from './wms-api.mjs';
import { WmsMqttClient } from './mqtt-client.mjs';
import { WmsHarnessBridge, createWmsBridgeStatus } from './wms-bridge.mjs';
import { parseInbound, admit, normalizeInbound } from './inbound.mjs';
import { buildPayload, textMessage, imageBase64Message, splitText, stripAccountPrefix } from './outbound.mjs';

export function createWmsRuntimeStatus() {
  return {
    startedAt: null,
    ready: false,
    connectionState: 'disconnected',
    connectedAt: null,
    lastError: null,
    lastRejectedReason: null,
    bridge: createWmsBridgeStatus(),
  };
}

class WmsBotClient {
  #runtime;

  constructor(runtime) {
    this.#runtime = runtime;
  }

  sendText(target, text) {
    return this.#runtime.sendText(target, text);
  }

  sendDelivery(target, block) {
    return this.#runtime.sendText(target, block?.text ?? '');
  }

  sendImage(target, file) {
    return this.#runtime.sendImage(target, file);
  }

  sendTyping() {
    return Promise.resolve();
  }
}

export class WmsRuntime {
  #settings;
  #harness;
  #state;
  #contextEnhancement;
  #accessPolicy;
  #replyTimeoutMs;
  #logger;
  #fetchImpl;
  #mqttClient;
  #mqttConnect;
  #random;
  #bridge = null;
  #mqtt = null;
  #abort = null;
  #status = createWmsRuntimeStatus();
  #started = false;

  constructor({
    config,
    harness,
    state,
    contextEnhancement = null,
    accessPolicy = null,
    replyTimeoutMs = 600_000,
    logger = console,
    fetchImpl = globalThis.fetch,
    mqttConnect = null,
    random = Math.random,
  }) {
    if (!config || !config.name) throw new TypeError('WmsRuntime requires account config');
    this.#settings = config;
    this.#harness = harness;
    this.#state = state;
    this.#contextEnhancement = contextEnhancement;
    this.#accessPolicy = accessPolicy;
    this.#replyTimeoutMs = replyTimeoutMs;
    this.#logger = logger;
    this.#fetchImpl = fetchImpl;
    this.#mqttConnect = mqttConnect;
    this.#random = random;
  }

  get account() { return this.#settings.name; }
  get state() { return this.#state; }
  get status() { return this.#status; }
  get bridge() { return this.#bridge; }

  async start() {
    if (this.#started) return this.#status;
    this.#started = true;
    this.#status.startedAt = Date.now();
    this.#abort = new AbortController();
    const bot = new WmsBotClient(this);
    this.#bridge = new WmsHarnessBridge({
      bot,
      harness: this.#harness,
      state: this.#state,
      contextEnhancement: this.#contextEnhancement,
      accessPolicy: this.#accessPolicy,
      replyTimeoutMs: this.#replyTimeoutMs,
      logger: this.#logger,
      signal: this.#abort.signal,
      status: this.#status.bridge,
    });
    this.#mqtt = new WmsMqttClient({
      fetchConfig: () => fetchWmsMqttConfig({
        apiBaseUrl: this.#settings.apiBaseUrl,
        apiKey: this.#settings.apiKey,
        fetchImpl: this.#fetchImpl,
      }),
      onMessage: (raw) => this.#handleRaw(raw),
      onStateChange: (event) => this.#handleMqttState(event),
      logger: this.#logger,
      maxAttempts: this.#settings.maxReconnectAttempts,
      reconnectBaseDelayMs: this.#settings.reconnectBaseDelayMs,
      random: this.#random,
      ...(this.#mqttConnect ? { mqttConnect: this.#mqttConnect } : {}),
    });
    this.#status.connectionState = 'connecting';
    await this.#mqtt.start();
    this.#status.ready = true;
    return this.#status;
  }

  async stop() {
    if (!this.#started) return;
    this.#started = false;
    this.#abort?.abort();
    this.#abort = null;
    const mqtt = this.#mqtt;
    this.#mqtt = null;
    if (mqtt) await mqtt.stop().catch(() => undefined);
    this.#bridge = null;
    this.#status.ready = false;
    this.#status.connectionState = 'disconnected';
  }

  #handleMqttState(event) {
    if (event.state === 'connected') {
      this.#status.connectionState = 'connected';
      this.#status.connectedAt = Date.now();
      this.#status.lastError = null;
    } else if (event.state === 'lost' || event.state === 'failed') {
      this.#status.connectionState = 'connecting';
      if (event.error) {
        this.#status.lastError = event.error?.message ?? String(event.error);
        this.#logger.warn?.(`[dsh-wms:${this.#settings.name}] MQTT ${event.state}:`, event.error?.message ?? event.error);
      }
    }
  }

  #handleRaw(raw) {
    const message = parseInbound(raw);
    if (!message) {
      this.#status.lastRejectedReason = 'invalid_payload';
      return;
    }
    const reason = admit(this.#settings, message);
    if (reason) {
      this.#status.lastRejectedReason = reason;
      this.#logger.debug?.(`[dsh-wms:${this.#settings.name}] dropped message (${reason})`);
      return;
    }
    const normalized = normalizeInbound(message, {
      account: this.#settings.name,
      settings: this.#settings,
      fetchImpl: this.#fetchImpl,
    });
    if (!this.#bridge) return;
    Promise.resolve(this.#bridge.accept(normalized)).catch((error) => {
      this.#status.lastError = error?.message ?? String(error);
      this.#logger.warn?.(`[dsh-wms:${this.#settings.name}] message handling failed:`, error);
    });
  }

  async #publish(chatId, payload) {
    const mqtt = this.#mqtt;
    if (!mqtt) {
      const error = new Error('WMS runtime is not started');
      error.code = 'wms-runtime-stopped';
      throw error;
    }
    await mqtt.publish(payload);
    return { deliveryOutcome: 'sent', providerMessageIds: [] };
  }

  #resolveChatId(target) {
    const chatId = stripAccountPrefix(
      typeof target === 'string' ? target : target?.chatId ?? target?.to ?? '',
      this.#settings.name,
    );
    if (!chatId) {
      const error = new TypeError('WMS reply requires a chatId');
      error.code = 'invalid-target';
      throw error;
    }
    return chatId;
  }

  /** 向一个聊天目标发送文本（replyTarget 或 chatId 字符串）。 */
  async sendText(target, text) {
    const chatId = this.#resolveChatId(target);
    const chunks = splitText(text, this.#settings.maxMessageChars);
    let result = { deliveryOutcome: 'sent', providerMessageIds: [] };
    for (const chunk of chunks) {
      if (!chunk) continue;
      result = await this.#publish(chatId, buildPayload(chatId, [textMessage(chunk)]));
    }
    return result;
  }

  /**
   * 发送图片。微秘书出站协议不接受本地文件路径：公网 URL 用 type=2，
   * 本地图片字节转 base64 用 type=3，由微秘书侧上传 CDN 后发送。
   */
  async sendImage(target, file) {
    const chatId = this.#resolveChatId(target);
    const mediaType = String(file?.mediaType ?? '').toLowerCase();
    if (mediaType && !mediaType.startsWith('image/')) {
      const error = new Error('WMS image delivery requires an image file');
      error.code = 'artifact-provider-rejected';
      throw error;
    }
    const source = file?.bytes ?? file?.buffer ?? file?.data ?? file?.content;
    let bytes;
    if (Buffer.isBuffer(source)) bytes = source;
    else if (ArrayBuffer.isView(source)) bytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
    else if (source instanceof ArrayBuffer) bytes = Buffer.from(source);
    else bytes = null;
    if (!bytes || bytes.length === 0) {
      const error = new Error('WMS image delivery requires image bytes');
      error.code = 'artifact-empty';
      throw error;
    }
    if (Number.isFinite(this.#settings.maxMediaBytes)
      && this.#settings.maxMediaBytes > 0
      && bytes.length > this.#settings.maxMediaBytes) {
      const error = new Error('WMS image exceeds the configured size limit');
      error.code = 'artifact-too-large';
      throw error;
    }
    return this.#publish(chatId, buildPayload(chatId, [imageBase64Message(bytes.toString('base64'))]));
  }

  /** 主动发送一条私聊消息（用于连接测试等）。 */
  async sendProactiveText(chatId, text) {
    return this.sendText(chatId, text);
  }

  /** 当前 MQTT 连接参数里的 robotId（如接口返回）。 */
  get robotId() {
    return this.#mqtt?.robotId ?? null;
  }
}
