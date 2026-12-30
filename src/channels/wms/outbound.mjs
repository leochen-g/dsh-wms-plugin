/**
 * 微秘书出站：chat_id → sendTopic payload。
 *
 * chat_id 约定：私聊 = wxid；群聊 = group:<roomid>，可加 |wxid_a,wxid_b 在发送时 @ 这些人。
 * 消息体 type：1=文字，2=图片 URL（公网 CDN 地址），3=图片 base64（本地图片由微秘书上传 CDN）。
 */

export const WMS_TEXT_TYPE = 1;
export const WMS_IMAGE_TYPE = 2;
export const WMS_IMAGE_BASE64_TYPE = 3;

export function stripTargetPrefix(value) {
  let target = String(value ?? '').trim();
  if (target.toLowerCase().startsWith('wms_chat:')) target = target.slice('wms_chat:'.length).trim();
  return target;
}

/** 内部会话 id 对非 default 账号会带 `<account>/` 前缀；发送到微秘书前需要剥离当前账号前缀。 */
export function stripAccountPrefix(value, account) {
  let target = stripTargetPrefix(value);
  if (account && account !== 'default' && target.startsWith(`${account}/`)) {
    target = target.slice(account.length + 1);
  }
  return target;
}

export function parseTarget(chatId) {
  const target = stripTargetPrefix(chatId);
  if (target.startsWith('group:')) {
    const body = target.slice('group:'.length);
    const bar = body.indexOf('|');
    const groupId = bar === -1 ? body : body.slice(0, bar);
    const mentions = bar === -1 ? '' : body.slice(bar + 1);
    const out = { isGroup: true, groupId };
    const ids = mentions.split(',').map((id) => id.trim()).filter(Boolean);
    if (ids.length > 0) out.mentionIds = ids;
    return out;
  }
  return { isGroup: false, contactId: target };
}

export function textMessage(content) {
  return { type: WMS_TEXT_TYPE, content: String(content ?? '') };
}

export function imageMessage(url) {
  return { type: WMS_IMAGE_TYPE, url: String(url ?? '') };
}

export function imageBase64Message(data) {
  return { type: WMS_IMAGE_BASE64_TYPE, url: String(data ?? '') };
}

export function buildPayload(chatId, messages) {
  return { ...parseTarget(chatId), messages };
}

/** 按最大长度切分文本，避免单条消息过长；尽量在换行处切。 */
export function splitText(text, maxChars = 4_000) {
  const value = String(text ?? '');
  if (!Number.isFinite(maxChars) || maxChars <= 0 || value.length <= maxChars) return [value];
  const chunks = [];
  let rest = value;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf('\n', maxChars);
    if (cut < Math.floor(maxChars * 0.5)) cut = maxChars;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/u, '');
  }
  if (rest) chunks.push(rest);
  return chunks;
}
