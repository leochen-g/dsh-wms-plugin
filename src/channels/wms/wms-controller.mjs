import { connectionTestMessage, sendRememberedConnectionTest } from '../shared/connection-test.mjs';
import { WmsRuntime, createWmsRuntimeStatus } from './wms-runtime.mjs';

function maskKey(apiKey) {
  const key = String(apiKey ?? '');
  if (key.length <= 6) return '***';
  return `${key.slice(0, 3)}***${key.slice(-3)}`;
}

export class WmsController {
  #listAccounts;
  #createRuntime;
  #deleteState;
  #saveAccount;
  #removeAccount;
  #logger;
  #runtimes = new Map();
  #errors = new Map();
  #closed = false;
  #revision = 0;

  constructor({
    accounts,
    createRuntime,
    deleteState = async () => {},
    saveAccount = null,
    removeAccount = null,
    logger = console,
  }) {
    if (typeof accounts !== 'function') throw new TypeError('WmsController requires an accounts() provider');
    if (typeof createRuntime !== 'function') throw new TypeError('WmsController requires createRuntime');
    this.#listAccounts = accounts;
    this.#createRuntime = createRuntime;
    this.#deleteState = deleteState;
    this.#saveAccount = saveAccount;
    this.#removeAccount = removeAccount;
    this.#logger = logger;
  }

  get revision() { return this.#revision; }

  #accountMap() {
    return new Map(this.#listAccounts().map((account) => [account.name, account]));
  }

  async #startAccount(account) {
    const existing = this.#runtimes.get(account.name);
    if (existing?.status?.ready) return existing;
    if (existing) await existing.stop().catch(() => undefined);
    const runtime = await this.#createRuntime(account);
    await runtime.start();
    this.#runtimes.set(account.name, runtime);
    this.#revision += 1;
    return runtime;
  }

  async initialize() {
    if (this.#closed) return this.status();
    const accounts = this.#accountMap();
    // 已删除的账号释放运行时与状态。
    for (const [name, runtime] of this.#runtimes) {
      if (!accounts.has(name)) {
        await runtime.stop().catch(() => undefined);
        this.#runtimes.delete(name);
        this.#errors.delete(name);
      }
    }
    for (const account of accounts.values()) {
      if (!account.apiKey) continue;
      try {
        await this.#startAccount(account);
        this.#errors.delete(account.name);
      } catch (error) {
        this.#errors.set(account.name, { code: 'connection-failed', message: error?.message ?? String(error) });
        this.#logger.warn?.(`[dsh-wms] bot ${account.name} failed to start:`, error?.message ?? error);
      }
    }
    return this.status();
  }

  status() {
    const accounts = this.#listAccounts();
    const bots = accounts.map((account) => {
      const runtime = this.#runtimes.get(account.name);
      const runtimeStatus = runtime?.status ?? null;
      const error = runtimeStatus?.lastError
        ? { code: 'connection-failed', message: runtimeStatus.lastError }
        : this.#errors.get(account.name) ?? null;
      const connected = runtimeStatus?.connectionState === 'connected';
      const state = connected ? 'connected'
        : error ? 'error'
          : runtimeStatus?.connectionState === 'connecting' ? 'connecting' : 'disconnected';
      return {
        botId: account.name,
        bot: {
          name: account.name,
          username: account.name,
          idMasked: maskKey(account.apiKey),
        },
        accountName: account.name,
        apiBaseUrl: account.apiBaseUrl,
        allowedUsers: account.allowedUsers,
        groups: account.groups,
        groupPolicy: account.groupPolicy,
        requireMention: account.requireMention,
        connected,
        configured: true,
        state,
        ...(error ? { error } : {}),
        ...(runtimeStatus?.lastError ? { lastError: runtimeStatus.lastError } : {}),
        health: {
          status: connected ? 'healthy' : error ? 'error' : 'offline',
          summary: connected ? '微秘书通道运行正常' : (error?.message ?? '微秘书通道未连接'),
        },
        bridge: runtimeStatus?.bridge ?? createWmsRuntimeStatus().bridge,
        ...(runtimeStatus?.connectedAt ? { connectedAt: runtimeStatus.connectedAt } : {}),
      };
    });
    return {
      revision: this.#revision,
      bots,
      totals: {
        configured: bots.length,
        connected: bots.filter((bot) => bot.connected).length,
      },
    };
  }

  async addBot(payload = {}) {
    if (typeof this.#saveAccount !== 'function') {
      const error = new Error('当前配置不支持保存账号');
      error.code = 'account-save-unavailable';
      throw error;
    }
    const name = typeof payload.botId === 'string' ? payload.botId
      : (typeof payload.name === 'string' ? payload.name : 'default');
    const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : '';
    if (!apiKey) {
      const error = new TypeError('请填写微秘书 API Key');
      error.code = 'invalid-api-key';
      throw error;
    }
    await this.#saveAccount({ ...payload, name, botId: undefined });
    const existing = this.#runtimes.get(name);
    if (existing) {
      await existing.stop().catch(() => undefined);
      this.#runtimes.delete(name);
    }
    this.#errors.delete(name);
    return this.initialize();
  }

  async reconnectBot(botId, { sendTest = false } = {}) {
    const account = this.#accountMap().get(botId);
    if (!account) {
      const error = new Error(`找不到微秘书账号：${botId}`);
      error.code = 'bot-not-found';
      throw error;
    }
    const existing = this.#runtimes.get(botId);
    if (existing) {
      await existing.stop().catch(() => undefined);
      this.#runtimes.delete(botId);
    }
    const runtime = await this.#startAccount(account);
    this.#errors.delete(botId);
    let test = null;
    if (sendTest) {
      try {
        await sendRememberedConnectionTest({
          state: runtime.state,
          send: (target, text) => runtime.sendText(target, text),
          text: connectionTestMessage(account.name, '微秘书机器人'),
          channelLabel: '微秘书机器人',
        });
        test = { sent: true };
      } catch (error) {
        test = { sent: false, code: error?.code ?? 'test-message-failed', message: error?.message };
      }
    }
    return { ...this.status(), ...(test ? { test } : {}) };
  }

  async deleteBot(botId, { confirm = false } = {}) {
    if (confirm !== true) {
      const error = new Error('删除账号需要 confirm=true');
      error.code = 'confirmation-required';
      throw error;
    }
    const runtime = this.#runtimes.get(botId);
    if (runtime) {
      await runtime.stop().catch(() => undefined);
      this.#runtimes.delete(botId);
    }
    this.#errors.delete(botId);
    if (typeof this.#removeAccount === 'function') await this.#removeAccount(botId);
    await this.#deleteState({ botId });
    this.#revision += 1;
    return this.status();
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    const runtimes = [...this.#runtimes.values()];
    this.#runtimes.clear();
    await Promise.all(runtimes.map((runtime) => runtime.stop().catch(() => undefined)));
  }
}

export { WmsRuntime };
