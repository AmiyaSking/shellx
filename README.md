# ShellX

![CI](https://github.com/AmiyaSking/shellx/actions/workflows/ci.yml/badge.svg)

> 带本地 MCP 服务与纵深安全护栏的桌面终端客户端。基于 **Tauri 2 + React + TypeScript + xterm.js**，安全策略在 **Rust 核心**中执行。

ShellX 面向两类使用者：

- **人**：在 GUI 中管理连接、分组、打开多标签终端、手动操作服务器。
- **AI Agent**：通过本地 MCP Server 列出已授权服务器、执行命令、读取输出；所有调用都经过连接级授权、环境分级、风险判定、人工审批与审计日志。

设计依据：[Tauri + 安全 MCP 服务器终端应用设计文档](./Tauri%20+%20安全%20MCP%20服务器终端应用设计文档.md)。

---

## 当前状态（v0.1.0）

真实 SSH 交互已经可用，终端基础体验仍在补齐：

| 模块 | 状态 | 说明 |
| --- | --- | --- |
| GUI 布局、连接管理、分组、搜索 | ✅ 已实现 | 连接元数据持久化到应用数据目录 |
| 工作台布局与命令面板 | ✅ 已实现 | 48px 图标栏 + 可收起连接面板 + `Ctrl+Shift+P` 命令面板 + 底部状态栏 |
| 无边框窗口与自定义标题栏 | ✅ 已实现 | 最小化 / 最大化 / 关闭在右上角命令搜索右侧，支持拖动与边缘缩放 |
| 统一设计系统与动效 | ✅ 已实现 | Tailwind/shadcn tokens、胶囊单选与开关控件、Sheet 推拉、弹窗动画、窗口自适应与减少动态效果支持 |
| 多标签终端（xterm.js + 真实 PTY） | ✅ 已实现 | 每个连接一个终端页，支持切换/关闭、窗口自适应 |
| 真实 SSH 通道 | ✅ 已实现 | `russh` + PTY，支持密码、私钥、SSH Agent |
| SSH Agent | ✅ 已实现 | Windows OpenSSH Agent / Pageant，Unix `SSH_AUTH_SOCK` |
| 单级跳板机 | ✅ 已实现 | 通过 `direct-tcpip` 建立 ProxyJump 链路 |
| 凭据持久化 | ✅ 已实现 | Windows Credential Manager / macOS Keychain / Linux keyring |
| 主机密钥校验 | ✅ 已实现 | 首次连接必须确认指纹；密钥变更直接拒绝；可移除旧密钥 |
| 连接超时与取消 | ✅ 已实现 | 最长 120 秒（含 2FA 等待），连接中可取消 |
| 策略引擎（风险分级 + 环境矩阵） | ✅ 已实现 | Rust 侧执行，含命令链/替换/启动器解析与单元测试 |
| 审批弹窗、输出脱敏、审计日志 | ✅ 已实现 | 审批可修改命令；PTY 连接/断开/失败也写入审计；审计工作台合并桌面端与 MCP/Agent 记录 |
| 审计工作台 | ✅ 已实现 | 主内容区页面；时间/来源/MCP 客户端/环境/连接/操作/结果/风险/判定筛选，详情面板与按筛选导出 |
| MCP 实时协作 | ✅ 已实现 | 桌面端查看 AI 通过 MCP 执行的命令与输出；MCP 交互终端会与用户共享同一个 PTY |
| 终端搜索 / 链接 / Unicode / GPU 渲染 | ✅ 已实现 | Search / WebLinks / Unicode11 / WebGL addon |
| 同主机多开、标签快捷键、动态标题 | ✅ 已实现 | “+” 或 `Ctrl+Shift+T` 复制会话 |
| 终端响铃提示 | ✅ 已实现 | 后台标签显示提示点 |
| 标签重命名/拖拽、设置页 | ✅ 已实现 | 双击标签重命名，拖动排序 |
| 右键菜单、多行粘贴确认 | ✅ 已实现 | 复制/粘贴/全选/搜索/清屏 |
| 分屏（多窗格） | ✅ 已实现 | 最多 4 个窗格，可拖动分隔条、双击均分 |
| 会话恢复（工作区） | ✅ 已实现 | 设置中开启后，启动时恢复标签/分屏并自动重连 |
| 终端输出日志 | ✅ 已实现 | 写入 `sessions/日期/会话ID.log`，默认关闭 |
| 终端输出批处理与背压 | ✅ 已实现 | 约 8ms / 64KiB 合并事件；1MiB 未确认窗口，UI 落后时反向节流远端 |
| OpenSSH config 导入 | ✅ 已实现 | `~/.ssh/config` 预览选择导入，支持单级 ProxyJump 映射 |
| 端口转发（-L / -R / -D） | ✅ 已实现 | 规则持久化，手动启动/停止，每规则独立 SSH 连接 |
| SFTP 文件浏览 / 上传 / 下载 | ✅ 已实现 | 目录操作（目录递归删除）、流式传输、进度显示与取消；与终端复用同一 SSH 连接；关闭面板后按连接保留会话，可随时切回 |
| AccessClient 链接导入 | ✅ 已实现 | 粘贴齐治 `accessclient://` 链接，直接打开终端/SFTP；一次性口令只写入系统凭据存储 |
| AccessClient 自动接管 | ✅ 已实现（Windows） | 设置中注册当前用户的 `accessclient://` 处理器，门户点击访问直接唤起 ShellX；RDP 等链接转交原 AccessClient |
| 每连接 TERM / 编码 / 启动命令 | ✅ 已实现 | UTF-8 / GBK / GB18030 / Big5，登录后自动执行 |
| keyboard-interactive / 2FA | ✅ 已实现 | 全局弹窗；终端、端口转发、SFTP、跳板机均支持 |
| 旧算法兼容 | ✅ 已实现 | 每连接可选 ssh-rsa / SHA-1 KEX/MAC / CBC / 3DES |
| SSH Agent 转发 | ✅ 已实现 | 每连接可选，OpenSSH Agent / `SSH_AUTH_SOCK` |
| X11 转发 | 🚧 暂未实现 | Windows 场景价值较低 |
| 本地 MCP stdio 传输 | ✅ 已实现 | `shellx --mcp-stdio`；JSON-RPC 2.0，命令、SFTP、端口转发工具调用走策略/审计 |
| MCP 权限配置 | ✅ 已实现 | 可见范围、访问级别、确认阈值、能力上限与工具开关；旧配置自动迁移 |
| MCP 客户端配置 | ✅ 已实现 | 按当前可执行文件生成 15 种 Agent 客户端的配置并可一键复制 |
| MCP 交互式终端 | ✅ 已实现 | 默认关闭；需在连接设置中显式开启并确认危险提示，绕过命令级策略 |
| MCP 端口转发 | ✅ 已实现 | 仅能启动桌面端预定义、绑定回环地址的规则 |

> 桌面版连接真实服务器；浏览器 `npm run dev` 会使用内置 Mock 后端，界面显示「浏览器 Mock 模式」。

## 功能演示（桌面版）

1. 左侧新建连接，选择密码、私钥或 SSH Agent 认证。
2. 首次连接会弹出主机密钥指纹确认窗口；确认后才写入 ShellX 自己的 `known_hosts`。
3. 连接成功后进入真实交互式 shell；窗口缩放会同步远端 PTY 尺寸。
4. 连接中可点击 **取消**；断线后点击 **重新连接**。
5. 密钥变更时会拒绝连接，并提供「移除该主机密钥并重试」入口。
6. 点击左侧审计图标（或 `Ctrl+Shift+P` 搜索「审计日志」）打开审计工作台，查看连接、命令、审批、SFTP、转发以及 MCP/Agent 记录。

浏览器 Mock 模式主要用于预览 UI 和策略/审批流程，不建立任何网络连接。

窗口采用工作台布局：左侧 48px 图标栏固定，连接面板可通过底部按钮或 `Ctrl+Shift+B` 收起；`Ctrl+Shift+P` 打开命令面板，可搜索连接、切换标签页，或执行新建、导入、SFTP、转发、MCP、审计和设置等操作。MCP 权限与客户端配置收在左侧盾牌图标菜单和底栏 MCP 状态里。

审计工作台打开时会自动收起连接面板，在主内容区展示：顶部切换时间范围、搜索、实时刷新与导出；左侧按来源、MCP 客户端、环境、连接、操作、结果、风险、判定/审批筛选；点击表格行查看完整命令/路径、策略原因、审批、会话与原始 JSON；导出会按当前筛选条件生成 JSONL。

MCP 实时协作从左侧 MCP 菜单（或命令面板搜索「实时协作」）进入：桌面端通过本地回环 IPC 连接正在运行的 `shellx --mcp-stdio`，列出 AI 的命令会话和交互终端。命令会话显示执行结果（当前在命令结束后一次性展示输出）；MCP `terminal_*` 会话会实时显示原始终端输出，用户在协作视图里的输入会写入**同一个 PTY**，AI 与用户共享 shell。MCP 客户端必须通过 `initialize` 携带 `clientInfo` 才能显示具体客户端名称。

窗口使用无边框自定义标题栏：最小化、最大化/还原和关闭按钮位于右上角命令搜索右侧；拖动顶部图标栏、连接面板标题或标签栏空白处可以移动窗口，窗口四边和四角可拖动缩放。抽屉以右侧 Sheet 滑入滑出，弹窗使用统一的遮罩、模糊与进入动画，并支持 `prefers-reduced-motion`。固定选项的单选控件（主题、环境分级、认证方式、MCP 授权、编码、转发类型、权限等级等）统一为胶囊分段控件，支持方向键切换；布尔设置（光标闪烁、粘贴确认、选中即复制、旧算法、Agent 转发、自动转发、MCP 工具开关等）统一为胶囊开关。

### 终端快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+Shift+P` | 打开命令面板（连接 / 标签页 / 操作） |
| `Ctrl+Shift+B` | 收起 / 展开连接面板 |
| `Ctrl+Shift+F` | 搜索终端输出 |
| `Ctrl+Shift+T` | 复制当前会话（同主机新标签） |
| `Ctrl+Shift+D` | 左右分屏 |
| `Ctrl+Shift+E` | 上下分屏 |
| `Ctrl+Shift+W` | 关闭当前窗格（最后一个窗格则关闭标签） |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 下一个 / 上一个标签 |
| `Ctrl+1` … `Ctrl+9` | 跳到指定标签 |
| `Ctrl+Shift+=` / `Ctrl+Shift+-` | 放大 / 缩小字号 |
| `Ctrl+Shift+0` | 重置字号 |
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | 复制 / 粘贴 |

URL 使用系统默认浏览器打开（通过 Tauri opener 插件）。终端内右键可打开复制/粘贴/全选/搜索/清屏菜单；多行粘贴会在设置开启时先弹出确认。双击标签可重命名，拖动标签可排序。设置保存在本机 localStorage。

分屏：同一标签内可用工具栏的 ◫ / ⬒ 按钮或 `Ctrl+Shift+D` / `Ctrl+Shift+E` 创建左右/上下窗格，点击窗格切换焦点，`Ctrl+Shift+W` 关闭当前窗格。每个窗格拥有独立 SSH 会话；最多 4 个窗格、同方向平铺。拖动分隔条可调整比例，双击分隔条恢复均分。暂不支持左右+上下嵌套的混合布局。

## 架构

```
Tauri Frontend (React + TS + Tailwind CSS v4 + shadcn/ui + xterm.js)
  ├─ components/shell   图标栏 / 连接面板 / 命令面板 / 状态栏
  ├─ components/ui      shadcn/ui（Radix）组件
  ├─ 连接管理器 / 终端工作台 / 审批弹窗 / 审计工作台
  └─ src/lib/api.ts  ── Tauri invoke ──┐
                                       v
Tauri Backend / Local Core (Rust)
  ├─ commands.rs       Tauri Commands
  ├─ state.rs          应用状态与命令编排
  ├─ policy.rs         风险规则 / 手动终端环境矩阵 / Agent 命令判定
  ├─ mcp_access.rs     可配置 MCP 权限模型（继承 / 可见性 / 确认 / 工具）
  ├─ redaction.rs      输出敏感信息脱敏
  ├─ audit.rs          JSONL 审计 / 查询 / 筛选 / 环形缓冲
  ├─ connections.rs    连接配置持久化（不含凭据）
  ├─ vault.rs          凭据保险库（系统凭据存储 + 内存缓存）
  ├─ ssh.rs            russh 连接 / 主机密钥 / Agent / 跳板机 / PTY 通道
  ├─ ssh_config.rs     OpenSSH config 只读解析（导入预览）
  ├─ accessclient.rs   齐治 AccessClient 链接解析与导入
  ├─ accessclient_handler.rs  protocol 注册、自动导入与原 AccessClient 转交
  ├─ forwards.rs       本地/远程/SOCKS5 端口转发与规则持久化
  ├─ sftp.rs           SFTP 文件浏览、目录操作、流式传输与进度
  ├─ pty.rs            PTY 会话表 / 事件桥 / 输出批处理与背压 / 超时与取消
  ├─ mcp_bridge.rs     桌面 ↔ MCP stdio 本地桥接（监控与共享终端）
  ├─ shell.rs          命令链解析（策略引擎输入）
  ├─ encoding.rs       PTY 字节 base64 传输
  ├─ sessions.rs       命令型会话注册表与输出缓冲
  ├─ mcp.rs            MCP 工具目录 / JSON Schema / 分发器
  └─ mcp_stdio.rs      stdio JSON-RPC 2.0 传输（无界面模式）
                                       │
                                       v
                          SSH（russh + PTY + ProxyJump）
```

### 目录结构

```
shellx/
├─ src/                      React 前端
│  ├─ components/shell/      图标栏 / 连接面板 / 命令面板 / 状态栏 / 窗口控件
│  ├─ components/ui/         shadcn/ui（Radix）组件
│  ├─ components/            TerminalPane / HostKeyDialog / 审批 / 审计工作台 / MCP 实时协作 / 连接弹窗
│  ├─ lib/api.ts             Tauri 调用封装 + 浏览器 Mock 后端
│  ├─ lib/types.ts           与 Rust serde 模型对应的类型
│  ├─ index.css              Tailwind v4 + shadcn 主题 tokens
│  └─ styles.css             终端与旧面板样式（逐步迁移中）
├─ src-tauri/                Rust 核心（Tauri 2）
│  ├─ src/models.rs          领域模型（camelCase 序列化）
│  ├─ src/ssh.rs             SSH/PTY 传输与主机密钥策略
│  ├─ src/pty.rs             会话管理、事件桥、输出批处理与背压、超时/取消
│  ├─ src/shell.rs           命令链解析
│  ├─ src/policy.rs          安全策略引擎（含单元测试）
│  ├─ src/redaction.rs       输出脱敏（含单元测试）
│  ├─ src/audit.rs           审计日志
│  ├─ src/state.rs           核心服务编排
│  ├─ src/mcp.rs             MCP 工具目录与分发器
│  ├─ src/mcp_stdio.rs       stdio JSON-RPC 传输（无界面模式）
│  ├─ capabilities/          Tauri 权限能力
│  └─ tauri.conf.json
├─ assets/app-icon.png       图标源文件
├─ public/app-icon.png       favicon
└─ 设计文档
```

## 安全模型

安全控制**不依赖 Prompt 自律**，全部在 Rust 侧统一执行：

- **默认最小权限**：新连接默认 `mcpAccess = disabled`。左侧 MCP 图标菜单或底栏 MCP 状态可以按全局/分组/连接自由调整。
- **MCP 权限策略**：全局默认 → 分组 → 连接 → 能力上限。每个节点可配置可见性、访问级别（只读 / 读写 / 完全访问）、确认阈值（关闭 / 中风险起 / 高风险起）；SFTP 与端口转发还可以单独收紧。工具可以逐个禁用，禁用后不会出现在 `tools/list`，调用也会被拒绝。
- **手动终端**：仍按环境风险矩阵执行，不受 MCP 权限页影响。
- **环境风险矩阵（手动终端与旧配置迁移默认值）**：

  | 环境 | 低风险 | 中风险 | 高风险 | 极高危 |
  | --- | --- | --- | --- | --- |
  | dev | 放行 | 放行 | 审批 | 拦截 |
  | staging | 放行 | 审批 | 审批 | 拦截 |
  | prod | 放行 | 审批 | 审批 | 拦截 |

- **硬拦截**：`rm -rf /`、磁盘格式化/裸写、fork 炸弹等即使人工批准也不会执行。
- **审批流**：挂起命令、展示目标/环境/完整命令/风险原因，支持修改后执行；修改后的命令会重新过策略。stdio 模式没有审批窗口，需要确认的 MCP 调用会直接拒绝并写审计。
- **输出脱敏**：返回给 Agent 或写入审计前，对密码、Token、API Key、私钥块、Bearer 凭据做掩码。
- **审计**：记录来源（用户/Agent）、服务器、命令、风险、判定、审批结果、耗时与退出码。

## 开发

### 前置要求

- Node.js ≥ 20.19（推荐 22+）
- Rust stable ≥ 1.77.2（仅运行 Tauri 桌面端时需要）
- 平台依赖：Windows 需 WebView2 与 MSVC Build Tools；macOS 需 Xcode CLT；Linux 需 WebKitGTK 等（见 Tauri 文档）

### 常用命令

```bash
npm install          # 安装前端依赖
npm run dev          # 浏览器预览（自动使用 Mock 后端）
npm test             # 前端单元测试（Vitest + jsdom）
npm run build        # TypeScript 类型检查 + 生产构建
npm run tauri dev    # 启动 Tauri 桌面端（需要 Rust 工具链）
npm run tauri build  # 打包安装包
```

Rust 侧测试（需要 Rust 工具链）：

```bash
cd src-tauri
cargo test
```

### 测试与 CI

- **前端**：Vitest + jsdom，覆盖设置持久化/默认值迁移、工作区序列化，以及 15 种 MCP 客户端配置模板；`npm test`
- **Rust**：策略引擎、命令解析、脱敏、SSH config、编码、旧算法、SFTP 传输取消、MCP 权限继承/迁移/锁定等单元测试；`cargo test`
- **SSH / SFTP 集成测试**：进程内 `russh` 服务端 + 真实 loopback SSH 连接，覆盖主机密钥首次确认、密码认证、keyboard-interactive/2FA、PTY 回显、`direct-tcpip` 转发、`exec` 输出/退出码/超时/运行中信号，以及 SFTP 目录列举、创建/重命名/递归删除与 256KiB 文件读写往返；无需 Docker 或外部 sshd
- **MCP stdio 集成测试**：直接驱动 JSON-RPC 循环，覆盖 `initialize`、`tools/list`、授权过滤、策略拦截、审批自动拒绝与审计、真实 SSH `exec_command`、`wait=false` 后台执行、`read_output` 分页与状态轮询、`send_signal`、`close_session`、SFTP 读写/建目录/重命名/递归删除、只读与 staging 写拦截、端口转发启动/停止与非回环拦截、PTY 显式开启/回显/关闭、自定义策略授权/能力上限/工具开关/策略热刷新、`resources/*` 资源读取
- **CI**：`.github/workflows/ci.yml` 在 Windows 上执行前端测试/构建 + `cargo test` / `cargo check`
- **发布**：`.github/workflows/release.yml` 在 `v*` tag 或手动触发时构建 Windows 安装包与 macOS 通用 dmg，并创建草稿 Release（见下节）
- 系统凭据存储的读写测试标记为 `#[ignore]`，需要手动运行：
  `cargo test keyring_roundtrip -- --ignored`
- 尚未包含前端 E2E；后续可补齐

### 发布（GitHub Releases）

1. 同步三处版本号：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`（当前 `0.1.0`）。
2. 提交并推送 `main`。
3. 二选一触发 `.github/workflows/release.yml`：
   - 推送与版本一致的 tag：`git tag v0.1.0 && git push origin v0.1.0`；
   - 或在 Actions → Release → Run workflow（tag 按应用版本生成）。
4. 工作流并行构建：
   - Windows：`.msi`（WiX）+ NSIS `.exe`
   - macOS：通用 `.dmg`（Intel + Apple Silicon）
5. 构建完成后 Releases 页面会出现 **Draft**，检查附件与说明后点 Publish。

未签名的构建：Windows 可能触发 SmartScreen；macOS 首次打开需「右键 → 打开」。需要正式签名时，在仓库 Secrets 配置 Apple 证书与公证变量（`APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`）以及 Windows 代码签名证书，并在 workflow 中补充对应步骤；当前 workflow 未包含签名。Linux 打包未纳入发布流程。

### 数据位置

Tauri 应用数据目录（标识符 `com.shellx.app`）下：

- `connections.json`：连接元数据（不含密码/私钥内容）
- `mcp_policy.json`：MCP 权限策略（可见范围、访问级别、确认阈值、能力上限、工具开关）
- `known_hosts`：ShellX 自己的主机密钥信任库（不修改 OpenSSH 的 `~/.ssh/known_hosts`）
- `audit/audit-YYYY-MM-DD.jsonl`：结构化审计日志（桌面端与 MCP 共享；审计工作台从磁盘合并读取，旧记录会自动推导操作类型与结果）
- `sessions/YYYY-MM-DD/<session-id>.log`：开启「记录终端输出」后的原始 PTY 输出
- `forwards.json`：端口转发规则
- `mcp_bridge.json`：桌面端本地 IPC 发现文件（回环端口 + 随机令牌，仅当前用户可读，退出时删除）

密码与私钥口令存放在操作系统凭据存储中，不落盘到 JSON。Windows 通常位于
`%APPDATA%\com.shellx.app`。

## MCP 工具（stdio 已接入）

| 工具 | 风险 | 状态 |
| --- | --- | --- |
| `list_servers` | 低 | 已实现：仅返回已授权连接的安全元信息 |
| `exec_command` | 中 | 已实现：真实 SSH `exec`，受策略/审批/审计约束，支持超时、输出截断与 `wait=false` 后台执行 |
| `read_output` | 低 | 已实现：按行分页读取会话输出，附带 `running` / `exitCode` 状态 |
| `send_signal` | 中 | 已实现：向运行中的命令发送 `INT` / `TERM` / `KILL` 等信号 |
| `close_session` | 中 | 已实现：关闭指定命令会话（运行中的命令会先收到 `KILL`） |
| `sftp_open` / `sftp_close` | 低 | 已实现：打开/关闭 MCP 进程内的 SFTP 会话 |
| `sftp_list` / `sftp_stat` | 低 | 已实现：远端目录列举与路径元信息 |
| `sftp_read_file` | 低 | 已实现：读取远端文件，默认最多 64 KiB，UTF-8 或 base64 |
| `sftp_write_file` | 中 | 已实现：创建/覆盖远端文件（最大 1 MiB） |
| `sftp_mkdir` / `sftp_rename` | 中 | 已实现：创建目录 / 重命名远端路径 |
| `sftp_remove` | 中 | 已实现：删除远端文件；删除目录需显式 `recursive=true` |
| `list_forward_rules` | 低 | 已实现：列出已保存的转发规则与运行状态 |
| `start_forward` / `stop_forward` | 中 | 已实现：启动/停止桌面端预定义规则，仅允许回环监听 |
| `terminal_open` | 高 | 已实现：打开交互式 PTY；需连接显式开启「MCP 交互式终端」（默认关闭） |
| `terminal_write` | 高 | 已实现：向终端发送输入，文本按连接编码转换或传 base64 原始字节 |
| `terminal_read` | 中 | 已实现：读取最近输出（默认 64 KiB，最大 256 KiB） |
| `terminal_resize` / `terminal_signal` / `terminal_close` | 低 / 中 | 已实现：调整窗口大小、向前台进程发信号、关闭会话 |

以 stdio 方式启动（MCP 客户端会自行拉起该进程）：

```bash
shellx --mcp-stdio
# 可选：指定与桌面版一致的数据目录
shellx --mcp-stdio --data-dir "$APPDATA/com.shellx.app"
```

客户端配置示例：

```json
{
  "mcpServers": {
    "shellx": {
      "command": "C:/path/to/shellx.exe",
      "args": ["--mcp-stdio"]
    }
  }
}
```

- 传输为换行分隔的 JSON-RPC 2.0，stdout 只输出协议消息；日志写入 stderr。
- 支持 `initialize`、`tools/list`、`tools/call`、`resources/list`、`resources/templates/list`、`resources/read`、`ping` 与 `notifications/initialized`。
- `exec_command` 每次使用独立 SSH 连接，默认超时 30 秒（最大 600 秒），返回退出码、输出与是否截断；输出超过 256 KiB 会截断。
- `exec_command` 传 `wait: false` 时立即返回 `sessionId`，命令在后台继续执行；随后可用 `read_output` 轮询 `running` / `exitCode`，用 `send_signal` 发送信号，用 `close_session` 终止。默认 `wait: true` 会等命令结束再返回完整结果。
- 同一连接同一时间只运行一条命令；需要并行执行时请先在桌面端确认主机密钥并建立多个连接。
- 主机密钥必须先在桌面端终端连接中确认；stdio 进程与桌面版共用 `known_hosts`、`connections.json` 与审计目录。MCP 调用产生的审计记录会写入共享 JSONL，审计工作台点「刷新」即可看到（可按来源、MCP 客户端、操作筛选）。
- stdio 模式没有人工审批窗口：需要审批的命令会被**自动拒绝**并写入审计日志，请先在桌面端批准执行或改用低风险命令。
- SFTP 工具遵循 MCP 权限策略：读取需要 `read`，写入/建目录/重命名需要 `write`，删除也按 `write` 处理。默认迁移后 dev 可写，staging/prod 的写操作会因确认阈值被 stdio 自动拒绝；可在权限页调整，或在连接上单独收紧 SFTP。
- SFTP 单次读取默认 64 KiB、最大 512 KiB；单次写入最大 1 MiB；删除目录必须显式传 `recursive=true`。
- SFTP 工具只操作远端路径，不接受本地文件路径；主机密钥同样必须先在桌面端确认，2FA 在 stdio 模式下不可用。
- 端口转发：MCP 只能启动桌面端已保存的规则，且规则必须绑定回环地址（`127.0.0.1` / `::1` / `localhost`）；启动需要 `write` 级别。默认迁移后 dev 允许，staging/prod 会因确认阈值自动拒绝。MCP 不能创建新规则。
- 交互式终端：默认关闭，必须在连接设置中勾选「允许 MCP 交互式终端」并确认危险提示；同时要求连接的访问级别为「完全访问」，只读/读写级别始终拒绝。开启后 Agent 获得完整 shell，**绕过命令级策略、环境分级与审批**；每个 stdio 进程最多 8 个终端会话。
- 终端输出按连接编码解码并保留 ANSI 转义，每个会话只保留最近 256 KiB 原始输出；终端输入内容不写审计，只记录打开/关闭。MCP 终端与桌面端终端标签互不共享，也不会请求 SSH Agent 转发。

### MCP 客户端配置

左侧 MCP 图标菜单中的「客户端配置」会根据当前运行的可执行文件路径生成对应客户端的配置，并支持一键复制：

Claude Code、Cursor、CodeBuddy Code CLI、ZCode、TRAE、VS Code、Windsurf、Codex、DeepSeek Harness、OpenCode、Pi、Cherry Studio、Qoder、WorkBuddy、Antigravity。

不同客户端使用各自的格式（`mcpServers` JSON、VS Code `servers`、Codex TOML、OpenCode `mcp`、DeepSeek Harness YAML、Cherry Studio 手动条目等），但启动命令都是 `ShellX.exe --mcp-stdio`。配置只包含启动参数，不包含权限或连接范围；权限在「MCP 权限设置」中统一管理。

### MCP 权限设置

左侧 MCP 图标菜单中的「MCP 权限设置」或底栏 MCP 状态打开配置抽屉，所有 MCP/Agent 调用共用一份策略：

- **全局默认 → 分组 → 连接** 逐级继承；每个节点可以覆盖访问级别和确认阈值。
- **可见范围**：全部连接，或只暴露资源树中勾选的分组/连接。
- **访问级别**：
  - `只读`：低风险命令、SFTP 读取、列表/状态查询。
  - `读写`：中风险命令、SFTP 写入/建目录/重命名/删除、启动端口转发。
  - `完全访问`：高风险命令；交互式终端还需要连接级显式开关。
  - 极高危命令、非回环转发、未确认主机密钥始终拒绝，不受策略放宽。
- **确认阈值**：关闭 / 中风险起 / 高风险起，独立于访问级别；stdio 模式下需要确认的调用会自动拒绝并写审计。
- **能力上限**：连接可以单独把 SFTP 或端口转发收紧到更低级别。
- **工具开关**：关闭的工具不会出现在 `tools/list`，调用也会被拒绝。
- 该页面只影响 MCP/Agent，手动终端仍按环境风险矩阵执行。

策略保存在应用数据目录的 `mcp_policy.json`。首次启动会按现有 `mcpAccess + environment` 自动迁移，保持原有行为：

| 旧配置 | 迁移后 |
| --- | --- |
| `disabled` | 不可见 / 不可访问 |
| `read_only` | 可见 / 只读 / 高风险起确认 |
| `standard_controlled` + dev | 可见 / 完全访问 / 高风险起确认 |
| `standard_controlled` + staging/prod | 可见 / 完全访问 / 中风险起确认 |

在连接编辑器中修改 `mcpAccess` 或环境时，会同步更新该连接在策略中的规则；在权限页单独调整连接后，只要不改这两个字段，自定义规则会保留。策略文件损坏或版本高于当前支持版本时会进入“全部锁定”状态，避免错误解析放宽权限。

### MCP 资源（只读）

| 资源 | 内容 |
| --- | --- |
| `shellx://sessions` | 当前命令会话元信息（JSON，含 `running` / `exitCode`） |
| `shellx://sessions/{sessionId}/output` | 指定会话的缓冲输出（`text/plain`） |
| `shellx://audit` | 最近 100 条共享审计记录（JSON，包含桌面端与其他 MCP 进程） |

资源通过 `resources/list` / `resources/templates/list` / `resources/read` 暴露；会话输出在写入缓冲前已完成脱敏，资源本身不包含凭据。

## 实施路线

1. **第一阶段（连接可靠性）**：✅ 真实 SSH/PTY、SSH Agent、单级跳板机、系统钥匙串、主机密钥确认、连接超时/取消、PTY 会话审计。
2. **第二阶段（终端体验）**：✅ 搜索、可点击链接、Unicode 宽度、GPU 渲染、快捷键、同主机多开、动态标题、响铃提示、设置页、右键菜单、多行粘贴确认、标签重命名/拖拽、多窗格分屏、可拖动分隔条、工作区恢复、终端输出日志；🚧 嵌套分屏。
3. **第三阶段（专业能力）**：✅ OpenSSH config 导入、AccessClient 链接导入、端口转发（-L / -R / -D）、SFTP 文件浏览/上传/下载、每连接 TERM/编码/启动命令、keyboard-interactive/2FA、旧算法兼容、SSH Agent 转发；🚧 X11 转发。
4. **第四阶段（工程化）**：✅ Windows CI（前端测试/构建 + Rust 测试）；✅ 进程内 SSH / SFTP 集成测试；✅ PTY 输出批处理与背压；✅ MCP stdio 传输与工具调用；🚧 前端 E2E、规则配置界面。

## 说明

- 凭据保存在系统凭据存储；Linux 当前使用内核 keyring，重启后可能需要重新输入，后续可切换到 Secret Service。`shellx --mcp-stdio` 以独立进程读取同一个凭据存储，Linux 内核 keyring 在跨进程/重启场景下可能读不到口令。
- `shellx --mcp-stdio` 使用与桌面版相同的应用数据目录（可用 `--data-dir` 或 `SHELLX_DATA_DIR` 覆盖）；主机密钥必须先在桌面端终端连接中确认。stdio 模式没有审批弹窗，需要人工审批的命令会被自动拒绝并记入审计。
- 连接设置中的「允许 MCP 交互式终端」默认关闭，且只有 MCP 授权为「受控」时才能勾选；开启时会弹出危险确认，只读连接始终不能使用交互式终端。
- 浏览器 Mock 模式不会建立任何网络连接；桌面版才会连接真实服务器。
- 当前暂不支持多级跳板机、嵌套混合分屏、X11 转发。
- SSH Agent 转发只对交互式终端会话请求；端口转发/SFTP 不会请求 Agent 通道。Windows 转发依赖 OpenSSH Authentication Agent 服务，Pageant 仅用于认证、不支持转发。
- 每连接可设置 TERM 类型与字符编码（UTF-8 / GBK / GB18030 / Big5），修改后在下一次连接生效；输出日志记录远端原始编码字节。
- 「登录后启动命令」会在 shell 建立后自动输入并回车，请只配置可信命令。
- keyboard-interactive/2FA 使用全局认证弹窗，终端、端口转发、SFTP 和跳板机连接都可复用；多个并发认证请求会排队显示，连接取消或超时会自动关闭对应弹窗。
- 「兼容旧算法」默认关闭，开启后会加入 ssh-rsa、SHA-1 KEX/MAC、CBC 与 3DES；仅用于老旧服务器/网络设备，会降低连接安全性。
- 桌面端同一连接的终端与 SFTP 会复用同一条已认证 SSH 连接，AccessClient 的一次性口令只消耗一次。SSH（putty）令牌可以同时打开 SFTP；齐治的 SFTP（winscp/xftp）令牌只允许 SFTP 子系统，ShellX 会隐藏「打开终端」并提示从门户用 SSH 客户端重新访问。关闭 SFTP 面板不会断开连接：每个连接保留自己的 SFTP 会话，切换回该连接时直接恢复，只有点击面板里的「断开」才结束会话。连接断开后一次性口令即失效：最后一个终端/SFTP 会话断开时，ShellX 会自动删除这条 AccessClient 连接并清除已保存的口令，不会弹出密码认证框；应用正常退出时也会清理这些连接。再次使用需从门户重新导入。MCP 的 SFTP 会话运行在单独的 stdio 进程内，无法共享桌面连接，仍需先在桌面端终端连接中确认主机密钥。上传会覆盖同名远端文件；删除目录会递归删除其中的全部内容（会先弹出确认）；上传/下载可随时取消，取消后可能留下部分本地或远端文件；重命名采用 SFTP RENAME，目标存在时的行为取决于服务器。
- AccessClient 链接导入会从齐治 `accessclient://` 链接中解出网关、账号和一次性口令，创建或更新一条「堡垒机」连接并自动打开对应界面；口令只写入系统凭据存储，不进入 `connections.json`、审计或会话输出。链接中的口令过期后，重新从齐治门户复制链接导入即可；同一目标会复用原连接。AccessClient 连接在最后一个终端/SFTP 会话显式断开时会自动删除，避免留下失效的一次性凭据。
- 在「设置 → AccessClient 自动接管」开启后，ShellX 会为当前 Windows 用户注册 `accessclient://` 协议处理器；齐治门户点击「访问」时直接启动 ShellX 并自动打开终端/SFTP，无需再从网页请求里复制链接。注册写在 `HKCU\Software\Classes`，不覆盖机器级配置；取消接管后恢复原 AccessClient。`mstsc` 等非 SFTP/终端链接会转发给原 `LoaderShell.exe`。
- 自动接管通过 `shellx.exe --accessclient "<url>"` 启动；已有 ShellX 实例时由单实例机制把链接交给正在运行的窗口。链接和一次性口令只在 Rust 侧解析，前端只收到导入后的连接信息和错误。
- 齐治网关不是标准 SSH ProxyJump，不要在 ShellX 里把网关配置成「跳板机」；导入后的连接本身就是到网关的 SSH 连接。
- 端口转发规则在「转发」面板管理；主机密钥必须先在终端连接中确认。每条运行中的规则使用独立 SSH 连接，不共享终端会话。MCP 启动的转发运行在 stdio 进程内，与桌面端「转发」面板的运行状态互不共享，但规则本身通过 `forwards.json` 共享。
- `-R` 的非回环监听需要服务器端允许 `GatewayPorts`；`-D` 当前为无认证 SOCKS5，建议只监听 `127.0.0.1`。
- SSH config 导入为一次性预览：`Include` 不会展开，`Match` 与通配符 Host 会跳过；`ProxyJump` 仅在目标同时被导入或已存在时映射，多级跳转按直连导入并提示。
- 「启动时恢复工作区」默认关闭；开启后会在应用启动时使用已保存连接自动重连。
- 「记录终端输出」默认关闭；日志可能包含敏感输出，请自行控制访问权限。
- PTY 输出会按约 8ms / 64KiB 合并后发送到前端，减少高频小包造成的 IPC 与重绘开销；每个会话有 1MiB 未确认窗口，xterm 解析完一批后回执。UI 处理不过来时后端会暂停读取，russh 内部队列填满后由 TCP 反向节流远端进程。
- 界面使用 Tailwind CSS v4 + shadcn/ui（Radix）+ lucide-react，Geist 字体随包本地加载，不依赖 CDN。Tailwind v4 需要支持 Safari 16.4+ / Chrome 111+ 的 WebView：Windows WebView2 无影响，macOS 建议 13.3+；需要兼容更老的 macOS 时应改用 Tailwind v3。
- `Ctrl+Shift+P` / `Ctrl+Shift+B` 是应用级快捷键，不占用终端 shell 常用的 `Ctrl+K` / `Ctrl+B`。命令面板和连接面板的快捷键在终端获得焦点时同样生效。
- 窗口无系统边框（`decorations: false`），因此不使用 Windows 原生的 Snap Layouts 悬停面板；仍然可以用 `Win` + 方向键或第三方窗口管理工具。窗口控制按钮走 Tauri Window API，需要在 `capabilities/default.json` 中保留 `core:window:allow-minimize`、`allow-toggle-maximize`、`allow-close`、`allow-is-maximized`、`allow-start-dragging` 与 `allow-start-resize-dragging` 权限。
- 抽屉使用 shadcn `Sheet`，关闭时会保留约 240ms 播放滑出动画（`KeepMounted`）；旧版自定义弹窗已经统一为相同的遮罩、圆角、配色和进入动画，后续会把剩余弹窗逐步迁到 `Dialog`。
- MCP 实时协作需要桌面端先运行，且 `shellx --mcp-stdio` 与桌面端使用同一个数据目录；否则 stdio 继续以独立模式工作，协作视图为空。stdio 在后续 MCP 事件发生时会重试连接。
- 协作视图中的 `exec_command` 目前在命令结束后一次性展示输出，交互式 `terminal_*` 会话才实时流式显示；共享终端只对显式开启「MCP 交互式终端」的连接生效。AI 与用户写入同一个 PTY，输入可能交错，请勿在 AI 执行关键操作时抢占输入。
- 桌面端与 MCP 之间使用 `127.0.0.1` 回环 TCP + 随机令牌，发现文件仅当前用户可读；不会监听外部网卡。
- MCP 高风险操作的图形化审批桥接尚未实现：需要确认的 MCP 调用仍会在 stdio 模式自动拒绝并写入审计。
