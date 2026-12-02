# 运维与使用说明

本文档收录 README 中放不下的细节：凭据、AccessClient、SFTP、端口转发、MCP 权限迁移与平台差异。产品概览见 [README](../README.md)。

## 凭据与数据

- 密码与私钥口令保存在操作系统凭据存储：Windows Credential Manager、macOS Keychain、Linux keyring；不会写入 `connections.json`、审计或终端日志。
- Linux 当前使用内核 keyring，重启后可能需要重新输入；后续可切换到 Secret Service。`shellx --mcp-stdio` 以独立进程读取同一凭据存储，跨进程/重启场景下可能读不到口令。
- `shellx --mcp-stdio` 使用与桌面版相同的应用数据目录，可用 `--data-dir` 或 `SHELLX_DATA_DIR` 覆盖。主机密钥必须先在桌面端终端连接中确认。
- stdio 模式没有审批弹窗，需要人工审批的命令会被自动拒绝并记入审计日志。
- 桌面端与 MCP 之间使用 `127.0.0.1` 回环 TCP + 随机令牌；`mcp_bridge.json` 仅当前用户可读，应用退出时删除，不会监听外部网卡。

## SSH 与终端

- 每连接可设置 TERM 类型与字符编码（UTF-8 / GBK / GB18030 / Big5），修改后在下一次连接生效；输出日志记录远端原始编码字节。
- 「登录后启动命令」会在 shell 建立后自动输入并回车，请只配置可信命令。
- keyboard-interactive / 2FA 使用全局认证弹窗，终端、端口转发、SFTP 和跳板机连接都可复用；多个并发认证请求会排队显示，连接取消或超时会自动关闭对应弹窗。
- 「兼容旧算法」默认关闭，开启后会加入 ssh-rsa、SHA-1 KEX/MAC、CBC 与 3DES；仅用于老旧服务器/网络设备，会降低连接安全性。
- SSH Agent 转发只对交互式终端会话请求；端口转发/SFTP 不会请求 Agent 通道。Windows 转发依赖 OpenSSH Authentication Agent 服务，Pageant 仅用于认证、不支持转发。
- 终端输出会按约 8 ms / 64 KiB 合并后发送到前端，减少高频小包造成的 IPC 与重绘开销；每个会话有 1 MiB 未确认窗口，xterm 解析完一批后回执。UI 处理不过来时后端会暂停读取，russh 内部队列填满后由 TCP 反向节流远端进程。
- 「启动时恢复工作区」默认关闭；开启后会在应用启动时使用已保存连接自动重连。
- 「记录终端输出」默认关闭；日志可能包含敏感输出，请自行控制访问权限。
- 同一连接同一时间只运行一条 MCP 命令；需要并行执行时请先在桌面端确认主机密钥并建立多个连接。
- 当前暂不支持多级跳板机、嵌套混合分屏、X11 转发。

## AccessClient（齐治堡垒机）

- 链接导入会从 `accessclient://` 链接中解出网关、账号和一次性口令，创建或更新一条「堡垒机」连接并自动打开对应界面；口令只写入系统凭据存储，不进入 `connections.json`、审计或会话输出。
- 链接中的口令过期后，重新从齐治门户复制链接导入即可；同一目标会复用原连接。AccessClient 连接在最后一个终端/SFTP 会话显式断开时会自动删除，避免留下失效的一次性凭据。
- 桌面端同一连接的终端与 SFTP 会复用同一条已认证 SSH 连接，一次性口令只消耗一次。SSH（putty）令牌可以同时打开 SFTP；齐治的 SFTP（winscp/xftp）令牌只允许 SFTP 子系统，ShellX 会隐藏「打开终端」并提示从门户用 SSH 客户端重新访问。
- 关闭 SFTP 面板不会断开连接：每个连接保留自己的 SFTP 会话，切换回该连接时直接恢复，只有点击面板里的「断开」才结束会话。
- 连接断开后一次性口令即失效：最后一个终端/SFTP 会话断开时，ShellX 会自动删除这条 AccessClient 连接并清除已保存的口令，不会弹出密码认证框；应用正常退出时也会清理这些连接。再次使用需从门户重新导入。
- 在「设置 → AccessClient 自动接管」开启后，ShellX 会为当前 Windows 用户注册 `accessclient://` 协议处理器；齐治门户点击「访问」时直接启动 ShellX 并自动打开终端/SFTP。注册写在 `HKCU\Software\Classes`，不覆盖机器级配置；取消接管后恢复原 AccessClient。`mstsc` 等非 SFTP/终端链接会转发给原 `LoaderShell.exe`。
- 自动接管通过 `shellx.exe --accessclient "<url>"` 启动；已有 ShellX 实例时由单实例机制把链接交给正在运行的窗口。链接和一次性口令只在 Rust 侧解析，前端只收到导入后的连接信息和错误。
- 齐治网关不是标准 SSH ProxyJump，不要在 ShellX 里把网关配置成「跳板机」；导入后的连接本身就是到网关的 SSH 连接。
- MCP 的 SFTP 会话运行在单独的 stdio 进程内，无法共享桌面连接，仍需先在桌面端终端连接中确认主机密钥。

## SFTP

- 上传会覆盖同名远端文件；删除目录会递归删除其中的全部内容（会先弹出确认）。
- 上传/下载可随时取消，取消后可能留下部分本地或远端文件；重命名采用 SFTP RENAME，目标存在时的行为取决于服务器。
- 目录操作支持创建、重命名与递归删除；流式传输会显示进度并可取消。
- SFTP 工具只操作远端路径，不接受本地文件路径；主机密钥同样必须先在桌面端确认，2FA 在 stdio 模式下不可用。
- SFTP 单次读取默认 64 KiB、最大 512 KiB；单次写入最大 1 MiB；删除目录必须显式传 `recursive=true`。
- SFTP 工具遵循 MCP 权限策略：读取需要 `read`，写入/建目录/重命名需要 `write`，删除也按 `write` 处理。默认迁移后 dev 可写；staging/prod 的写操作会因确认阈值被 stdio 自动拒绝，可在权限页调整或在连接上单独收紧 SFTP。

## 端口转发

- 规则在「转发」面板管理；主机密钥必须先在终端连接中确认。
- 每条运行中的规则使用独立 SSH 连接，不共享终端会话。
- MCP 启动的转发运行在 stdio 进程内，与桌面端「转发」面板的运行状态互不共享，但规则本身通过 `forwards.json` 共享。
- MCP 只能启动桌面端已保存的规则，且规则必须绑定回环地址（`127.0.0.1` / `::1` / `localhost`）；启动需要 `write` 级别。MCP 不能创建新规则。
- `-R` 的非回环监听需要服务器端允许 `GatewayPorts`；`-D` 当前为无认证 SOCKS5，建议只监听 `127.0.0.1`。

## OpenSSH config 导入

- 导入为一次性预览：`Include` 不会展开，`Match` 与通配符 Host 会跳过。
- `ProxyJump` 仅在目标同时被导入或已存在时映射；多级跳转按直连导入并提示。

## MCP 交互终端

- 默认关闭，必须在连接设置中勾选「允许 MCP 交互式终端」并确认危险提示；同时要求连接的访问级别为「完全访问」，只读/读写级别始终拒绝。
- 开启后 Agent 获得完整 shell，**绕过命令级策略、环境分级与审批**；每个 stdio 进程最多 8 个终端会话。
- 终端输出按连接编码解码并保留 ANSI 转义，每个会话只保留最近 256 KiB 原始输出；终端输入内容不写审计，只记录打开/关闭。
- MCP 终端与桌面端终端标签互不共享，也不会请求 SSH Agent 转发。
- 协作视图中的 `exec_command` 目前在命令结束后一次性展示输出，交互式 `terminal_*` 会话才实时流式显示。
- AI 与用户写入同一个 PTY，输入可能交错，请勿在 AI 执行关键操作时抢占输入。

## MCP 实时协作

- 需要桌面端先运行，且 `shellx --mcp-stdio` 与桌面端使用同一个数据目录；否则 stdio 继续以独立模式工作，协作视图为空。stdio 在后续 MCP 事件发生时会重试连接。
- 桌面端通过本地回环 IPC 列出 AI 的命令会话与交互终端；命令会话只读，交互终端可写。
- MCP 客户端必须通过 `initialize` 携带 `clientInfo` 才能显示具体客户端名称。
- MCP 高风险操作的图形化审批桥接尚未实现：需要确认的 MCP 调用仍会在 stdio 模式自动拒绝并写入审计。

## MCP 权限迁移

策略保存在应用数据目录的 `mcp_policy.json`。首次启动会按现有 `mcpAccess + environment` 自动迁移，保持原有行为：

| 旧配置 | 迁移后 |
| --- | --- |
| `disabled` | 不可见 / 不可访问 |
| `read_only` | 可见 / 只读 / 高风险起确认 |
| `standard_controlled` + dev | 可见 / 完全访问 / 高风险起确认 |
| `standard_controlled` + staging/prod | 可见 / 完全访问 / 中风险起确认 |

在连接编辑器中修改 `mcpAccess` 或环境时，会同步更新该连接在策略中的规则；在权限页单独调整连接后，只要不改这两个字段，自定义规则会保留。策略文件损坏或版本高于当前支持版本时会进入「全部锁定」状态，避免错误解析放宽权限。

## 界面与平台

- 界面使用 Tailwind CSS v4 + shadcn/ui（Radix）+ lucide-react，Geist 字体随包本地加载，不依赖 CDN。Tailwind v4 需要支持 Safari 16.4+ / Chrome 111+ 的 WebView：Windows WebView2 无影响，macOS 建议 13.3+；需要兼容更老的 macOS 时应改用 Tailwind v3。
- `Ctrl+Shift+P` / `Ctrl+Shift+B` 是应用级快捷键，不占用终端 shell 常用的 `Ctrl+K` / `Ctrl+B`。命令面板和连接面板的快捷键在终端获得焦点时同样生效。
- 窗口无系统边框（`decorations: false`），因此不使用 Windows 原生的 Snap Layouts 悬停面板；仍然可以用 `Win` + 方向键或第三方窗口管理工具。窗口控制按钮走 Tauri Window API，需要在 `capabilities/default.json` 中保留 `core:window:allow-minimize`、`allow-toggle-maximize`、`allow-close`、`allow-is-maximized`、`allow-start-dragging` 与 `allow-start-resize-dragging` 权限。
- 抽屉使用 shadcn `Sheet`，关闭时会保留约 240 ms 播放滑出动画（`KeepMounted`）；旧版自定义弹窗已经统一为相同的遮罩、圆角、配色和进入动画。
- 浏览器 Mock 模式不会建立任何网络连接；桌面版才会连接真实服务器。

## 开发与发布

- 前端：Vitest + jsdom；Rust：`cargo test`；SSH/SFTP 集成测试使用进程内 `russh` 服务端与 loopback 连接，不需要 Docker。
- 系统凭据存储的读写测试标记为 `#[ignore]`，需要手动运行：`cargo test keyring_roundtrip -- --ignored`。
- 发版前同步三处版本号：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`。
- `.github/workflows/release.yml` 在 `v*` tag 或手动触发时构建 Windows 安装包与 macOS 通用 dmg，并创建草稿 Release。
- 当前 workflow 未包含代码签名；正式发布时需在仓库 Secrets 配置 Apple 证书/公证变量与 Windows 代码签名证书。
