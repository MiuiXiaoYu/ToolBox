# Feishu questions（飞书问答）

当 DSH 任务需要用户确认、选择或补充信息时，`ask_feishu` 会向指定的飞书用户发送交互卡片，并把按钮选择或手动输入作为工具结果返回给模型。

适用于 DSH `0.4.0-rc.2`（`engines.dsh: ^0.4.0-rc.2`）。

导入后打开插件详情页：**设置**标签页会显示「飞书问答配置引导」清单，**概述**标签页显示本 README 的完整说明。

**导入插件包只完成安装，不会自动接通飞书。** 导入后 `ask_feishu` 工具会出现，但还需要按下文完成飞书应用、lark-cli 授权和本地桥接配置，才能真正发送卡片并接收回答。

## 导入后配置清单

- [ ] 创建企业自建飞书应用，开启**机器人能力**并开通所需权限。
- [ ] 在独立的 lark-cli 档案 `feishu-ask` 中保存应用凭据，并完成一次用户授权。
- [ ] 初始化本地桥接，再启动桥接，让长连接监听在线。
- [ ] 在飞书开发者后台选择**使用长连接接收回调**，订阅**卡片回传交互** `card.action.trigger`，并发布应用版本。
- [ ] 发送一张测试卡片，确认点击按钮或提交输入框后本地能收到回答。

## 配置步骤（Windows + desktop profile 示例）

先设置两个路径变量，后续命令会直接使用。安装到其他 profile 时只要替换 `$Plugin` 和 `$LarkCli` 即可：

```powershell
$Plugin  = 'C:\Users\A\.dsh\profiles\desktop\node_modules\@local\dsh-feishu-ask'
$LarkCli = 'C:\Users\A\.dsh\profiles\desktop\node_modules\@larksuite\cli\bin\lark-cli.exe'
```

- `$Plugin`：插件包在本机的安装目录（tarball 导入后是解包副本，不是压缩包路径）。
- `$LarkCli`：DSH 飞书插件所管理的 `lark-cli.exe` 绝对路径；不同机器或 profile 以实际安装位置为准。

### 1. 配置飞书自建应用

1. 打开[飞书开发者后台](https://open.feishu.cn/app)，创建或进入一个**企业自建应用**，不要使用群自定义机器人 Webhook。
2. 在「应用能力」中添加**机器人**。
3. 在「权限管理」开通机器人发消息、读取/更新卡片消息、消费卡片回调所需权限。若后续 `lark-cli` 报 `missing_scopes`，按错误提供的 `missing_scopes` 和 `console_url` 逐项补齐；常见权限包括 `im:message:send_as_bot`、`im:message:readonly`、`im:message:update` 等。
4. 确保应用已发布、可用范围包含你自己，并且你可以和机器人发起私聊。**回调配置留到第 4 步再做**：保存长连接前需要先让本机监听连接上线。

### 2. 建立 lark-cli 独立档案并授权用户

桥接使用独立的 lark-cli 档案 `feishu-ask`，不会覆盖你在 DSH 飞书插件中已连接的默认档案。首次配置：

```powershell
& $LarkCli profile add --name feishu-ask --app-id <你的 App ID> --brand feishu --app-secret-stdin
```

命令会等待从标准输入读取 App Secret。不要把 Secret 写在命令行参数里，也不要提交到 Git。已有 `feishu-ask` 档案、需要更新或轮换凭据时改用：

```powershell
& $LarkCli config init --name feishu-ask --app-id <你的 App ID> --brand feishu --app-secret-stdin
```

然后为该档案完成一次用户身份授权：

```powershell
& $LarkCli --profile feishu-ask auth login --scope offline_access
```

按终端提示打开授权链接并在浏览器中确认。桥接只需要这个最小范围来取得你在该应用下的用户身份；机器人发卡片使用应用身份，不需要额外的用户文档权限。完成后可以核对：

```powershell
& $LarkCli --profile feishu-ask auth status --json --verify
```

应能看到 `identities.bot.status = "ready"` 和 `identities.user.status = "ready"`。

### 3. 初始化并启动本地桥接

```powershell
node "$Plugin\src\cli.mjs" init --lark-profile feishu-ask
node "$Plugin\src\cli.mjs" start
node "$Plugin\src\cli.mjs" status
```

- `init` 会读取已授权的用户身份，把本地 token、收件人 `targetOpenId`、允许回答的用户、端口和 lark-cli 档案名写入运行时目录。默认端口是 `17890`，可用 `--port` 修改；重新初始化用 `--force`。
- 运行时目录默认是 `%DSH_HOME%\feishu-ask\`（未设置 `DSH_HOME` 时为 `%USERPROFILE%\.dsh\feishu-ask\`），可用环境变量 `FEISHU_ASK_STATE_DIR` 覆盖。它**不在插件包目录内**，不会被打进 tarball，升级插件也不会清除配置。
- `status` 应为 `running: true` 且 `listenerReady: true`，此时桥接已建立 `card.action.trigger` 的长连接。之后可随时用 `status` 查看状态、`stop` 停止。

### 4. 在飞书后台启用长连接回调并发布

保持上一步的桥接运行，然后在[开发者后台](https://open.feishu.cn/app)进入该应用：

1. 打开「事件与回调 → 回调配置」，编辑「订阅方式」，选择**使用长连接接收回调**并保存。
2. 在「已订阅的回调」点击「添加回调」，选择**卡片回传交互**，确认标识是 `card.action.trigger`；**不要选旧版 `card.action.trigger_v1`**（旧版不支持长连接）。
3. 若刚刚补充过权限，进入「应用发布 → 版本管理与发布」，创建新版本并发布。需要管理员审核时，等审核通过后再测试。

不需要公网回调 URL，也不要把本地 17890 端口映射到公网。若后台提示没有可用长连接，请确认本机桥接仍在运行（`status`）。

### 5. 发送测试卡片

```powershell
node "$Plugin\src\cli.mjs" ask --question "配置测试：请点击确认" --option "确认" --timeout 180
```

应在飞书私聊「DSH bot」收到卡片。点击「确认」后，命令行输出类似：

```json
{"ok":true,"answer":{"kind":"choice","value":"确认","label":"确认","choiceIndex":0,"answeredAt":"..."}}
```

也可以在 DSH 会话中直接使用 `ask_feishu` 工具。桥接未运行时，工具或 CLI 的 `ask` 会自动在后台启动它。

## 使用方式

- **DSH 工具 `ask_feishu`**：参数包括 `question`（必填）、`title`、`detail`、`options`、`allow_text`、`timeout_seconds`、`source`。最多 5 个按钮选项；没有选项或 `allow_text: true` 时显示手动输入表单。成功返回 `kind: "choice"` 或 `kind: "text"` 及 `value`；超时、取消、发送失败都是错误，**超时不等于批准**。它是模型主动调用的专用工具，不会自动替换 DSH 原生 `ask_user_question` 或权限审批弹窗。
- **CLI 常用命令**：`start` 后台启动、`status` 查看、`ask` 提问、`stop` 停止、`serve` 前台运行、`init` 初始化。
- **本地 HTTP**：`GET http://127.0.0.1:17890/health`；`POST /ask` 需要请求头 `Authorization: Bearer <localToken>` 和 `Content-Type: application/json`，请求体字段为 `question`、`title`、`detail`、`options`、`allowText`、`timeoutSeconds`、`source`，请求会等到用户回答或超时后返回。`localToken` 在运行时目录的 `config.json` 中，不要发给不可信程序。
- **可调默认值**：`cordis.patch.yml` 中的 `defaultTimeoutSeconds`（默认 900，允许 10–3600）、`defaultAllowText`（默认 true）和 `source`（卡片来源标签）可按需在 profile 配置中覆盖。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 点击卡片提示「该应用尚未配置卡片回调」 | 第 4 步尚未完成：在开发者后台保存长连接回调、添加 `card.action.trigger` 并发布版本。 |
| `FEISHU_ASK_NOT_CONFIGURED` | 运行第 3 步的 `init`。 |
| `missing_scopes` / `console_url` | 按错误信息到「权限管理」补权限，并创建、发布新版本；然后重启桥接。 |
| 保存长连接提示没有连接 | 先运行 `node "$Plugin\src\cli.mjs" start` 并确认 `status` 中 `listenerReady: true`，再保存。 |
| 收不到机器人私聊 | 确认应用已发布且可用范围包含自己，机器人可以给你发私信。 |
| `FEISHU_ASK_PORT_IN_USE` | 用 `init --force --port 17891 --lark-profile feishu-ask` 换端口，然后重启桥接。 |
| 报另一个 consumer 已存在 | 同一应用只能有一个卡片回调消费者；先 `node "$Plugin\src\cli.mjs" stop` 停掉旧桥接，再启动。 |
| 发出的卡片一直没回复 | `status` 查看 `pending`/`listenerReady`，并查看 `%DSH_HOME%\feishu-ask\run\bridge.log`。 |

## 安全边界

- 桥接只监听 `127.0.0.1`，`/ask` 需要本地 token；只接受配置中 `allowedOpenIds` 里的飞书用户回答。
- 每个待回答请求只能结算一次；其他人的回调、重复点击，以及超时或取消后的点击均不会改变结果。
- 待回答问题只保存在桥接进程内存中，桥接重启或主机重启后不会恢复，需要重新发起。
- 飞书 App Secret 只保存在 lark-cli 的档案中；不要写入本包、配置文件或聊天记录。若曾暴露，请在开发者后台重置，并用上面的 `config init --name` 更新档案后重启桥接。
- 应用凭据、`config.json`、`run/bridge.log` 均不在分发包内；Web 端点和本地操作仅供本机受信程序使用。
