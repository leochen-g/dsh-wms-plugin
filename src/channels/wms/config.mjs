/**
 * 微秘书账号配置：读取/保存 {accounts: [...]} 的 config.json，并把插件配置、
 * 环境变量与文件中的账号合并成运行时设置。
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { DEFAULT_WMS_API_BASE_URL } from './wms-api.mjs';

export const DEFAULT_ACCOUNT_NAME = 'default';
export const ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function stringList(value) {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  return [...new Set(list.map((item) => String(item).trim()).filter(Boolean))];
}

function bool(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(text)) return true;
    if (['0', 'false', 'no', 'off'].includes(text)) return false;
  }
  return fallback;
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
}

export function normalizeAccountSettings(raw = {}, defaults = {}) {
  const name = String(raw.name ?? raw.botId ?? DEFAULT_ACCOUNT_NAME).trim();
  if (!ACCOUNT_NAME_PATTERN.test(name)) {
    throw new TypeError('dsh-wms config contains invalid account name');
  }
  const apiKey = String(raw.apiKey ?? raw.api_key ?? '').trim();
  const apiBaseUrl = String(raw.apiBaseUrl ?? raw.api_base_url ?? defaults.apiBaseUrl ?? DEFAULT_WMS_API_BASE_URL).trim()
    || DEFAULT_WMS_API_BASE_URL;
  const groupPolicyRaw = String(raw.groupPolicy ?? raw.group_policy ?? defaults.groupPolicy ?? 'open').trim().toLowerCase();
  const groupPolicy = ['open', 'allowlist', 'disabled'].includes(groupPolicyRaw) ? groupPolicyRaw : 'open';
  return {
    name,
    apiKey,
    apiBaseUrl,
    allowedUsers: stringList(raw.allowedUsers ?? raw.allowed_users ?? defaults.allowedUsers),
    groups: stringList(raw.groups ?? defaults.groups),
    groupAllowedChats: stringList(raw.groupAllowedChats ?? raw.group_allowed_chats ?? defaults.groupAllowedChats),
    groupPolicy,
    groupAllowFrom: stringList(raw.groupAllowFrom ?? raw.group_allow_from ?? defaults.groupAllowFrom),
    requireMention: bool(raw.requireMention ?? raw.require_mention ?? defaults.requireMention, false),
    freeResponseGroups: stringList(raw.freeResponseGroups ?? raw.free_response_groups ?? defaults.freeResponseGroups),
    maxReconnectAttempts: positiveInt(
      raw.maxReconnectAttempts ?? raw.max_reconnect_attempts ?? defaults.maxReconnectAttempts,
      10,
    ),
    reconnectBaseDelayMs: positiveInt(
      raw.reconnectBaseDelayMs ?? raw.reconnect_base_delay_ms ?? defaults.reconnectBaseDelayMs,
      2_000,
    ),
    replyTimeoutMs: positiveInt(raw.replyTimeoutMs ?? defaults.replyTimeoutMs, 600_000),
    maxMessageChars: positiveInt(raw.maxMessageChars ?? defaults.maxMessageChars, 4_000),
    maxMediaBytes: positiveInt(raw.maxMediaBytes ?? defaults.maxMediaBytes, 20 * 1024 * 1024),
    ...(raw.workspace ? { workspace: String(raw.workspace) } : {}),
  };
}

/**
 * 合并三处来源：
 * 1. 环境变量 WMS_CHAT_*（只作用于 default 账号）
 * 2. 插件配置里的 apiKey / accounts
 * 3. config.json 中保存的账号（优先级最高）
 */
export function resolveAccountSettings({
  pluginConfig = {},
  storedAccounts = [],
  env = process.env,
} = {}) {
  const defaults = {
    apiBaseUrl: env.WMS_CHAT_API_BASE_URL ?? pluginConfig.apiBaseUrl,
    allowedUsers: env.WMS_CHAT_ALLOWED_USERS ?? pluginConfig.allowedUsers,
    groups: pluginConfig.groups,
    groupAllowedChats: env.WMS_CHAT_GROUP_ALLOWED_CHATS ?? pluginConfig.groupAllowedChats,
    groupPolicy: env.WMS_CHAT_GROUP_POLICY ?? pluginConfig.groupPolicy,
    groupAllowFrom: env.WMS_CHAT_GROUP_ALLOW_FROM ?? pluginConfig.groupAllowFrom,
    requireMention: env.WMS_CHAT_REQUIRE_MENTION ?? pluginConfig.requireMention,
    freeResponseGroups: env.WMS_CHAT_FREE_RESPONSE_GROUPS ?? pluginConfig.freeResponseGroups,
    maxReconnectAttempts: env.WMS_CHAT_MAX_RECONNECT_ATTEMPTS ?? pluginConfig.maxReconnectAttempts,
    reconnectBaseDelayMs: env.WMS_CHAT_RECONNECT_BASE_DELAY
      ? Number(env.WMS_CHAT_RECONNECT_BASE_DELAY) * 1_000
      : pluginConfig.reconnectBaseDelayMs,
    replyTimeoutMs: pluginConfig.replyTimeoutMs,
    maxMessageChars: pluginConfig.maxMessageChars,
    maxMediaBytes: pluginConfig.maxMediaBytes,
  };
  const byName = new Map();
  const add = (raw, base = defaults) => {
    if (!raw) return;
    const settings = normalizeAccountSettings(raw, base);
    if (!settings.apiKey) return;
    byName.set(settings.name, settings);
  };
  for (const account of Array.isArray(pluginConfig.accounts) ? pluginConfig.accounts : []) {
    add(account);
  }
  if (pluginConfig.apiKey) add({ name: DEFAULT_ACCOUNT_NAME, apiKey: pluginConfig.apiKey });
  if (env.WMS_CHAT_API_KEY) add({ name: DEFAULT_ACCOUNT_NAME, apiKey: env.WMS_CHAT_API_KEY }, defaults);
  // 插件 config.json 中保存的账号：保留其自身字段，缺失的用 defaults 补齐。
  for (const account of Array.isArray(storedAccounts) ? storedAccounts : []) {
    const base = account?.name === DEFAULT_ACCOUNT_NAME ? defaults : {};
    add(account, base);
  }
  return [...byName.values()];
}

export class WmsConfigStore {
  #path;
  #accounts = new Map();

  constructor(path) {
    this.#path = path;
  }

  async load() {
    this.#accounts = new Map();
    try {
      const raw = JSON.parse(await readFile(this.#path, 'utf8'));
      const list = Array.isArray(raw?.accounts) ? raw.accounts : [];
      for (const entry of list) {
        const settings = normalizeAccountSettings(entry);
        if (settings.apiKey) this.#accounts.set(settings.name, settings);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    return this;
  }

  list() {
    return [...this.#accounts.values()].map((entry) => ({ ...entry }));
  }

  get(name) {
    const entry = this.#accounts.get(name);
    return entry ? { ...entry } : null;
  }

  async upsert(raw) {
    const settings = normalizeAccountSettings(raw);
    this.#accounts.set(settings.name, settings);
    await this.#save();
    return { ...settings };
  }

  async remove(name) {
    const existed = this.#accounts.delete(name);
    if (existed) await this.#save();
    return existed;
  }

  async #save() {
    await mkdir(dirname(this.#path), { recursive: true });
    const body = JSON.stringify({ version: 1, accounts: this.list() }, null, 2);
    const temp = `${this.#path}.${process.pid}.tmp`;
    await writeFile(temp, body, 'utf8');
    await rename(temp, this.#path);
  }
}
