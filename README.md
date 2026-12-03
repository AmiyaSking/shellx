<div align="center">

<img src="assets/app-icon.png" width="96" alt="ShellX" />

<h1>ShellX</h1>

<p><strong>一个终端，两种操作者。</strong><br />
面向人与 AI 协作的桌面 SSH 终端 · 内置本地 MCP Server · 安全策略在 Rust 内核执行</p>

<p>
  <a href="https://github.com/AmiyaSking/shellx/actions/workflows/ci.yml"><img src="https://github.com/AmiyaSking/shellx/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/version-0.1.0-7c8cff?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-7c8cff?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-stable-B7410E?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/MCP-stdio-7c8cff?style=flat-square" alt="MCP stdio" />
  <img src="https://img.shields.io/badge/license-Apache--2.0-7c8cff?style=flat-square" alt="License" />
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#界面">界面</a> ·
  <a href="#功能">功能</a> ·
  <a href="#mcp-集成">MCP</a> ·
  <a href="#安全模型">安全</a> ·
  <a href="#开发与测试">开发</a>
</p>

<img src="docs/screenshots/hero.png" alt="ShellX 工作台" width="100%" />

</div>

---

## 为什么是 ShellX

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🖥 为人类设计的终端</h3>
      <p>多标签、最多 4 窗格分屏、命令面板、终端搜索、GPU 渲染、工作区恢复、SFTP 与端口转发。连接一次，日常运维都在一个窗口里完成。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🤖 为 Agent 准备的 MCP Server</h3>
      <p><code>shellx --mcp-stdio</code> 暴露 23 个工具：列出授权服务器、执行命令、读写 SFTP、管理转发，甚至与用户共享同一个交互终端。</p>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>🛡 安全护栏在 Rust 内核</h3>
      <p>连接级授权、环境风险矩阵、命令解析、人工审批、硬拦截、输出脱敏与共享审计日志。控制不依赖 Prompt 自律，Agent 无法绕过。</p>
    </td>
    <td valign="top">
      <h3>👥 人和 AI 共享同一个终端</h3>
      <p>桌面端实时显示 AI 正在执行的命令与终端输出；在 MCP 交互终端中，你的输入会写入同一个 PTY，与 AI 一起排障。</p>
    </td>
  </tr>
</table>

> 不使用 Electron。界面是 React + xterm.js，SSH、策略、凭据与 MCP 全部运行在 Rust 侧。

## 界面

> 截图来自浏览器 Mock 模式，数据均为演示数据；真实连接由 Rust 侧的 `russh` 建立。

| 审计与活动 | MCP 实时协作 |
| :---: | :---: |
| <img src="docs/screenshots/audit.png" alt="审计与活动" width="100%" /> | <img src="docs/screenshots/mcp-collaboration.png" alt="MCP 实时协作" width="100%" /> |
| 按来源、MCP 客户端、环境、操作、结果与风险筛选；查看完整命令、策略原因、审批与会话，并按当前筛选导出 JSONL。 | 查看 AI 的 `exec_command` 与交互终端；共享终端里用户与 AI 写入同一个 shell。 |

| MCP 权限与工具开关 | SFTP 文件管理 |
| :---: | :---: |
| <img src="docs/screenshots/mcp-policy.png" alt="MCP 权限设置" width="100%" /> | <img src="docs/screenshots/sftp.png" alt="SFTP 文件管理" width="100%" /> |
| 全局 → 分组 → 连接逐级继承，可见性、访问级别、确认阈值、能力上限与工具开关集中管理。 | 浏览、上传、下载、改名与递归删除；与终端复用同一条已认证 SSH 连接。 |

| 命令面板 | 主题与偏好 |
| :---: | :---: |
| <img src="docs/screenshots/command-palette.png" alt="命令面板" width="100%" /> | <img src="docs/screenshots/settings.png" alt="设置" width="100%" /> |
| `Ctrl+Shift+P` 搜索连接、切换标签页或执行操作，连接面板也可以完全收起。 | 四套主题、字号、回滚缓冲、光标闪烁、粘贴确认与脱敏规则，修改即时生效。 |

## 快速开始

### 下载安装

从 [Releases](https://github.com/AmiyaSking/shellx/releases) 下载最新构建：

| 平台 | 安装包 |
| --- | --- |
| Windows 10 / 11 | `.msi`（WiX）或 `-setup.exe`（NSIS） |
| macOS 13.3+ | 通用 `.dmg`（Intel + Apple Silicon） |

> 当前构建未签名。Windows 可能触发 SmartScreen；macOS 首次打开需「右键 → 打开」，或自行完成签名与公证。

### 连接第一台服务器

1. 点击左上角 **+** 新建连接，填写主机与认证方式（密码 / 私钥 / SSH Agent）。
2. 首次连接会弹出主机密钥指纹确认；确认后写入 ShellX 自己的 `known_hosts`，密钥变更会直接拒绝连接。
3. 连接成功后进入真实交互式 shell，窗口缩放会同步远端 PTY 尺寸。
4. 需要跳板机时在连接中配置单级 ProxyJump；需要文件或转发时使用左侧 SFTP / 端口转发面板。

MCP 默认关闭：在连接编辑器或左侧 MCP 菜单中为连接授权后，Agent 才能看到它。

### 从源码构建

前置要求：Node.js ≥ 20.19（推荐 22+）、Rust stable ≥ 1.77.2，以及对应平台的 Tauri 依赖（Windows 需 WebView2 与 MSVC Build Tools；macOS 需 Xcode CLT；Linux 需 WebKitGTK 等）。

```bash
git clone https://github.com/AmiyaSking/shellx.git
cd shellx
npm install
npm run tauri dev      # 桌面端（真实 SSH）
npm run tauri build    # 生成安装包
```

只想预览界面：

```bash
npm run dev            # 浏览器 Mock 模式，不建立任何网络连接
```

## MCP 集成

ShellX 自带一个本地 MCP Server，无需额外安装。桌面端负责连接、凭据与人工审批；`--mcp-stdio` 进程通过共享数据目录读取连接与策略，并通过 `127.0.0.1` 回环 IPC 把 AI 活动同步到桌面端。

### 配置客户端

```bash
shellx --mcp-stdio
# 可选：指定与桌面端一致的数据目录
shellx --mcp-stdio --data-dir "$APPDATA/com.shellx.app"
```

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

左侧 MCP 菜单 →「客户端配置」会根据当前可执行文件生成对应客户端的配置并支持一键复制：

Claude Code、Cursor、CodeBuddy Code CLI、ZCode、TRAE、VS Code、Windsurf、Codex、DeepSeek Harness、OpenCode、Pi、Cherry Studio、Qoder、WorkBuddy、Antigravity。

<img src="docs/screenshots/mcp-client-config.png" alt="MCP 客户端配置" width="720" />

传输为换行分隔的 JSON-RPC 2.0，支持 `initialize`、`tools/list`、`tools/call`、`resources/*`、`ping` 与 `notifications/initialized`；stdout 只输出协议消息。

### 工具一览

| 类别 | 工具 | 说明 |
| --- | --- | --- |
| 命令 | `exec_command` · `read_output` · `send_signal` · `close_session` | 真实 SSH `exec`；支持超时、输出截断与 `wait=false` 后台执行，再用 `read_output` 轮询 |
| SFTP | `sftp_open` · `sftp_close` · `sftp_list` · `sftp_stat` · `sftp_read_file` · `sftp_write_file` · `sftp_mkdir` · `sftp_rename` · `sftp_remove` | 读取默认 64 KiB（最大 512 KiB）；写入最大 1 MiB；删除目录需显式 `recursive=true` |
| 端口转发 | `list_forward_rules` · `start_forward` · `stop_forward` | 只能启动桌面端预定义、绑定回环地址的规则；MCP 不能创建新规则 |
| 交互终端 | `terminal_open` · `terminal_write` · `terminal_read` · `terminal_resize` · `terminal_signal` · `terminal_close` | 默认关闭；需连接显式开启并确认危险提示，会绕过命令级策略；每个 stdio 进程最多 8 个会话 |
| 只读资源 | `shellx://sessions` · `shellx://sessions/{id}/output` · `shellx://audit` | 会话元信息、脱敏后的输出与最近 100 条共享审计 |

### 权限模型

每个 MCP/Agent 调用共用一份策略：**全局默认 → 分组 → 连接 → 能力上限**。

- **可见范围**：全部连接，或只暴露资源树中勾选的分组/连接。
- **访问级别**：`只读`（命令/SFTP 读取）、`读写`（SFTP 写入、启动转发）、`完全访问`（高风险命令；交互终端还需连接级显式开关）。
- **确认阈值**：关闭 / 中风险起 / 高风险起，独立于访问级别。
- **能力上限**：连接可以单独把 SFTP 或端口转发收紧到更低级别。
- **工具开关**：关闭的工具不会出现在 `tools/list`，调用也会被拒绝。

> stdio 模式没有人工审批窗口：需要审批的调用会被**自动拒绝**并写入审计日志。极高危命令、非回环转发与未确认的主机密钥始终拒绝，不受策略放宽影响。

MCP 客户端必须通过 `initialize` 携带 `clientInfo`，桌面端和审计工作台才能显示具体客户端名称。

## 安全模型

安全控制全部在 Rust 侧执行，前端只负责展示与收集确认：

- **默认最小权限**：新连接默认 `mcpAccess = disabled`，MCP 看不到、也调不动。
- **硬拦截**：`rm -rf /`、磁盘格式化/裸写、fork 炸弹等即使人工批准也不会执行。
- **审批流**：挂起命令，展示目标、环境、完整命令与风险原因，支持修改后执行；修改后的命令会重新过策略。
- **输出脱敏**：返回给 Agent 或写入审计前，对密码、Token、API Key、私钥块与 Bearer 凭据做掩码。
- **共享审计**：桌面端与 MCP 进程写入同一份按日 JSONL，记录来源、客户端、工具、命令、风险、判定、审批、耗时与退出码。
- **主机密钥**：首次连接必须确认指纹；密钥变更直接拒绝，不会自动信任。

手动终端的环境风险矩阵（MCP 权限页不影响手动终端）：

| 环境 | 低风险 | 中风险 | 高风险 | 极高危 |
| --- | --- | --- | --- | --- |
| dev | 放行 | 放行 | 审批 | 拦截 |
| staging | 放行 | 审批 | 审批 | 拦截 |
| prod | 放行 | 审批 | 审批 | 拦截 |

## 功能

### 连接与认证

- 密码、私钥、SSH Agent（OpenSSH Agent / Pageant / `SSH_AUTH_SOCK`）。
- 单级跳板机（ProxyJump）、keyboard-interactive / 2FA、旧算法兼容。
- 主机密钥首次确认与变更拒绝、连接超时与取消、每连接 TERM / 编码 / 启动命令。
- OpenSSH config 预览导入；齐治 AccessClient `accessclient://` 链接导入与 Windows 自动接管（一次性口令只写入系统凭据存储）。

### 终端体验

- xterm.js 6 + WebGL、Unicode11、可点击链接、终端搜索。
- 多标签、同主机多开、最多 4 窗格分屏、可拖动分隔条、标签重命名与拖拽排序。
- 命令面板、标签快捷键、响铃提示、多行粘贴确认、选中即复制。
- 工作区恢复、原始输出日志、约 8 ms / 64 KiB 输出批处理与 1 MiB 背压窗口。
- 四套主题、字号与回滚缓冲实时调整，支持 `prefers-reduced-motion`。

### 文件与网络

- SFTP 浏览、上传、下载、改名、建目录与递归删除；流式传输、进度显示与取消。
- 桌面端终端与 SFTP 复用同一条已认证 SSH 连接，关闭面板不会断开会话。
- 本地 `-L`、远程 `-R`、SOCKS5 `-D` 端口转发；规则持久化、手动启停、每规则独立连接。
- 端口转发与 SFTP 同样受 MCP 权限、环境分级与审计约束。

### MCP 与协作

- 本地 stdio MCP Server，23 个工具与 3 个只读资源；权限策略在 Rust 侧执行。
- 全局 → 分组 → 连接逐级继承；可见性、访问级别、确认阈值、能力上限与工具开关。
- 15 种客户端配置一键生成与复制，包括 Claude Code、Cursor、Codex、VS Code、Windsurf 等。
- 实时协作视图：查看 AI 的命令与输出；MCP 交互终端与用户共享同一个 PTY。
- 审计工作台：桌面端与 MCP 共享 JSONL，支持筛选、详情与按条件导出。

### 界面

- 无边框自定义标题栏、拖动与四边/四角缩放、窗口控制按钮。
- 48px 图标栏 + 可收起连接面板 + 底部状态栏。
- 胶囊单选与胶囊开关、右侧 Sheet、统一遮罩与进入动画。
- 命令面板可搜索连接、标签页与操作；`Ctrl+Shift+B` 一键收起连接面板。

## 快捷键

<details>
<summary>展开终端与工作台快捷键</summary>

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+Shift+P` | 打开命令面板（连接 / 标签页 / 操作） |
| `Ctrl+Shift+B` | 收起 / 展开连接面板 |
| `Ctrl+Shift+F` | 搜索终端输出 |
| `Ctrl+Shift+T` | 复制当前会话（同主机新标签） |
| `Ctrl+Shift+D` / `Ctrl+Shift+E` | 左右 / 上下分屏 |
| `Ctrl+Shift+W` | 关闭当前窗格（最后一个窗格则关闭标签） |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 下一个 / 上一个标签 |
| `Ctrl+1` … `Ctrl+9` | 跳到指定标签 |
| `Ctrl+Shift+=` / `Ctrl+Shift+-` | 放大 / 缩小字号 |
| `Ctrl+Shift+0` | 重置字号 |
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | 复制 / 粘贴 |

macOS 同时支持 `Cmd+C` / `Cmd+V`。终端内右键可打开复制/粘贴/全选/搜索/清屏菜单；双击标签重命名，拖动标签排序。

</details>

## 开发与测试

```bash
npm install
npm run dev          # 浏览器预览（自动使用 Mock 后端）
npm test             # 前端单元测试（Vitest + jsdom）
npm run build        # TypeScript 类型检查 + 生产构建
npm run tauri dev    # 启动 Tauri 桌面端（需要 Rust 工具链）
npm run tauri build  # 打包安装包

cd src-tauri
cargo test           # Rust 单元测试与集成测试
```

- **前端测试**：设置持久化与迁移、工作区序列化、15 种 MCP 客户端配置模板。
- **Rust 测试**：策略引擎、命令解析、脱敏、SSH config、编码、旧算法、SFTP 传输取消、MCP 权限继承/迁移/锁定、审计查询与跨进程合并。
- **SSH / SFTP 集成测试**：进程内 `russh` 服务端 + 真实 loopback 连接，覆盖主机密钥、密码、2FA、PTY 回显、`direct-tcpip`、`exec` 超时/信号，以及 SFTP 目录与文件读写往返；不需要 Docker 或外部 sshd。
- **MCP stdio 集成测试**：直接驱动 JSON-RPC 循环，覆盖授权过滤、策略拦截、审批自动拒绝、后台命令、SFTP、端口转发、PTY、策略热刷新与 `resources/*`。
- **CI**：GitHub Actions 在 Windows 上执行前端测试/构建与 `cargo test` / `cargo check`。
- **发布**：`v*` tag 或手动触发 `.github/workflows/release.yml`，构建 Windows `.msi` / NSIS `.exe` 与 macOS 通用 `.dmg`，生成草稿 Release。

<details>
<summary>架构与目录结构</summary>

```text
Tauri Frontend (React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui + xterm.js)
  ├─ components/shell   图标栏 / 连接面板 / 命令面板 / 状态栏
  ├─ components/        终端 / 审批 / 审计工作台 / MCP 实时协作 / 各类抽屉
  └─ src/lib/api.ts  ── Tauri invoke ──┐
                                       v
Tauri Backend / Local Core (Rust)
  ├─ state.rs          应用状态与命令编排
  ├─ policy.rs         风险规则 / 环境矩阵 / Agent 命令判定
  ├─ mcp_access.rs     可配置 MCP 权限模型
  ├─ redaction.rs      输出脱敏
  ├─ audit.rs          JSONL 审计 / 查询 / 筛选 / 分页
  ├─ ssh.rs            russh 连接 / 主机密钥 / Agent / 跳板机 / PTY
  ├─ pty.rs            PTY 会话表 / 输出批处理与背压 / 超时与取消
  ├─ sftp.rs           SFTP 浏览、目录操作与流式传输
  ├─ forwards.rs       本地 / 远程 / SOCKS5 端口转发
  ├─ mcp.rs            MCP 工具目录 / JSON Schema / 分发器
  ├─ mcp_stdio.rs      stdio JSON-RPC 2.0 传输（无界面模式）
  └─ mcp_bridge.rs     桌面 ↔ MCP stdio 本地桥接
                                       │
                                       v
                          SSH（russh + PTY + ProxyJump）
```

```text
shellx/
├─ src/                      React 前端
│  ├─ components/shell/      图标栏 / 连接面板 / 命令面板 / 状态栏 / 窗口控件
│  ├─ components/ui/         shadcn/ui（Radix）组件
│  ├─ components/            TerminalPane / 审计工作台 / MCP 实时协作 / 各类抽屉
│  ├─ lib/api.ts             Tauri 调用封装 + 浏览器 Mock 后端
│  └─ lib/types.ts           与 Rust serde 模型对应的类型
├─ src-tauri/                Rust 核心（Tauri 2）
│  ├─ src/models.rs          领域模型（camelCase 序列化）
│  ├─ src/ssh.rs             SSH / PTY 传输与主机密钥策略
│  ├─ src/policy.rs          安全策略引擎
│  ├─ src/mcp*.rs            MCP 工具、stdio 传输与本地桥接
│  ├─ capabilities/          Tauri 权限能力
│  └─ tauri.conf.json
├─ docs/screenshots/         README 界面截图（浏览器 Mock）
├─ assets/app-icon.png       图标源文件
└─ public/app-icon.png       favicon
```

</details>

<details>
<summary>数据位置</summary>

Tauri 应用数据目录（标识符 `com.shellx.app`）下：

| 文件 | 内容 |
| --- | --- |
| `connections.json` | 连接元数据（不含密码/私钥内容） |
| `mcp_policy.json` | MCP 权限策略 |
| `known_hosts` | ShellX 自己的主机密钥信任库 |
| `audit/audit-YYYY-MM-DD.jsonl` | 桌面端与 MCP 共享的结构化审计日志 |
| `sessions/YYYY-MM-DD/<session-id>.log` | 开启「记录终端输出」后的原始 PTY 输出 |
| `forwards.json` | 端口转发规则 |
| `mcp_bridge.json` | 桌面端本地 IPC 发现文件（回环端口 + 随机令牌，仅当前用户可读，退出时删除） |

密码与私钥口令存放在操作系统凭据存储中，不落盘到 JSON。Windows 通常位于 `%APPDATA%\com.shellx.app`。

</details>

## 路线图

| 阶段 | 状态 | 内容 |
| --- | --- | --- |
| 连接可靠性 | ✅ | 真实 SSH/PTY、SSH Agent、跳板机、系统钥匙串、主机密钥确认、超时/取消、PTY 会话审计 |
| 终端体验 | ✅ | 搜索、链接、Unicode、GPU 渲染、快捷键、多开、分屏、工作区恢复、输出日志；🚧 嵌套分屏 |
| 专业能力 | ✅ | OpenSSH config 导入、AccessClient、端口转发、SFTP、TERM/编码/启动命令、2FA、旧算法、Agent 转发；🚧 X11 转发 |
| 工程化 | ✅ | Windows CI、进程内 SSH/SFTP 集成测试、背压、MCP stdio；🚧 前端 E2E |
| MCP 进阶 | 🚧 | 高风险操作图形化审批桥接、`exec` 输出实时流式展示、自定义审计视图 |

## 已知限制

- `exec_command` 在协作视图中目前于命令结束后一次性展示输出；只有 MCP 交互终端会实时流式显示。
- MCP 实时协作需要桌面端保持运行，且 stdio 进程与桌面端使用同一数据目录；否则 stdio 继续以独立模式工作。
- MCP 高风险操作的图形化审批桥接尚未实现：stdio 模式仍会自动拒绝需要确认的调用。
- 同一连接同一时间只运行一条 MCP 命令；需要并行时请使用多个连接。
- 交互式终端默认关闭，且只有「完全访问」连接可以开启；开启后 Agent 获得完整 shell，绕过命令级策略。
- 当前不支持多级跳板机、嵌套混合分屏、X11 转发；Linux 打包未纳入发布流程。
- Windows 与 macOS 的安装包尚未签名；macOS 建议 13.3+（Tailwind CSS v4 需要 Safari 16.4+ 的 WebView）。
- 浏览器 Mock 模式不建立任何网络连接，仅用于预览 UI 与策略/审批流程。

更完整的运维说明（AccessClient 一次性口令、SFTP 会话复用、转发限制、MCP 权限迁移等）见 [运维与使用说明](./docs/operations.md)。

## 许可证

本项目采用 [Apache License 2.0](./LICENSE) 许可，Copyright © 2026 AmiyaSking。

你可以自由使用、修改和分发，包括商业用途；分发时请保留版权与许可证声明。Apache-2.0 同时提供专利授权与商标保护，适合个人和企业采用。`ShellX` 名称与图标是项目标识，不在商标授权范围内。

---

<div align="center">
  <sub>Built with Tauri 2 · Rust · React 19 · xterm.js</sub>
</div>
