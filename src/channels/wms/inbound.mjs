/**
 * 微秘书入站消息：解析 MQTT JSON、群/私聊准入、归一化为共享桥接层的消息结构。
 *
 * 消息类型 type：文字 / 图片 / 视频 / 文件 / 语音 / 名片 / h5链接 / 视频号 / 位置 / 历史记录
 * 公共字段：content, robotId, senderId, senderName, isGroup, groupId, groupName,
 *          isGroupMention, timestamp, messageId, type, conversionId, conversionName,
 *          isMyself, url, mediaInfo
 */

export const WMS_REQUIRED_STR_FIELDS = Object.freeze(['content', 'robotId', 'senderId', 'messageId']);

export const WMS_MEDIA_TYPES = Object.freeze({
  image: '图片',
  video: '视频',
  voice: '语音',
  file: '文件',
});

const MEDIA_KIND_BY_TYPE = Object.freeze({
  图片: 'image',
  视频: 'video',
  语音: 'voice',
  文件: 'file',
});

export function parseInbound(raw) {
  let obj;
  try {
    const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  for (const key of WMS_REQUIRED_STR_FIELDS) {
    if (typeof obj[key] !== 'string') return null;
  }
  return obj;
}

export function isSelfEcho(message) {
  return message?.isMyself === true || message?.senderId === message?.robotId;
}

export function isMentioned(message) {
  return message?.isGroupMention === true
    || (typeof message?.content === 'string' && message.content.includes(`@${message.robotId}`));
}

function matchList(entries, ...candidates) {
  const list = (Array.isArray(entries) ? entries : [])
    .map((entry) => String(entry).trim().toLowerCase())
    .filter(Boolean);
  if (list.includes('*')) return true;
  return candidates.some((candidate) => candidate
    && list.includes(String(candidate).trim().toLowerCase()));
}

/** allowed_users 为空 = 不限制；否则只按 senderId 精确匹配。 */
export function senderAllowed(settings, message) {
  const allowed = Array.isArray(settings?.allowedUsers) ? settings.allowedUsers : [];
  if (allowed.length === 0) return true;
  return matchList(allowed, message.senderId);
}

/**
 * 准入判断：返回 null 表示放行，否则返回丢弃原因。
 * 群聊按 group_policy → allowed_users → group_allow_from → require_mention 检查。
 */
export function admit(settings, message) {
  if (isSelfEcho(message)) return 'self_echo';
  const isGroup = message.isGroup === true;
  if (!isGroup) return senderAllowed(settings, message) ? null : 'sender_not_allowed';

  const groupId = message.groupId || '';
  const groupPolicy = settings?.groupPolicy ?? 'open';
  const groups = new Set((settings?.groups ?? []).map(String));
  const groupAllowedChats = new Set((settings?.groupAllowedChats ?? []).map(String));
  if (groupPolicy === 'disabled') return 'group_disabled';
  if (groupPolicy === 'allowlist' && !groups.has(groupId)) return 'group_not_allowlisted';
  if (!groupAllowedChats.has(groupId) && !senderAllowed(settings, message)) return 'sender_not_allowed';
  const groupAllowFrom = Array.isArray(settings?.groupAllowFrom) ? settings.groupAllowFrom : [];
  if (groupAllowFrom.length > 0
    && !matchList(groupAllowFrom, message.senderId, message.senderName ?? '')) {
    return 'sender_not_allowed';
  }
  const freeResponse = new Set((settings?.freeResponseGroups ?? []).map(String));
  if (settings?.requireMention === true && !freeResponse.has(groupId) && !isMentioned(message)) {
    return 'not_mentioned';
  }
  return null;
}

export function prefixChatId(account, chatId) {
  return !account || account === 'default' ? chatId : `${account}/${chatId}`;
}

export function splitAccount(chatId, knownAccounts = []) {
  const target = String(chatId ?? '').trim().replace(/^wms_chat:/iu, '').trim();
  const known = new Set(knownAccounts);
  const index = target.indexOf('/');
  if (index > 0) {
    const head = target.slice(0, index);
    if (known.has(head)) return { account: head, chatId: target.slice(index + 1) };
  }
  return { account: null, chatId: target };
}

/** 聊天身份：群聊 group:<groupId>，私聊 senderId；非 default 账号加 `<account>/` 前缀。 */
export function chatIdentity(message, account = 'default') {
  if (message.isGroup === true) {
    const raw = `group:${message.groupId || message.senderId}`;
    return {
      chatId: prefixChatId(account, raw),
      conversationId: prefixChatId(account, message.groupId || message.senderId),
      chatName: message.groupName || raw,
      kind: 'group',
    };
  }
  const conversationId = prefixChatId(account, message.senderId);
  return {
    chatId: conversationId,
    conversationId,
    chatName: message.conversionName || message.senderName || message.senderId,
    kind: 'direct',
  };
}

const FILENAME_RE = /文件名[:：]\s*(.+)/u;

/** 优先取 content 里的『文件名：xxx』，否则取 URL 路径的 basename。 */
export function guessFilename(content, url) {
  const matched = FILENAME_RE.exec(String(content ?? ''));
  if (matched) return matched[1].trim().slice(0, 200);
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() ?? '');
    return name.slice(0, 200);
  } catch {
    return '';
  }
}

export function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 下载入站媒体（http/https），返回共享桥接层需要的 load() 装载器。 */
export function createMediaLoader(url, {
  fetchImpl = globalThis.fetch,
  maxBytes = 20 * 1024 * 1024,
} = {}) {
  return async ({ signal, maxBytes: limit } = {}) => {
    const cap = Number.isFinite(limit) && limit > 0 ? Math.min(limit, maxBytes) : maxBytes;
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': 'dsh-wms-plugin/0.1' },
      ...(signal ? { signal } : {}),
    });
    if (!response?.ok) {
      const error = new Error(`media download failed: HTTP ${response?.status ?? 'unknown'}`);
      error.code = 'wms-media-download-failed';
      throw error;
    }
    const declared = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > cap) {
      const error = new Error('media exceeds size limit');
      error.code = 'wms-media-too-large';
      throw error;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > cap) {
      const error = new Error('media exceeds size limit');
      error.code = 'wms-media-too-large';
      throw error;
    }
    const contentType = response.headers?.get?.('content-type')?.split(';')[0]?.trim() || undefined;
    return contentType ? { data: buffer, mediaType: contentType } : buffer;
  };
}

/** 媒体类型对应的提示文本：图片/视频/语音/文件等都保留 content，必要时补 URL。 */
function mediaPromptContent(message, kind) {
  const content = message.content;
  const mediaInfo = message.mediaInfo && typeof message.mediaInfo === 'object' ? message.mediaInfo : null;
  if (message.type === '名片' && mediaInfo) {
    const parts = [mediaInfo.name, mediaInfo.wxid ? `wxid: ${mediaInfo.wxid}` : ''].filter(Boolean);
    return content.trim() ? content : `[名片] ${parts.join(' ')}`.trim();
  }
  if (message.type === 'h5链接' && mediaInfo) {
    const lines = [];
    if (mediaInfo.title) lines.push(mediaInfo.title);
    if (mediaInfo.description) lines.push(mediaInfo.description);
    if (mediaInfo.url) lines.push(mediaInfo.url);
    if (lines.length > 0) return `${content.trim()}\n${lines.join('\n')}`.trim();
    return content;
  }
  if (message.type === '视频号' && mediaInfo) {
    const lines = [];
    if (mediaInfo.nickname) lines.push(`视频号: ${mediaInfo.nickname}`);
    if (mediaInfo.desc) lines.push(mediaInfo.desc);
    if (mediaInfo.url) lines.push(mediaInfo.url);
    if (lines.length > 0) return `${content.trim()}\n${lines.join('\n')}`.trim();
    return content;
  }
  if (kind && !content.trim() && message.url) return `[${message.type}] ${message.url}`;
  return content;
}

/**
 * 归一化为共享桥接层接受的入站消息。
 * 媒体（图片/视频/语音/文件）在存在 http(s) url 时附带可下载的 loader；base64/data: 忽略。
 */
export function normalizeInbound(message, {
  account = 'default',
  settings = {},
  fetchImpl = globalThis.fetch,
} = {}) {
  const identity = chatIdentity(message, account);
  const isGroup = identity.kind === 'group';
  const type = typeof message.type === 'string' ? message.type : '文字';
  const mediaKind = MEDIA_KIND_BY_TYPE[type] ?? null;
  const url = isHttpUrl(message.url) ? message.url : null;
  const content = mediaPromptContent(message, mediaKind);

  const images = [];
  const files = [];
  if (url) {
    const load = createMediaLoader(url, { fetchImpl, maxBytes: settings.maxMediaBytes });
    if (mediaKind === 'image') {
      images.push({
        name: guessFilename(message.content, url) || undefined,
        ...(settings.imageMediaType ? { mediaType: settings.imageMediaType } : {}),
        load,
      });
    } else if (mediaKind === 'file' || mediaKind === 'video' || mediaKind === 'voice') {
      files.push({
        name: guessFilename(message.content, url) || `${type}-${message.messageId}`,
        mediaType: mediaKind === 'voice' ? 'audio/*' : mediaKind === 'video' ? 'video/*' : undefined,
        load,
      });
    }
  }

  const mentioned = isGroup ? isMentioned(message) : true;
  const freeResponse = new Set((settings.freeResponseGroups ?? []).map(String));
  const requiresMention = isGroup
    && settings.requireMention === true
    && !freeResponse.has(message.groupId || '');

  return {
    messageId: message.messageId,
    conversationId: identity.conversationId,
    kind: identity.kind,
    senderId: message.senderId,
    senderName: message.senderName || message.senderId,
    senderAlternateId: message.groupId || undefined,
    senderIsBot: false,
    content,
    // 命令解析读取 controlText（原始文本），避免媒体描述干扰 /help、批准等。
    controlText: message.content,
    plainText: type === '文字',
    images,
    files,
    addressed: isGroup ? mentioned : true,
    requiresMention,
    replyTo: null,
    replyTarget: {
      account,
      chatId: identity.chatId,
      name: identity.chatName,
      kind: identity.kind,
    },
    reactionTarget: null,
    ...(message.conversionId ? { conversationAlternateId: message.conversionId } : {}),
  };
}
