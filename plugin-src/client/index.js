import { callManagementRpc } from '../management-rpc.mjs';
import * as React from 'react';

export const name = 'wms-settings';
export const inject = ['slots', 'connection'];

const WMS_RPC_CHANNEL = '/wms';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function unwrapRpcResult(result) {
  if (!isRecord(result) || typeof result.ok !== 'boolean') {
    throw new Error('微秘书服务返回了无法识别的响应');
  }
  if (!result.ok) {
    const error = new Error(result.error?.message || '微秘书操作失败');
    error.code = result.error?.code || 'WMS_RPC_ERROR';
    throw error;
  }
  return result.value;
}

function normalizeStatus(value) {
  const source = isRecord(value) ? value : {};
  const bots = Array.isArray(source.bots) ? source.bots.filter(isRecord).map((bot) => ({
    botId: typeof bot.botId === 'string' ? bot.botId : '',
    connected: bot.connected === true,
    state: typeof bot.state === 'string' ? bot.state : (bot.connected ? 'connected' : 'offline'),
    error: isRecord(bot.error) ? bot.error : null,
    lastError: typeof bot.lastError === 'string' ? bot.lastError : null,
    apiBaseUrl: typeof bot.apiBaseUrl === 'string' ? bot.apiBaseUrl : '',
    allowedUsers: Array.isArray(bot.allowedUsers) ? bot.allowedUsers : [],
    groups: Array.isArray(bot.groups) ? bot.groups : [],
    groupPolicy: typeof bot.groupPolicy === 'string' ? bot.groupPolicy : 'open',
    requireMention: bot.requireMention === true,
    bot: isRecord(bot.bot) ? bot.bot : {},
    health: isRecord(bot.health) ? bot.health : {},
  })) : [];
  return {
    bots,
    totals: {
      configured: bots.length,
      connected: bots.filter((bot) => bot.connected).length,
    },
  };
}

const h = React.createElement;

const styles = {
  page: { display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0' },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' },
  title: { fontSize: '18px', fontWeight: 600, margin: 0 },
  subtitle: { fontSize: '13px', opacity: 0.7, margin: '4px 0 0' },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  button: {
    padding: '6px 12px', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.35)',
    background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: '13px',
  },
  primary: {
    padding: '6px 12px', borderRadius: '6px', border: '1px solid transparent',
    background: '#2f6fed', color: '#fff', cursor: 'pointer', fontSize: '13px',
  },
  danger: {
    padding: '6px 12px', borderRadius: '6px', border: '1px solid rgba(220,60,60,0.5)',
    background: 'transparent', color: '#e5484d', cursor: 'pointer', fontSize: '13px',
  },
  card: {
    border: '1px solid rgba(128,128,128,0.25)', borderRadius: '10px', padding: '14px',
    display: 'flex', flexDirection: 'column', gap: '8px',
  },
  cardHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' },
  badge: {
    display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px',
    padding: '2px 8px', borderRadius: '999px', border: '1px solid rgba(128,128,128,0.35)',
  },
  dot: (color) => ({ width: '8px', height: '8px', borderRadius: '50%', background: color }),
  field: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px' },
  input: {
    padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.35)',
    background: 'transparent', color: 'inherit', fontSize: '13px',
  },
  select: {
    padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(128,128,128,0.35)',
    background: 'transparent', color: 'inherit', fontSize: '13px',
  },
  error: { color: '#e5484d', fontSize: '13px' },
  notice: { color: '#2f9e44', fontSize: '13px' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' },
  muted: { fontSize: '12px', opacity: 0.7 },
};

function stateColor(bot) {
  if (bot.connected) return '#2f9e44';
  if (bot.state === 'error') return '#e5484d';
  if (bot.state === 'connecting') return '#f59f00';
  return '#868e96';
}

function stateLabel(bot) {
  if (bot.connected) return '已连接';
  if (bot.state === 'error') return '异常';
  if (bot.state === 'connecting') return '连接中';
  return '未连接';
}

function AccountCard({ bot, busy, onReconnect, onDelete }) {
  return h('div', { style: styles.card },
    h('div', { style: styles.cardHead },
      h('div', null,
        h('strong', null, bot.bot?.name || bot.botId),
        h('div', { style: styles.muted }, `账号：${bot.botId}`)),
      h('span', { style: styles.badge },
        h('span', { style: styles.dot(stateColor(bot)) }),
        stateLabel(bot))),
    h('div', { style: styles.muted },
      `API Key：${bot.bot?.idMasked || '已保存'} · 接口：${bot.apiBaseUrl || '默认'}`),
    h('div', { style: styles.muted },
      `私聊白名单：${bot.allowedUsers.length ? bot.allowedUsers.join(', ') : '不限'} · 群策略：${bot.groupPolicy}` +
      ` · 群里需 @：${bot.requireMention ? '是' : '否'}`),
    bot.error?.message || bot.lastError
      ? h('div', { style: styles.error }, bot.error?.message || bot.lastError)
      : null,
    bot.health?.summary ? h('div', { style: styles.muted }, bot.health.summary) : null,
    h('div', { style: styles.row },
      h('button', {
        type: 'button', style: styles.button, disabled: busy,
        onClick: () => onReconnect(bot.botId),
      }, '重新连接'),
      h('button', {
        type: 'button', style: styles.danger, disabled: busy,
        onClick: () => onDelete(bot.botId),
      }, '删除账号')));
}

function AddAccountForm({ busy, onCancel, onSubmit }) {
  const [botId, setBotId] = React.useState('default');
  const [apiKey, setApiKey] = React.useState('');
  const [apiBaseUrl, setApiBaseUrl] = React.useState('');
  const [allowedUsers, setAllowedUsers] = React.useState('');
  const [groupPolicy, setGroupPolicy] = React.useState('open');
  const [requireMention, setRequireMention] = React.useState(false);
  const [groups, setGroups] = React.useState('');

  const submit = (event) => {
    event.preventDefault();
    if (busy) return;
    const payload = {
      botId: botId.trim() || 'default',
      apiKey: apiKey.trim(),
      apiBaseUrl: apiBaseUrl.trim() || undefined,
      allowedUsers: allowedUsers.split(',').map((s) => s.trim()).filter(Boolean),
      groups: groups.split(',').map((s) => s.trim()).filter(Boolean),
      groupPolicy,
      requireMention,
    };
    void onSubmit(payload);
  };

  return h('form', { onSubmit: submit, style: styles.card },
    h('strong', null, '添加 / 更新微秘书账号'),
    h('div', { style: styles.grid },
      h('label', { style: styles.field }, '账号名（字母/数字/_-，默认 default）',
        h('input', {
          style: styles.input, value: botId, onChange: (e) => setBotId(e.target.value),
          placeholder: 'default', disabled: busy,
        })),
      h('label', { style: styles.field }, '微秘书 API Key',
        h('input', {
          style: styles.input, value: apiKey, onChange: (e) => setApiKey(e.target.value),
          type: 'password', placeholder: '必填', disabled: busy, required: true,
        })),
      h('label', { style: styles.field }, '接口地址（可选）',
        h('input', {
          style: styles.input, value: apiBaseUrl, onChange: (e) => setApiBaseUrl(e.target.value),
          placeholder: 'https://api-bot.aibotk.com', disabled: busy,
        })),
      h('label', { style: styles.field }, '私聊白名单（逗号分隔，* 表示全部）',
        h('input', {
          style: styles.input, value: allowedUsers, onChange: (e) => setAllowedUsers(e.target.value),
          placeholder: 'wxid_xxx, wxid_yyy', disabled: busy,
        })),
      h('label', { style: styles.field }, '群策略',
        h('select', {
          style: styles.select, value: groupPolicy,
          onChange: (e) => setGroupPolicy(e.target.value), disabled: busy,
        },
        h('option', { value: 'open' }, 'open（所有群）'),
        h('option', { value: 'allowlist' }, 'allowlist（仅白名单群）'),
        h('option', { value: 'disabled' }, 'disabled（禁用群聊）'))),
      h('label', { style: styles.field }, '群白名单（allowlist 时生效，逗号分隔）',
        h('input', {
          style: styles.input, value: groups, onChange: (e) => setGroups(e.target.value),
          placeholder: 'roomid_xxx', disabled: busy,
        })),
      h('label', { style: { ...styles.field, flexDirection: 'row', alignItems: 'center', gap: '8px' } },
        h('input', {
          type: 'checkbox', checked: requireMention,
          onChange: (e) => setRequireMention(e.target.checked), disabled: busy,
        }),
        '群聊中需要 @机器人 才回复')),
    h('div', { style: styles.row },
      h('button', { type: 'submit', style: styles.primary, disabled: busy },
        busy ? '保存中…' : '保存账号'),
      h('button', { type: 'button', style: styles.button, onClick: onCancel, disabled: busy }, '取消')));
}

export function WmsSettingsPage({ rpcCall }) {
  const [status, setStatus] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [notice, setNotice] = React.useState(null);

  const call = React.useCallback(
    (method, payload, signal) => Promise.resolve(rpcCall(method, payload, signal)).then(unwrapRpcResult),
    [rpcCall],
  );

  const refresh = React.useCallback(async () => {
    if (!rpcCall) {
      setError('微秘书设置页缺少 RPC 连接');
      setLoading(false);
      return;
    }
    try {
      const value = await call('connection.status', {});
      setStatus(normalizeStatus(value));
      setError(null);
    } catch (err) {
      setError(err?.message || '无法读取微秘书状态');
    } finally {
      setLoading(false);
    }
  }, [call, rpcCall]);

  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const run = async (action, successText) => {
    setBusy(true);
    setNotice(null);
    try {
      const value = await action();
      if (value) setStatus(normalizeStatus(value));
      setNotice(successText);
      setError(null);
    } catch (err) {
      setError(err?.message || '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const onAdd = async (payload) => {
    await run(async () => {
      const value = await call('bot.add', payload);
      setAdding(false);
      return value;
    }, '账号已保存，正在连接微秘书…');
  };

  const onReconnect = (botId) => {
    void run(() => call('bot.reconnect', { botId }), `账号 ${botId} 正在重新连接…`);
  };

  const onDelete = (botId) => {
    if (typeof globalThis.confirm === 'function' && !globalThis.confirm(`删除微秘书账号「${botId}」？`)) return;
    void run(() => call('bot.delete', { botId, confirm: true }), `账号 ${botId} 已删除`);
  };

  const bots = status?.bots ?? [];

  return h('div', { style: styles.page },
    h('div', { style: styles.header },
      h('div', null,
        h('h2', { style: styles.title }, '微秘书'),
        h('p', { style: styles.subtitle }, '通过微秘书（WMS Chat）把微信私聊和群聊接入 DeepSeek Harness。')),
      h('div', { style: styles.row },
        status ? h('span', { style: styles.muted }, `${status.totals.connected} / ${status.totals.configured} 在线`) : null,
        h('button', { type: 'button', style: styles.button, disabled: busy, onClick: () => { void refresh(); } }, '刷新'),
        h('button', {
          type: 'button', style: styles.primary, disabled: busy,
          onClick: () => setAdding((v) => !v),
        }, adding ? '收起表单' : '添加账号'))),
    error ? h('div', { style: styles.error, role: 'alert' }, error) : null,
    notice ? h('div', { style: styles.notice }, notice) : null,
    adding ? h(AddAccountForm, { busy, onCancel: () => setAdding(false), onSubmit: onAdd }) : null,
    loading && !status
      ? h('div', { style: styles.muted }, '正在读取微秘书状态…')
      : bots.length === 0
        ? h('div', { style: styles.card },
            h('strong', null, '尚未添加微秘书账号'),
            h('div', { style: styles.muted }, '点击右上角「添加账号」，填入微秘书后台的 API Key 即可开始使用。'))
        : bots.map((bot) => h(AccountCard, {
            key: bot.botId, bot, busy,
            onReconnect: (id) => onReconnect(id),
            onDelete: (id) => onDelete(id),
          })));
}

export function apply(ctx) {
  const rpcCall = (method, payload, signal) =>
    callManagementRpc(ctx.connection, WMS_RPC_CHANNEL, method, payload, signal);
  const buildPanel = () => h(WmsSettingsPage, { rpcCall });
  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'dsh-wms-plugin',
    order: 22,
    label: () => '微秘书',
    inject: () => ({ rpcCall }),
  }, () => h(WmsSettingsPage, { rpcCall }))), 'wms-settings: settings section');
}
