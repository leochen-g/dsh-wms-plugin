window.__ModuleLoader__.load({
  id: "dsh-wms-plugin",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// plugin-src/client/index.js
var index_exports = {};
__export(index_exports, {
  WmsSettingsPage: () => WmsSettingsPage,
  apply: () => apply,
  inject: () => inject,
  name: () => name,
  unwrapRpcResult: () => unwrapRpcResult
});
module.exports = __toCommonJS(index_exports);

// plugin-src/management-rpc.mjs
function rpcEndpoint(channel) {
  if (!/^\/[A-Za-z0-9._~-]+$/.test(channel)) throw new TypeError("Invalid IM RPC channel");
  return `dsh-im${channel}`;
}
function managementHttpStatus(cause, endpoint) {
  if (Number.isInteger(cause?.status) && cause.status >= 100 && cause.status <= 599) return cause.status;
  const prefix = `transport failure for /api/${endpoint}: HTTP `;
  if (!endpoint || typeof cause?.message !== "string" || !cause.message.startsWith(prefix)) return void 0;
  const status = Number(cause.message.slice(prefix.length));
  return Number.isInteger(status) && status >= 100 && status <= 599 && cause.message === `${prefix}${status}` ? status : void 0;
}
function managementErrorMessage(status) {
  if (status === 401) return "DSH \u767B\u5F55\u72B6\u6001\u65E0\u6548\u6216\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u901A\u8FC7\u6709\u6548\u542F\u52A8\u94FE\u63A5\u91CD\u65B0\u767B\u5F55\u3002";
  if (status === 403) return "DSH \u62D2\u7EDD\u4E86\u5F53\u524D\u7BA1\u7406\u8BF7\u6C42\uFF08HTTP 403\uFF09\u3002\u8BF7\u68C0\u67E5\u8BBF\u95EE\u6743\u9650\u3001\u53EF\u4FE1\u5730\u5740\u914D\u7F6E\u53CA\u4EE3\u7406\u8BBE\u7F6E\uFF1B\u82E5\u542F\u7528\u4E86\u4EC5\u672C\u673A\u8BBF\u95EE\uFF0C\u8BF7\u6309\u8BE5\u9650\u5236\u8BBF\u95EE\u3002";
  if (status === 404) return "DSH \u7BA1\u7406\u63A5\u53E3\u4E0D\u5B58\u5728\uFF08HTTP 404\uFF09\uFF0C\u8BF7\u68C0\u67E5 Host \u4E0E\u63D2\u4EF6\u7248\u672C\u53CA\u4EE3\u7406\u8DEF\u5F84\uFF0C\u91CD\u542F\u540E\u91CD\u8BD5\u3002";
  if (status >= 500) return "DSH \u7BA1\u7406\u670D\u52A1\u6682\u65F6\u5F02\u5E38\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u72B6\u6001\u6216\u7A0D\u540E\u91CD\u8BD5\u3002";
  return "DSH \u7BA1\u7406\u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u72B6\u6001\u548C\u7F51\u7EDC\u8FDE\u63A5\u540E\u91CD\u8BD5\u3002";
}
async function callManagementRpc(connection, channel, method, payload, signal) {
  let endpoint;
  try {
    endpoint = rpcEndpoint(channel);
    return await connection.rpc.call("/api", endpoint, { method, payload }, signal);
  } catch (cause) {
    if (signal?.aborted || cause?.name === "AbortError") throw cause;
    const httpStatus = managementHttpStatus(cause, endpoint);
    const error = new Error(managementErrorMessage(httpStatus), { cause });
    error.code = "management-unreachable";
    error.details = {
      operation: method,
      stage: "management.request",
      occurredAt: (/* @__PURE__ */ new Date()).toISOString(),
      ...httpStatus === void 0 ? {} : { httpStatus }
    };
    throw error;
  }
}

// plugin-src/client/index.js
var React = __toESM(require("react"), 1);
var name = "wms-settings";
var inject = ["slots", "connection"];
var WMS_RPC_CHANNEL = "/wms";
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function unwrapRpcResult(result) {
  if (!isRecord(result) || typeof result.ok !== "boolean") {
    throw new Error("\u5FAE\u79D8\u4E66\u670D\u52A1\u8FD4\u56DE\u4E86\u65E0\u6CD5\u8BC6\u522B\u7684\u54CD\u5E94");
  }
  if (!result.ok) {
    const error = new Error(result.error?.message || "\u5FAE\u79D8\u4E66\u64CD\u4F5C\u5931\u8D25");
    error.code = result.error?.code || "WMS_RPC_ERROR";
    throw error;
  }
  return result.value;
}
function normalizeStatus(value) {
  const source = isRecord(value) ? value : {};
  const bots = Array.isArray(source.bots) ? source.bots.filter(isRecord).map((bot) => ({
    botId: typeof bot.botId === "string" ? bot.botId : "",
    connected: bot.connected === true,
    state: typeof bot.state === "string" ? bot.state : bot.connected ? "connected" : "offline",
    error: isRecord(bot.error) ? bot.error : null,
    lastError: typeof bot.lastError === "string" ? bot.lastError : null,
    apiBaseUrl: typeof bot.apiBaseUrl === "string" ? bot.apiBaseUrl : "",
    allowedUsers: Array.isArray(bot.allowedUsers) ? bot.allowedUsers : [],
    groups: Array.isArray(bot.groups) ? bot.groups : [],
    groupPolicy: typeof bot.groupPolicy === "string" ? bot.groupPolicy : "open",
    requireMention: bot.requireMention === true,
    bot: isRecord(bot.bot) ? bot.bot : {},
    health: isRecord(bot.health) ? bot.health : {}
  })) : [];
  return {
    bots,
    totals: {
      configured: bots.length,
      connected: bots.filter((bot) => bot.connected).length
    }
  };
}
var h = React.createElement;
var styles = {
  page: { display: "flex", flexDirection: "column", gap: "16px", padding: "4px 0" },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" },
  title: { fontSize: "18px", fontWeight: 600, margin: 0 },
  subtitle: { fontSize: "13px", opacity: 0.7, margin: "4px 0 0" },
  row: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" },
  button: {
    padding: "6px 12px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.35)",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
    fontSize: "13px"
  },
  primary: {
    padding: "6px 12px",
    borderRadius: "6px",
    border: "1px solid transparent",
    background: "#2f6fed",
    color: "#fff",
    cursor: "pointer",
    fontSize: "13px"
  },
  danger: {
    padding: "6px 12px",
    borderRadius: "6px",
    border: "1px solid rgba(220,60,60,0.5)",
    background: "transparent",
    color: "#e5484d",
    cursor: "pointer",
    fontSize: "13px"
  },
  card: {
    border: "1px solid rgba(128,128,128,0.25)",
    borderRadius: "10px",
    padding: "14px",
    display: "flex",
    flexDirection: "column",
    gap: "8px"
  },
  cardHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" },
  badge: {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    fontSize: "12px",
    padding: "2px 8px",
    borderRadius: "999px",
    border: "1px solid rgba(128,128,128,0.35)"
  },
  dot: (color) => ({ width: "8px", height: "8px", borderRadius: "50%", background: color }),
  field: { display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px" },
  input: {
    padding: "6px 8px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.35)",
    background: "transparent",
    color: "inherit",
    fontSize: "13px"
  },
  select: {
    padding: "6px 8px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.35)",
    background: "transparent",
    color: "inherit",
    fontSize: "13px"
  },
  error: { color: "#e5484d", fontSize: "13px" },
  notice: { color: "#2f9e44", fontSize: "13px" },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" },
  muted: { fontSize: "12px", opacity: 0.7 }
};
function stateColor(bot) {
  if (bot.connected) return "#2f9e44";
  if (bot.state === "error") return "#e5484d";
  if (bot.state === "connecting") return "#f59f00";
  return "#868e96";
}
function stateLabel(bot) {
  if (bot.connected) return "\u5DF2\u8FDE\u63A5";
  if (bot.state === "error") return "\u5F02\u5E38";
  if (bot.state === "connecting") return "\u8FDE\u63A5\u4E2D";
  return "\u672A\u8FDE\u63A5";
}
function AccountCard({ bot, busy, onReconnect, onDelete }) {
  return h(
    "div",
    { style: styles.card },
    h(
      "div",
      { style: styles.cardHead },
      h(
        "div",
        null,
        h("strong", null, bot.bot?.name || bot.botId),
        h("div", { style: styles.muted }, `\u8D26\u53F7\uFF1A${bot.botId}`)
      ),
      h(
        "span",
        { style: styles.badge },
        h("span", { style: styles.dot(stateColor(bot)) }),
        stateLabel(bot)
      )
    ),
    h(
      "div",
      { style: styles.muted },
      `API Key\uFF1A${bot.bot?.idMasked || "\u5DF2\u4FDD\u5B58"} \xB7 \u63A5\u53E3\uFF1A${bot.apiBaseUrl || "\u9ED8\u8BA4"}`
    ),
    h(
      "div",
      { style: styles.muted },
      `\u79C1\u804A\u767D\u540D\u5355\uFF1A${bot.allowedUsers.length ? bot.allowedUsers.join(", ") : "\u4E0D\u9650"} \xB7 \u7FA4\u7B56\u7565\uFF1A${bot.groupPolicy} \xB7 \u7FA4\u91CC\u9700 @\uFF1A${bot.requireMention ? "\u662F" : "\u5426"}`
    ),
    bot.error?.message || bot.lastError ? h("div", { style: styles.error }, bot.error?.message || bot.lastError) : null,
    bot.health?.summary ? h("div", { style: styles.muted }, bot.health.summary) : null,
    h(
      "div",
      { style: styles.row },
      h("button", {
        type: "button",
        style: styles.button,
        disabled: busy,
        onClick: () => onReconnect(bot.botId)
      }, "\u91CD\u65B0\u8FDE\u63A5"),
      h("button", {
        type: "button",
        style: styles.danger,
        disabled: busy,
        onClick: () => onDelete(bot.botId)
      }, "\u5220\u9664\u8D26\u53F7")
    )
  );
}
function AddAccountForm({ busy, onCancel, onSubmit }) {
  const [botId, setBotId] = React.useState("default");
  const [apiKey, setApiKey] = React.useState("");
  const [apiBaseUrl, setApiBaseUrl] = React.useState("");
  const [allowedUsers, setAllowedUsers] = React.useState("");
  const [groupPolicy, setGroupPolicy] = React.useState("open");
  const [requireMention, setRequireMention] = React.useState(false);
  const [groups, setGroups] = React.useState("");
  const submit = (event) => {
    event.preventDefault();
    if (busy) return;
    const payload = {
      botId: botId.trim() || "default",
      apiKey: apiKey.trim(),
      apiBaseUrl: apiBaseUrl.trim() || void 0,
      allowedUsers: allowedUsers.split(",").map((s) => s.trim()).filter(Boolean),
      groups: groups.split(",").map((s) => s.trim()).filter(Boolean),
      groupPolicy,
      requireMention
    };
    void onSubmit(payload);
  };
  return h(
    "form",
    { onSubmit: submit, style: styles.card },
    h("strong", null, "\u6DFB\u52A0 / \u66F4\u65B0\u5FAE\u79D8\u4E66\u8D26\u53F7"),
    h(
      "div",
      { style: styles.grid },
      h(
        "label",
        { style: styles.field },
        "\u8D26\u53F7\u540D\uFF08\u5B57\u6BCD/\u6570\u5B57/_-\uFF0C\u9ED8\u8BA4 default\uFF09",
        h("input", {
          style: styles.input,
          value: botId,
          onChange: (e) => setBotId(e.target.value),
          placeholder: "default",
          disabled: busy
        })
      ),
      h(
        "label",
        { style: styles.field },
        "\u5FAE\u79D8\u4E66 API Key",
        h("input", {
          style: styles.input,
          value: apiKey,
          onChange: (e) => setApiKey(e.target.value),
          type: "password",
          placeholder: "\u5FC5\u586B",
          disabled: busy,
          required: true
        })
      ),
      h(
        "label",
        { style: styles.field },
        "\u63A5\u53E3\u5730\u5740\uFF08\u53EF\u9009\uFF09",
        h("input", {
          style: styles.input,
          value: apiBaseUrl,
          onChange: (e) => setApiBaseUrl(e.target.value),
          placeholder: "https://api-bot.aibotk.com",
          disabled: busy
        })
      ),
      h(
        "label",
        { style: styles.field },
        "\u79C1\u804A\u767D\u540D\u5355\uFF08\u9017\u53F7\u5206\u9694\uFF0C* \u8868\u793A\u5168\u90E8\uFF09",
        h("input", {
          style: styles.input,
          value: allowedUsers,
          onChange: (e) => setAllowedUsers(e.target.value),
          placeholder: "wxid_xxx, wxid_yyy",
          disabled: busy
        })
      ),
      h(
        "label",
        { style: styles.field },
        "\u7FA4\u7B56\u7565",
        h(
          "select",
          {
            style: styles.select,
            value: groupPolicy,
            onChange: (e) => setGroupPolicy(e.target.value),
            disabled: busy
          },
          h("option", { value: "open" }, "open\uFF08\u6240\u6709\u7FA4\uFF09"),
          h("option", { value: "allowlist" }, "allowlist\uFF08\u4EC5\u767D\u540D\u5355\u7FA4\uFF09"),
          h("option", { value: "disabled" }, "disabled\uFF08\u7981\u7528\u7FA4\u804A\uFF09")
        )
      ),
      h(
        "label",
        { style: styles.field },
        "\u7FA4\u767D\u540D\u5355\uFF08allowlist \u65F6\u751F\u6548\uFF0C\u9017\u53F7\u5206\u9694\uFF09",
        h("input", {
          style: styles.input,
          value: groups,
          onChange: (e) => setGroups(e.target.value),
          placeholder: "roomid_xxx",
          disabled: busy
        })
      ),
      h(
        "label",
        { style: { ...styles.field, flexDirection: "row", alignItems: "center", gap: "8px" } },
        h("input", {
          type: "checkbox",
          checked: requireMention,
          onChange: (e) => setRequireMention(e.target.checked),
          disabled: busy
        }),
        "\u7FA4\u804A\u4E2D\u9700\u8981 @\u673A\u5668\u4EBA \u624D\u56DE\u590D"
      )
    ),
    h(
      "div",
      { style: styles.row },
      h(
        "button",
        { type: "submit", style: styles.primary, disabled: busy },
        busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u8D26\u53F7"
      ),
      h("button", { type: "button", style: styles.button, onClick: onCancel, disabled: busy }, "\u53D6\u6D88")
    )
  );
}
function WmsSettingsPage({ rpcCall }) {
  const [status, setStatus] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [notice, setNotice] = React.useState(null);
  const call = React.useCallback(
    (method, payload, signal) => Promise.resolve(rpcCall(method, payload, signal)).then(unwrapRpcResult),
    [rpcCall]
  );
  const refresh = React.useCallback(async () => {
    if (!rpcCall) {
      setError("\u5FAE\u79D8\u4E66\u8BBE\u7F6E\u9875\u7F3A\u5C11 RPC \u8FDE\u63A5");
      setLoading(false);
      return;
    }
    try {
      const value = await call("connection.status", {});
      setStatus(normalizeStatus(value));
      setError(null);
    } catch (err) {
      setError(err?.message || "\u65E0\u6CD5\u8BFB\u53D6\u5FAE\u79D8\u4E66\u72B6\u6001");
    } finally {
      setLoading(false);
    }
  }, [call, rpcCall]);
  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 5e3);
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
      setError(err?.message || "\u64CD\u4F5C\u5931\u8D25");
    } finally {
      setBusy(false);
    }
  };
  const onAdd = async (payload) => {
    await run(async () => {
      const value = await call("bot.add", payload);
      setAdding(false);
      return value;
    }, "\u8D26\u53F7\u5DF2\u4FDD\u5B58\uFF0C\u6B63\u5728\u8FDE\u63A5\u5FAE\u79D8\u4E66\u2026");
  };
  const onReconnect = (botId) => {
    void run(() => call("bot.reconnect", { botId }), `\u8D26\u53F7 ${botId} \u6B63\u5728\u91CD\u65B0\u8FDE\u63A5\u2026`);
  };
  const onDelete = (botId) => {
    if (typeof globalThis.confirm === "function" && !globalThis.confirm(`\u5220\u9664\u5FAE\u79D8\u4E66\u8D26\u53F7\u300C${botId}\u300D\uFF1F`)) return;
    void run(() => call("bot.delete", { botId, confirm: true }), `\u8D26\u53F7 ${botId} \u5DF2\u5220\u9664`);
  };
  const bots = status?.bots ?? [];
  return h(
    "div",
    { style: styles.page },
    h(
      "div",
      { style: styles.header },
      h(
        "div",
        null,
        h("h2", { style: styles.title }, "\u5FAE\u79D8\u4E66"),
        h("p", { style: styles.subtitle }, "\u901A\u8FC7\u5FAE\u79D8\u4E66\uFF08WMS Chat\uFF09\u628A\u5FAE\u4FE1\u79C1\u804A\u548C\u7FA4\u804A\u63A5\u5165 DeepSeek Harness\u3002")
      ),
      h(
        "div",
        { style: styles.row },
        status ? h("span", { style: styles.muted }, `${status.totals.connected} / ${status.totals.configured} \u5728\u7EBF`) : null,
        h("button", { type: "button", style: styles.button, disabled: busy, onClick: () => {
          void refresh();
        } }, "\u5237\u65B0"),
        h("button", {
          type: "button",
          style: styles.primary,
          disabled: busy,
          onClick: () => setAdding((v) => !v)
        }, adding ? "\u6536\u8D77\u8868\u5355" : "\u6DFB\u52A0\u8D26\u53F7")
      )
    ),
    error ? h("div", { style: styles.error, role: "alert" }, error) : null,
    notice ? h("div", { style: styles.notice }, notice) : null,
    adding ? h(AddAccountForm, { busy, onCancel: () => setAdding(false), onSubmit: onAdd }) : null,
    loading && !status ? h("div", { style: styles.muted }, "\u6B63\u5728\u8BFB\u53D6\u5FAE\u79D8\u4E66\u72B6\u6001\u2026") : bots.length === 0 ? h(
      "div",
      { style: styles.card },
      h("strong", null, "\u5C1A\u672A\u6DFB\u52A0\u5FAE\u79D8\u4E66\u8D26\u53F7"),
      h("div", { style: styles.muted }, "\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C\u6DFB\u52A0\u8D26\u53F7\u300D\uFF0C\u586B\u5165\u5FAE\u79D8\u4E66\u540E\u53F0\u7684 API Key \u5373\u53EF\u5F00\u59CB\u4F7F\u7528\u3002")
    ) : bots.map((bot) => h(AccountCard, {
      key: bot.botId,
      bot,
      busy,
      onReconnect: (id) => onReconnect(id),
      onDelete: (id) => onDelete(id)
    }))
  );
}
function apply(ctx) {
  const rpcCall = (method, payload, signal) => callManagementRpc(ctx.connection, WMS_RPC_CHANNEL, method, payload, signal);
  const buildPanel = () => h(WmsSettingsPage, { rpcCall });
  ctx.effect(() => ctx.slots.inject("settings.section", () => ctx.slots.register({
    name: "settings.section",
    id: "dsh-wms-plugin",
    order: 22,
    label: () => "\u5FAE\u79D8\u4E66",
    inject: () => ({ rpcCall })
  }, () => h(WmsSettingsPage, { rpcCall }))), "wms-settings: settings section");
}

    return module.exports;
  }
});
