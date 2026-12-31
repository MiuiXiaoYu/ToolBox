# DSH 远程交互子项目

这个子项目已经实现了**飞书问答桥接**：本地任务需要确认、选择或补充信息时，向用户的飞书私聊发送交互卡片，用户点击按钮或填写表单后，答案返回给本地任务。

原来的「从其他设备访问 DSH Web」仍是调研方案，尚未启动远程 Web 监听；见文末附录。

## 1. 飞书问答桥接（已实现并验证）

### 工作方式

```text
DSH 会话 / 本地项目
        │  ask_feishu 工具，或 POST /ask
        ▼
本地 bridge（127.0.0.1:17890）
        ├─ 发送卡片：lark-cli im +messages-send --as bot
        └─ 接收回调：lark-cli event consume card.action.trigger --as bot
                              │
                              ▼
                    用户在飞书点击按钮或提交表单
```

- 飞书应用使用独立命名档案 `feishu-ask`（应用机器人名 `DSH bot`），不替换原 Feishu 插件的默认 `lark-cli` 档案。
- 飞书事件键 `card.action.trigger` 是单消费者；本机只运行一个桥接进程统一处理所有待回答请求。
- 只有运行时配置 `config.json` 中 `allowedOpenIds` 列表里的用户可以回答；其他人的回调被忽略。
- 当前待回答问题保存在内存里；超时、取消或监听进程异常退出会结束请求并把卡片标记为失效，**超时永远不视为同意**。

### 在 DSH 中使用

本地插件包位于 [feishu-ask](feishu-ask)，已通过插件管理器安装并启用到 `desktop` profile：

- Bundle / 工具提供方：`@local/dsh-feishu-ask`
- 工具名：`ask_feishu`
- 插件行：`include:feishu-ask`
- 插件详情页：**设置**标签页显示设置引导（由 `client.js` 注册到 `plugins.bundle.settings`）；**概述**标签页显示包内完整 README。

当任务需要人类回答时，模型可调用 `ask_feishu`：

```json
{
  "title": "确认操作",
  "question": "是否继续执行？",
  "detail": "将处理 3 个文件。",
  "options": [
    { "label": "继续", "description": "继续处理剩余文件。" },
    { "label": "停止", "description": "保留当前结果。" }
  ],
  "allow_text": true,
  "timeout_seconds": 900,
  "source": "DSH"
}
```

- `options` 最多 5 个；`allow_text` 默认 `true`；没有 `options` 时一定显示手动输入。
- 成功返回 `{"kind":"choice","value":"继续",...}` 或 `{"kind":"text","value":"手动输入内容",...}`。
- 超时、取消、发送失败会作为工具错误返回，不会返回批准。
- 这是**专用工具**。它不会自动接管 DSH 原生的 `ask_user_question` 或权限审批对话框，避免与本地 Web/Desktop 应答器争抢同一个请求。

### 可分发插件包

已生成 npm tarball 插件包：

- [local-dsh-feishu-ask-0.1.4.tgz](<D:\DSH_Workspace\ToolBox\DSH_EXT\dsh-remote-access\dist\local-dsh-feishu-ask-0.1.4.tgz>)（约 26 KB，包含 Host 插件入口、客户端设置引导、runtime、patch、中英文元数据、图标和完整 README；适配 DSH `0.4.0-rc.2`）
- [SHA256SUMS.txt](<D:\DSH_Workspace\ToolBox\DSH_EXT\dsh-remote-access\dist\SHA256SUMS.txt>)

当前 `desktop` profile 已从该 tarball 重新安装并激活（不再是源码目录链接）；`ask_feishu` 工具已重新出现在工具列表中。插件详情页的中文/英文描述、README 和**设置**标签页都会提示导入后需要完成的配置：设置页提供五步配置清单与快捷命令，概述页提供完整步骤、权限和常见问题。插件包不包含飞书 App Secret、`config.json`、本地 token、日志或运行时状态，这些运行时数据保存在 `%DSH_HOME%\feishu-ask\`。

安装到其他 profile 时，在插件管理页/`plugin_manager` 中使用 `install_bundle`，目标填该 `.tgz` 的绝对路径；目标机器需要自行完成飞书应用回调配置、lark-cli 档案授权及 `init`。重新打包可执行：

```powershell
cd .\feishu-ask
npm pack --pack-destination ..\dist
```

### 本地项目通过 CLI 调用

需要 Node.js 24。`feishu-ask.cmd` 位于包目录，以下命令在 `dsh-remote-access` 目录执行：

```powershell
# 查看运行状态
.\feishu-ask\feishu-ask.cmd status

# 后台启动（ask 和 DSH 工具也会在需要时自动启动）
.\feishu-ask\feishu-ask.cmd start

# 单行提问；多个 --option 会变成按钮
.\feishu-ask\feishu-ask.cmd ask --question "是否继续？" --option "继续" --option "停止" --timeout 900

# 用 JSON 传入完整问题（包含选项说明、手动输入开关等）
@'
{
  "title": "选择处理方式",
  "question": "请选择一个方案，或手动填写其他要求。",
  "options": [{ "label": "方案 A" }, { "label": "方案 B" }],
  "allowText": true,
  "timeoutSeconds": 600,
  "source": "My local project"
}
'@ | .\feishu-ask\feishu-ask.cmd ask --input -

# 停止桥接
.\feishu-ask\feishu-ask.cmd stop
```

`ask` 在回答到达前保持阻塞，并在标准输出打印：

```json
{"ok":true,"answer":{"kind":"text","value":"123456","answeredAt":"..."}}
```

### 本地项目通过 HTTP 调用

桥接只监听 `127.0.0.1`，除 `/health` 外的接口需要运行时配置 `config.json` 里的 `localToken`。不要把这个 token 或端口发给不可信程序。

```http
GET http://127.0.0.1:17890/health

POST http://127.0.0.1:17890/ask
Authorization: Bearer <localToken>
Content-Type: application/json

{"question":"是否继续？","options":[{"label":"继续"},{"label":"停止"}],"allowText":true,"timeoutSeconds":900,"source":"My project"}
```

成功响应为 `{"ok":true,"answer":{...}}`；超时返回 HTTP 408，错误体为 `{"ok":false,"error":{"code":"FEISHU_ASK_TIMEOUT","message":"..."}}`。`source` 会显示在卡片副标题，便于区分是哪个本地项目在提问。

### 飞书应用与配置

- 飞书侧需要**企业自建应用 + 机器人能力**，并在开发者后台「事件与回调 → 回调配置」启用**使用长连接接收回调**，订阅**卡片回传交互** `card.action.trigger`，再创建并发布应用版本。
- 机器人需要发送消息的权限；若使用飞书给卡片自动补全原内容，还需要 `im:message:readonly`。本桥接读取结构化回调字段，不使用原始卡片内容。
- 新应用凭据只由 `lark-cli` 的独立命名档案保存，不写在本仓库中。首次使用或轮换凭据后：

```powershell
# 首次在用户明确授权下创建独立应用档案（secret 用 stdin，不出现在命令行参数）
<secret> | & 'C:\Users\A\.dsh\profiles\desktop\node_modules\@larksuite\cli\bin\lark-cli.exe' profile add --name feishu-ask --app-id <app-id> --brand feishu --app-secret-stdin

# 已有档案在开发者后台重置密钥后，更新该档案
<new-secret> | & 'C:\Users\A\.dsh\profiles\desktop\node_modules\@larksuite\cli\bin\lark-cli.exe' config init --name feishu-ask --app-id <app-id> --brand feishu --app-secret-stdin

# 为该档案完成一次用户身份授权
& 'C:\Users\A\.dsh\profiles\desktop\node_modules\@larksuite\cli\bin\lark-cli.exe' --profile feishu-ask auth login --scope offline_access --no-wait --json

# 生成桥接配置（自动读取授权后的用户 open_id；写入 %DSH_HOME%\feishu-ask\config.json）
node .\feishu-ask\src\cli.mjs init --force --lark-profile feishu-ask
```

- 运行时目录默认是 `%DSH_HOME%\feishu-ask\`（当前为 `C:\Users\A\.dsh\feishu-ask\`），也可用环境变量 `FEISHU_ASK_STATE_DIR` 覆盖。它与插件包目录分离，升级或重装插件不会丢失配置，也不会把本地 token 打进插件包。
- `config.json` 保存 `localToken`、机器人收件人 `targetOpenId`、允许回答的 `allowedOpenIds`、端口和 lark-cli 档案名。
- `run\bridge.log` 只记录请求编号、结果类型和错误摘要，不记录用户填写的答案。日志里也不要粘贴密钥或 token。
- 若应用密钥曾在聊天或公开位置暴露，请在开发者后台重置，并用新值更新 `feishu-ask` 档案。

### 已验证

2026-12-26 至 2026-12-31 在当前机器上完成以下实际验证：

1. 飞书按钮回调：点击「继续」后，本地 `ask` 收到 `{"kind":"choice","value":"继续"}`。
2. 手动输入：表单提交 `123456` 后，本地 `ask` 收到 `{"kind":"text","value":"123456"}`。
3. DSH `ask_feishu` 工具：先停止桥接，再由 DSH 工具调用自动启动桥接并发送卡片；按钮回复成功作为工具结果返回当前会话。
4. 三次交互后，已回复卡片更新成功（`cardUpdateFailures: 0`）。
5. 打包为 tarball 并从该包重新安装到 `desktop` profile 后，插件状态为 `active`，工具从安装副本成功返回 `{"kind":"choice","value":"确认"}`；运行时状态已迁出包目录，位于 `C:\Users\A\.dsh\feishu-ask\`。`0.1.2` 增加了导入后配置引导与中英文描述。
6. DSH 升级到 `0.4.0-rc.2` 后，`0.1.2` 因 `engines.dsh: ^0.3.0-rc.5` 被插件页判为不兼容。`0.1.3` 按当前运行版本更新为 `engines.dsh: ^0.4.0-rc.2`，并重新打包验证。
7. 修复 DSH 0.4 插件详情页「设置」标签为空的问题：`0.1.4` 增加 `client.js`，向 `plugins.bundle.settings` 注册 `feishu-ask-setup`。运行时插槽确认注册为 `active`，组件逻辑覆盖中英文 19 个键；升级后再次通过 `ask_feishu` 实发卡片并收到「已看到」。同时修正了自动启动桥接的工作目录，避免后续升级安装目录被 Windows 锁定。

### 当前限制

- 只发送私聊给配置中的一个用户/一个收件人；不支持群聊路由、多收件人或按人分配。
- 不会自动接管原生 `ask_user_question` / `approval`；如果以后要镜像原生弹窗，需要另行处理本地应答器的竞态与权限审批上下文。
- 不支持多选按钮、附件、富文本答案或用户发送普通文本消息作为回答；手动输入是卡片内的多行文本框，最多 1,000 字符。
- 桥接进程退出/主机重启后，内存中的待回答问题不会恢复；用户要重新发起。首次使用会自动拉起桥接，开机自启尚未配置。
- `lark-cli` 的默认档案和原 Feishu 插件账号未变更；本桥接使用独立 `feishu-ask` 档案。
- 插件设置页目前是不可编辑的配置引导；要调整默认超时、是否允许手动输入或来源标签，可修改 profile patch 中该插件行的 `config`。

### 代码与测试

```powershell
cd .\feishu-ask
npm test
```

- [index.js](feishu-ask/index.js)：DSH Host 插件与 `ask_feishu` 工具。
- [client.js](feishu-ask/client.js)：浏览器端设置引导，注册到插件详情页的 `plugins.bundle.settings` slot。
- [src/bridge.mjs](feishu-ask/src/bridge.mjs)：单消费者事件循环、待回答状态、超时/取消、卡片更新。
- [src/card.mjs](feishu-ask/src/card.mjs)：卡片 2.0 构建、回调解释、输入校验。
- [src/server.mjs](feishu-ask/src/server.mjs) / [src/client.mjs](feishu-ask/src/client.mjs)：仅本机 HTTP 桥接与按需启动。
- [src/cli.mjs](feishu-ask/src/cli.mjs)：`init/start/serve/ask/status/stop`。
- [tests/card.test.mjs](feishu-ask/tests/card.test.mjs) / [tests/bridge.test.mjs](feishu-ask/tests/bridge.test.mjs)：卡片与回调状态机测试。

---

## 附录：DSH Web 远程访问方案（调研，未部署）

如果需要从其他设备查看本机 DSH 的会话、任务进度或直接下达指令，DSH 自带 `web` profile 与远程连接入口：

1. 启动 `dsh --profile web --no-open --host <本机局域网/VPN具体IP> --port 3080`。`--host` 不接受 `0.0.0.0` 或 `::`。
2. 在本机打开终端打印的带启动 token 地址；在「设置 → 远程连接」生成二维码，或审批其他设备的「配对申请」。
3. 其他设备打开 `http://<本机IP>:3080/`；登录后拥有 owner 权限，可看工作区和已有会话、跟随进度、发新任务。
4. 跨网络优先私有组网（Tailscale、ZeroTier、WireGuard 等）或 SSH 转发；公网必须 HTTPS 反向代理并配置 `--public-url` 与 `--trusted-host`。
5. `web` 与 Desktop 共用 `C:\Users\A\.dsh` 的会话/工作区数据，但同一会话跨进程只允许一个活动写入方；不要把两个 Host 同时当作同一活跃会话的控制台。Web 也是独立 profile，偏好与插件要单独配置。
6. 当前本机 `PATH` 中没有 `dsh` 命令；需要时可用桌面安装内自带的 CLI。当前尚未启动任何 Web 远程监听，也未修改 Desktop 的远程访问配置。

此方案中的 token、二维码和已配对设备具有 owner 权限，请按密码保管；DSH 远程连接本身不提供内网穿透或远程唤醒。
