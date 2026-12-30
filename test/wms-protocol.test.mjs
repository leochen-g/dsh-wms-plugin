import assert from 'node:assert/strict';
import test from 'node:test';

import {
  admit,
  chatIdentity,
  createMediaLoader,
  isMentioned,
  isSelfEcho,
  normalizeInbound,
  parseInbound,
  splitAccount,
  prefixChatId,
} from '../src/channels/wms/inbound.mjs';
import {
  buildPayload,
  parseTarget,
  splitText,
  stripAccountPrefix,
  textMessage,
  imageMessage,
  imageBase64Message,
} from '../src/channels/wms/outbound.mjs';

function baseMessage(overrides = {}) {
  return {
    content: '你好',
    robotId: 'wxid_bot',
    senderId: 'wxid_user',
    senderName: '小明',
    messageId: 'm-1',
    type: '文字',
    isGroup: false,
    timestamp: 1700000000000,
    ...overrides,
  };
}

test('parseInbound parses JSON and requires string fields', () => {
  assert.equal(parseInbound('not json'), null);
  assert.equal(parseInbound('[]'), null);
  assert.equal(parseInbound(JSON.stringify({ ...baseMessage(), content: 1 })), null);
  assert.equal(parseInbound(JSON.stringify({ ...baseMessage(), messageId: undefined })), null);
  const parsed = parseInbound(JSON.stringify(baseMessage()));
  assert.equal(parsed.messageId, 'm-1');
});

test('self echo detection', () => {
  assert.equal(isSelfEcho(baseMessage({ isMyself: true })), true);
  assert.equal(isSelfEcho(baseMessage({ senderId: 'wxid_bot' })), true);
  assert.equal(isSelfEcho(baseMessage()), false);
});

test('mention detection by flag or @robotId in content', () => {
  assert.equal(isMentioned(baseMessage({ isGroupMention: true })), true);
  assert.equal(isMentioned(baseMessage({ content: '@wxid_bot 你好' })), true);
  assert.equal(isMentioned(baseMessage({ content: '你好' })), false);
});

test('DM admission honours allowedUsers', () => {
  const message = baseMessage();
  assert.equal(admit({}, message), null);
  assert.equal(admit({ allowedUsers: ['WXID_USER'] }, message), null);
  assert.equal(admit({ allowedUsers: ['wxid_other'] }, message), 'sender_not_allowed');
  assert.equal(admit({ allowedUsers: ['*'] }, message), null);
});

test('group admission applies group_policy, allowlists, and mention requirement', () => {
  const group = baseMessage({ isGroup: true, groupId: 'room@123', groupName: '测试群' });
  assert.equal(admit({}, group), null);
  assert.equal(admit({ groupPolicy: 'disabled' }, group), 'group_disabled');
  assert.equal(admit({ groupPolicy: 'allowlist', groups: ['room@123'] }, group), null);
  assert.equal(admit({ groupPolicy: 'allowlist', groups: ['other'] }, group), 'group_not_allowlisted');
  assert.equal(admit({ allowedUsers: ['wxid_other'] }, group), 'sender_not_allowed');
  // groupAllowedChats 跳过 allowed_users
  assert.equal(admit({ allowedUsers: ['wxid_other'], groupAllowedChats: ['room@123'] }, group), null);
  // groupAllowFrom 匹配 senderId / senderName
  assert.equal(admit({ groupAllowFrom: ['小明'] }, group), null);
  assert.equal(admit({ groupAllowFrom: ['别人'] }, group), 'sender_not_allowed');
  // requireMention
  assert.equal(admit({ requireMention: true }, group), 'not_mentioned');
  assert.equal(admit({ requireMention: true }, { ...group, isGroupMention: true }), null);
  assert.equal(admit({ requireMention: true, freeResponseGroups: ['room@123'] }, group), null);
});

test('chat identity and account prefixing', () => {
  const dm = chatIdentity(baseMessage(), 'default');
  assert.deepEqual([dm.chatId, dm.conversationId, dm.kind], ['wxid_user', 'wxid_user', 'direct']);
  const dmShop = chatIdentity(baseMessage(), 'shop');
  assert.deepEqual([dmShop.chatId, dmShop.conversationId], ['shop/wxid_user', 'shop/wxid_user']);
  const group = chatIdentity(baseMessage({ isGroup: true, groupId: 'room@123' }), 'shop');
  assert.deepEqual([group.chatId, group.conversationId, group.kind], ['shop/group:room@123', 'shop/room@123', 'group']);
  assert.equal(prefixChatId('default', 'x'), 'x');
  assert.deepEqual(splitAccount('shop/wxid_user', ['shop']), { account: 'shop', chatId: 'wxid_user' });
  assert.deepEqual(splitAccount('wms_chat:wxid_user', ['shop']), { account: null, chatId: 'wxid_user' });
});

test('normalizeInbound maps text DM into bridge message shape', () => {
  const message = normalizeInbound(baseMessage({ content: '/help' }), { account: 'default', settings: {} });
  assert.equal(message.kind, 'direct');
  assert.equal(message.conversationId, 'wxid_user');
  assert.equal(message.senderId, 'wxid_user');
  assert.equal(message.content, '/help');
  assert.equal(message.controlText, '/help');
  assert.equal(message.addressed, true);
  assert.deepEqual(message.images, []);
  assert.deepEqual(message.files, []);
  assert.equal(message.replyTarget.chatId, 'wxid_user');
  assert.equal(message.replyTarget.kind, 'direct');
});

test('normalizeInbound maps group message mention state', () => {
  const message = normalizeInbound(baseMessage({
    isGroup: true,
    groupId: 'room@123',
    groupName: '群',
    isGroupMention: true,
    content: '@wxid_bot hi',
  }), { settings: { requireMention: true } });
  assert.equal(message.kind, 'group');
  assert.equal(message.conversationId, 'room@123');
  assert.equal(message.addressed, true);
  assert.equal(message.requiresMention, true);
  assert.equal(message.replyTarget.chatId, 'group:room@123');
});

test('normalizeInbound creates image loaders for http urls and ignores data urls', async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    return {
      ok: true,
      headers: { get: (name) => (name === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
  };
  const image = normalizeInbound(baseMessage({
    type: '图片',
    content: '',
    url: 'https://cdn.example.com/pic.png',
  }), { fetchImpl });
  assert.equal(image.images.length, 1);
  assert.equal(image.images[0].name, 'pic.png');
  const loaded = await image.images[0].load();
  assert.deepEqual([...loaded.data], [1, 2, 3]);
  assert.equal(loaded.mediaType, 'image/png');
  assert.deepEqual(fetched, ['https://cdn.example.com/pic.png']);

  const dataImage = normalizeInbound(baseMessage({
    type: '图片', content: '', url: 'data:image/png;base64,AAAA',
  }), { fetchImpl });
  assert.deepEqual(dataImage.images, []);
  assert.equal(dataImage.files.length, 0);
});

test('normalizeInbound maps file/video/voice types to files with guessed name', () => {
  const file = normalizeInbound(baseMessage({
    type: '文件',
    content: '文件名：报告.pdf',
    url: 'https://cdn.example.com/a/b',
  }), {});
  assert.equal(file.files.length, 1);
  assert.equal(file.files[0].name, '报告.pdf');
  assert.equal(file.plainText, false);

  const video = normalizeInbound(baseMessage({
    type: '视频', content: '', url: 'https://cdn.example.com/v.mp4',
  }), {});
  assert.equal(video.files.length, 1);
  assert.equal(video.files[0].name, 'v.mp4');
});

test('normalizeInbound builds content for namecard, h5 link, video account and location', () => {
  const card = normalizeInbound(baseMessage({
    type: '名片', content: '', mediaInfo: { name: '张三', wxid: 'wxid_zs' },
  }), {});
  assert.match(card.content, /\[名片\] 张三 wxid: wxid_zs/);

  const link = normalizeInbound(baseMessage({
    type: 'h5链接',
    content: '看看这个',
    mediaInfo: { title: '标题', description: '描述', url: 'https://example.com' },
  }), {});
  assert.match(link.content, /看看这个\n标题\n描述\nhttps:\/\/example\.com/);

  const channel = normalizeInbound(baseMessage({
    type: '视频号',
    content: '',
    mediaInfo: { nickname: '号主', desc: '视频描述', url: 'https://example.com/v' },
  }), {});
  assert.match(channel.content, /视频号: 号主/);

  const location = normalizeInbound(baseMessage({ type: '位置', content: '[位置] 某地' }), {});
  assert.equal(location.content, '[位置] 某地');
});

test('media loader enforces size limits and http status', async () => {
  const loader = createMediaLoader('https://cdn.example.com/big', {
    maxBytes: 2,
    fetchImpl: async () => ({
      ok: true,
      headers: { get: (name) => (name === 'content-length' ? '10' : null) },
      arrayBuffer: async () => new ArrayBuffer(10),
    }),
  });
  await assert.rejects(loader(), /size limit/);

  const failing = createMediaLoader('https://cdn.example.com/x', {
    fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null } }),
  });
  await assert.rejects(failing(), /HTTP 404/);
});

test('outbound target parsing and payload building', () => {
  assert.deepEqual(parseTarget('wxid_user'), { isGroup: false, contactId: 'wxid_user' });
  assert.deepEqual(parseTarget('group:room@123'), { isGroup: true, groupId: 'room@123' });
  assert.deepEqual(
    parseTarget('group:room@123|wxid_a, wxid_b'),
    { isGroup: true, groupId: 'room@123', mentionIds: ['wxid_a', 'wxid_b'] },
  );
  assert.deepEqual(parseTarget('wms_chat:wxid_user'), { isGroup: false, contactId: 'wxid_user' });
  assert.deepEqual(
    buildPayload('group:room@123|wxid_a', [textMessage('hi'), imageMessage('https://x/y.png')]),
    {
      isGroup: true,
      groupId: 'room@123',
      mentionIds: ['wxid_a'],
      messages: [{ type: 1, content: 'hi' }, { type: 2, url: 'https://x/y.png' }],
    },
  );
});

test('splitText splits long text within limit', () => {
  assert.deepEqual(splitText('abc', 10), ['abc']);
  const chunks = splitText('a'.repeat(25), 10);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((chunk) => chunk.length <= 10));
  assert.equal(chunks.join(''), 'a'.repeat(25));
});


test('imageBase64Message builds a type 3 payload with the base64 payload in url', () => {
  assert.deepEqual(imageBase64Message('iVBORw0KGgo='), { type: 3, url: 'iVBORw0KGgo=' });
});

test('stripAccountPrefix removes the current account prefix from reply targets', () => {
  assert.equal(stripAccountPrefix('jarvis/wxid_123', 'jarvis'), 'wxid_123');
  assert.equal(stripAccountPrefix('jarvis/group:room@1', 'jarvis'), 'group:room@1');
  assert.equal(stripAccountPrefix('other/wxid_123', 'jarvis'), 'other/wxid_123');
  assert.equal(stripAccountPrefix('wxid_123', 'jarvis'), 'wxid_123');
  assert.equal(stripAccountPrefix('jarvis/wxid_123', 'default'), 'jarvis/wxid_123');
  assert.equal(stripAccountPrefix('wms_chat:jarvis/wxid_123', 'jarvis'), 'wxid_123');
});
