# dsh-wms-plugin

把 **微秘书（WMS Chat / wechat.aibotk.com）** 接入 **DeepSeek Harness（DSH）** 的渠道插件。

本插件复用了 [dsh-im](https://github.com/xmanrui/dsh-im) 的共享桥接层（MIT，见 `LICENSE.dsh-im`），
并参考 Hermes 的 `wms-chat` 插件实现了微秘书的 MQTT 协议、消息类型解析、群/私聊准入和出站 payload。

## 功能

- 通过微秘书开放接口获取 MQTT 连接参数：`GET {apiBaseUrl}/openapi/v1/openclaw/chat/config?apiKey=...`
- MQTT 长连接：每次建连生成随机 clientId 后缀，QoS 1 订阅/发布，断线后指数退避重连（±10% 抖动、
  最多重试次数可配），每次重连重新拉取配置并丢弃旧连接的过期回调
- 入站消息类型：文字、图片、视频、文件、语音、名片、h5链接、视频号、位置、历史记录
  - 图片作为图片附件交给模型；视频/语音/文件作为文件附件（http/https URL 下载，`data:`/base64 忽略）
  - 名片、h5链接、视频号会把标题/描述/链接补充到模型可见的文本中
- 出站消息：文字（长文本自动切分）、群聊 @ 指定成员、多账号路由
- 群/私聊准入：`allowedUsers`、`groupPolicy`（open / allowlist / disabled）、`groups`、
  `groupAllowedChats`、`groupAllowFrom`、`requireMention`、`freeResponseGroups`
- 复用共享桥接层的全部命令与会话能力：`/help /new /clear /compact /plan /goal /stop /steer /model /reasoning /session ...`、
  审批与提问交互、流式输出、会话与工作区绑定等
- 管理 RPC（`/wms`）：`connection.status`、`bot.add`、`bot.reconnect`、`bot.delete`
- 多账号：默认账号 `default`，也可以配置 `shop` 等命名账号；同一好友/群在不同账号下会话互相隔离

## 使用方式（快速开始）

1. **准备微秘书 API Key**：在微秘书后台（wechat.aibotk.com）获取 API Key，并确认账号/机器人已开启。

2. **把插件安装到 DSH 的 profile**（以 `web` 为例）：

   ```bash
   dsh plugin --profile web add /path/to/dsh-wms-plugin
   ```

   或在本机源码检出目录中：

   ```bash
   node /home/leochen/project/deepseek-harness/apps/cli/lib/bin.js plugin --profile web add /home/leochen/project/agent-plugin/dsh-wms-plugin
   ```

   安装后确认 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 里出现 `dsh-wms-plugin`。

3. **启动 DSH Web**：

   ```bash
   dsh web
   ```

4. **在界面里添加账号**：打开 DSH「设置」→ 左侧「微秘书」→ 点「添加账号」，填写微秘书 API Key（其他项可选），保存后账号会自动连接 MQTT。状态变成「已连接」即可使用。

   也可以不用界面，改用环境变量启动：

   ```bash
   WMS_CHAT_API_KEY="你的 API Key" dsh web
   ```

   或写入 `~/.dsh/integrations/dsh-wms/config.json` / profile 的 `cordis.patch.yml`（见下文“配置”）。

5. **在微信里对话**：用微信给微秘书机器人发消息，插件会把消息转给 DSH 当前会话；回复会发回同一个私聊或群。

   - 私聊默认所有人可用；如需限制，在设置页或配置里填 `allowedUsers`（wxid 列表，`*` 表示全部）。
   - 群聊默认 `groupPolicy: open`（所有群可用）；需要只允许指定群时设为 `allowlist` 并填写 `groups`。
   - 如果开启 `requireMention`，群里需要 `@机器人` 才会触发回复。
   - 支持在微信里直接发送 `/help`、`/new`、`/clear`、`/stop`、`/model` 等命令（完整列表见 `/help`）。

6. **多账号**：在设置页添加不同账号名（如 `shop`），或配置 `accounts`。非 `default` 账号的会话会自动带账号前缀隔离；同一个微信好友/群可分别与不同微秘书账号对话。

7. **重启/排错**：修改配置或断线后在设置页点「重新连接」；删除账号会停止连接并清理本机保存的配置与会话映射（微秘书后台的机器人不会被删除）。

## 安装到 DSH

```bash
# 安装到 web profile（以本地路径为例）
dsh plugin --profile web add /home/leochen/project/agent-plugin/dsh-wms-plugin
```

或者把本包发布/链接后，在 profile 的 `cordis.patch.yml` 里插入：

```yaml
- insert:
    - id: dsh-wms-plugin
      name: dsh-wms-plugin
      # 也可以在这里直接写 config（见下文“配置”）
```

## 界面截图

设置页中的「微秘书」账号管理：

![微秘书设置页](docs/screenshots/wms-settings.png)

添加 / 更新微秘书账号：

![添加微秘书账号](docs/screenshots/wms-settings-add.png)

## 设置界面

插件自带 DSH Web 设置页（`dsh.client` + `lib/client.js`）：打开 DSH 的「设置」，左侧会出现
**微秘书** 标签页，可以：

- 查看所有微秘书账号的连接状态（已连接 / 连接中 / 未连接 / 异常）、在线数量与最近错误
- 点击「添加账号」填写账号名、微秘书 API Key、接口地址、私聊白名单、群策略、群白名单、群里是否需要 @机器人
- 对已有账号执行「重新连接」或「删除账号」（删除会同时清除本机保存的账号配置和会话状态）
- 每 5 秒自动刷新状态，也可以手动刷新

修改客户端源码后重新构建：

```bash
npm run build:client   # 输出 lib/client.js
```

## 配置

配置来源按优先级合并：

1. 环境变量（只作用于 `default` 账号）
2. 插件 config（`cordis.patch.yml` 中 `dsh-wms-plugin` 的 `config`，或 profile 配置）
3. DSH 数据目录下保存的 `config.json`（`bot.add` RPC 会写入这里）

数据目录：`$DSH_HOME/integrations/dsh-wms/`（默认 `~/.dsh/integrations/dsh-wms/`），
包含 `config.json`、`workspaces.json`、`accounts/<账号名>/state.json`。

### 插件 config 示例

```yaml
- insert:
    - id: dsh-wms-plugin
      name: dsh-wms-plugin
      config:
        apiKey: "你的微秘书 API Key"        # 也可以不写，改用 WMS_CHAT_API_KEY
        apiBaseUrl: "https://api-bot.aibotk.com"
        allowedUsers: ["wxid_xxx"]           # 为空表示不限制
        groupPolicy: open                    # open | allowlist | disabled
        groups: []                           # groupPolicy=allowlist 时的群白名单
        groupAllowedChats: []                # 整群授权：跳过 allowedUsers
        groupAllowFrom: []                   # 按 senderId / senderName 过滤（支持 *）
        requireMention: false                # 群里是否需要 @机器人
        freeResponseGroups: []               # 免 @ 的群
        replyTimeoutMs: 600000
        maxMessageChars: 4000
        maxMediaBytes: 20971520
        maxReconnectAttempts: 10
        reconnectBaseDelayMs: 2000
        accounts:                            # 多账号
          - name: shop
            apiKey: "另一个 API Key"
            allowedUsers: ["wxid_shop_owner"]
```

### 环境变量（default 账号）

| 变量 | 说明 |
| --- | --- |
| `WMS_CHAT_API_KEY` | 微秘书 API Key |
| `WMS_CHAT_API_BASE_URL` | 接口地址，默认 `https://api-bot.aibotk.com` |
| `WMS_CHAT_ALLOWED_USERS` | 私聊/群发送者白名单（逗号分隔，`*` 通配） |
| `WMS_CHAT_GROUP_POLICY` | `open` / `allowlist` / `disabled` |
| `WMS_CHAT_GROUPS` | 群白名单（逗号分隔） |
| `WMS_CHAT_GROUP_ALLOWED_CHATS` | 整群授权列表 |
| `WMS_CHAT_GROUP_ALLOW_FROM` | 群内发送者过滤 |
| `WMS_CHAT_REQUIRE_MENTION` | 群里是否需要 @机器人 |
| `WMS_CHAT_FREE_RESPONSE_GROUPS` | 免 @ 的群 |
| `WMS_CHAT_MAX_RECONNECT_ATTEMPTS` | 重连次数上限（默认 10） |
| `WMS_CHAT_RECONNECT_BASE_DELAY` | 重连基础延迟（秒，默认 2） |

## 消息协议说明

### 入站（订阅 `reciveTopic`）

公共字段：`content`、`robotId`、`senderId`、`senderName`、`isGroup`、`groupId`、`groupName`、
`isGroupMention`、`timestamp`、`messageId`、`type`、`conversionId`、`conversionName`、`isMyself`、`url`、`mediaInfo`。

- 自回声（`isMyself === true` 或 `senderId === robotId`）直接丢弃
- 群聊未 @ 且配置了 `requireMention` 时丢弃
- `type` 枚举：`文字` `图片` `视频` `文件` `语音` `名片` `h5链接` `视频号` `位置` `历史记录`

### 出站（发布 `sendTopic`）

私聊：

```json
{ "isGroup": false, "contactId": "wxid_user", "messages": [{ "type": 1, "content": "文字" }] }
```

群聊：

```json
{ "isGroup": true, "groupId": "roomid_xxx", "mentionIds": ["wxid_a"], "messages": [{ "type": 1, "content": "文字" }] }
```

消息体 `type`：`1` = 文字，`2` = 图片 URL。

## 开发与测试

```bash
npm install
npm test
```

测试使用 `node --test`，覆盖配置拉取与校验、入站解析/准入/各类消息归一化、出站 payload、
MQTT 连接/重连/过期回调丢弃，以及控制器与 RPC 处理。

本地 DSH 冒烟（临时 profile）：

```bash
export DSH_HOME=/tmp/dsh-wms-test
node /home/leochen/project/deepseek-harness/apps/cli/lib/bin.js --profile wmstest --from-default-profile web --dump-config
node /home/leochen/project/deepseek-harness/apps/cli/lib/bin.js plugin --profile wmstest add .
WMS_CHAT_API_KEY=... node /home/leochen/project/deepseek-harness/apps/cli/lib/bin.js --profile wmstest --no-open --port 0
```

## 目录结构

- `src/channels/wms/`：微秘书渠道实现（API、MQTT 客户端、入站、出站、配置、状态、桥接、运行时、控制器）
- `src/channels/shared/`：来自 dsh-im 的共享桥接层（Harness 客户端、TextHarnessBridge、工作区、状态存储等）
- `plugin-src/host/channels/wms/`：DSH 宿主插件（生产装配、连接守护、管理 RPC）
- `plugin-src/host/index.mjs`：宿主插件入口
- `test/`：单元测试
