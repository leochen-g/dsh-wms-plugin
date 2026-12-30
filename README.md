# dsh-wms-plugin

把 **微秘书（WMS Chat / wechat.aibotk.com）** 接入 **DeepSeek Harness（DSH）** 的插件，让微信私聊和群聊可以直接和 DSH 对话。

## 功能

- 在微信私聊和群聊中与 DSH 对话，支持文字、图片、文件、视频、语音等消息
- 支持将 DSH 生成的图片作为微秘书图片消息发送（本地图片自动转为图片数据发送，不发送本地路径）
- 群聊支持白名单、是否需要 `@机器人` 等控制
- 支持 `/help`、`/new`、`/clear`、`/compact`、`/plan`、`/goal`、`/stop`、`/steer`、`/model`、`/reasoning`、`/session` 等常用命令
- 支持 DSH 的审批与提问交互、流式回复、会话与工作区绑定
- 支持多个微秘书账号，不同账号的会话互相隔离
- 支持在 DSH Web 设置页中可视化管理账号：查看状态、添加/更新账号、重新连接、删除账号
- 断线自动重连

## 界面截图

设置页中的「微秘书」账号管理：

![微秘书设置页](docs/screenshots/wms-settings.png)

添加 / 更新微秘书账号：

![添加微秘书账号](docs/screenshots/wms-settings-add.png)

## 使用方式

### 1. 准备微秘书 API Key

在微秘书后台（wechat.aibotk.com）获取 API Key，并确认账号/机器人已开启。

### 2. 安装插件

任选一种方式安装到 DSH 的 `web` profile：

```bash
# 方式一：直接从 GitHub 安装
dsh plugin --profile web add github:leochen-g/dsh-wms-plugin

# 方式二：克隆仓库后安装
git clone https://github.com/leochen-g/dsh-wms-plugin.git
cd dsh-wms-plugin
dsh plugin --profile web add .
```

也可以在 DSH「插件」页开启实验性功能 **自定义插件索引**，在 Discover / 「索引源」中添加：

```text
https://raw.githubusercontent.com/leochen-g/dsh-wms-plugin/main/index.json
```

或 Git 仓库源 `git+https://github.com/leochen-g/dsh-wms-plugin.git`，然后在 Discover 中搜索「微秘书」直接安装。通过索引安装的 Git 版本在插件页会显示「有更新」，可以一键更新。

安装后确认 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 里出现 `dsh-wms-plugin`。

### 3. 启动 DSH Web

```bash
dsh web
```

### 4. 添加微秘书账号

打开 DSH 的「设置」→ 左侧「微秘书」→ 点击「添加账号」，填写微秘书 API Key（其他配置可选），保存后账号会自动连接。状态显示「已连接」即可使用。

也可以不用界面，改用环境变量启动：

```bash
WMS_CHAT_API_KEY="你的 API Key" dsh web
```

### 5. 在微信里对话

用微信给微秘书机器人发消息即可，回复会发回同一个私聊或群。

- 私聊默认所有人可用；如需限制，可在设置页或配置里填写私聊白名单（wxid 列表，`*` 表示全部）
- 群聊默认所有群可用；可设置为仅白名单群或禁用群聊
- 开启「群里需要 @机器人」后，群里需要 `@机器人` 才会回复
- 可在微信里直接发送 `/help` 查看全部命令

### 6. 多账号

在设置页添加不同账号名（如 `shop`）即可使用多个微秘书账号。不同账号下的会话互相隔离，同一个微信好友或群可以分别与不同账号对话。

### 7. 常见操作

- 修改配置或断线后，在设置页点击「重新连接」
- 删除账号会停止连接并清理本机保存的配置和会话映射，微秘书后台的机器人不会被删除

## 配置说明

在设置页添加账号时，可以配置以下选项：

| 选项 | 说明 |
| --- | --- |
| 账号名 | 默认 `default`，只能包含字母、数字、`_`、`-` |
| 微秘书 API Key | 必填 |
| 私聊白名单 | wxid 列表，逗号分隔，`*` 表示全部；留空表示不限制 |
| 群策略 | `open`（所有群）、`allowlist`（仅白名单群）、`disabled`（禁用群聊） |
| 群白名单 | 群策略为 `allowlist` 时生效 |
| 群里需要 @机器人 | 开启后群消息需要 @ 机器人才会回复 |

高级配置也可以通过 profile 的 `cordis.patch.yml` 或环境变量完成：

```yaml
- insert:
    - id: dsh-wms-plugin
      name: dsh-wms-plugin
      config:
        apiKey: "你的微秘书 API Key"
        allowedUsers: ["wxid_xxx"]
        groupPolicy: open
        groups: []
        requireMention: false
        accounts:
          - name: shop
            apiKey: "另一个 API Key"
            allowedUsers: ["wxid_shop_owner"]
```

常用环境变量（作用于 `default` 账号）：

| 变量 | 说明 |
| --- | --- |
| `WMS_CHAT_API_KEY` | 微秘书 API Key |
| `WMS_CHAT_ALLOWED_USERS` | 私聊/群发送者白名单（逗号分隔） |
| `WMS_CHAT_GROUP_POLICY` | `open` / `allowlist` / `disabled` |
| `WMS_CHAT_GROUPS` | 群白名单 |
| `WMS_CHAT_REQUIRE_MENTION` | 群里是否需要 @机器人 |

## 问题排查

- 设置页显示「未连接」或「异常」：检查 API Key 是否正确、网络是否正常，然后点击「重新连接」
- 群里不回复：检查群策略是否为 `disabled`、群是否在 `allowlist` 白名单中，以及是否开启了「需要 @机器人」
- 更新插件后如果没有生效：重启 DSH，或在设置页点击「重新连接」
