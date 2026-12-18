# win-cdp-nonintrusive-playbook

零依赖的 **Node 24+ CDP 控制器与 AI Agent 非侵入式 Windows 自动化指南** —— 优先走 CLI / HTTP / PowerShell 与本地 Chrome DevTools Protocol，避免锁屏遮罩与鼠标键盘抢占，并在必须回退到 GUI 操作时强制释放控制权。

## 痛点

许多 Windows 桌面自动化 Agent 一上来就调用系统级 `Click`、`Type`、`Shortcut`、`Scroll` 或读写剪贴板，导致：

- 触发桌面控制锁屏遮罩（例如蓝色 "AI is controlling this computer" 提示层），打断正在工作的人。
- 抢占真实鼠标光标、窗口焦点与键盘输入，产生误触或丢字。
- 剪贴板内容被静默覆盖。
- 若 Agent 在回合结束或异常中断前忘记释放控制锁，屏幕可能持续处于锁定状态。

## 三层非侵入式控制规则

按以下优先级选择自动化通道，只有上一层确实无法完成目标时才降级：

| 层级 | 通道 | 是否抢占焦点 / 锁屏 | 适用场景 |
| --- | --- | --- | --- |
| **Tier 1** | CLI / HTTP API / PowerShell / 文件系统 | 否 | 构建、进程管理、文件读写、日志排查、调用本地/远程 HTTP 接口 |
| **Tier 2** | 零依赖 Node 24+ CDP (`scripts/cdp-ctl.mjs`) | 否 | Chrome/Edge、Electron、WebView2 应用的真实 DOM 查询、点击、填表、JS 评估 |
| **Tier 3** | 系统级 GUI 工具（安全回退） | 是 | 仅限原生 Win32 控件、系统弹窗或无法开启 CDP 的黑盒窗口；**操作结束后必须调用 `ControlStatus(release=true)`** |

## 环境要求

- **Windows 10 / 11**
- **Node.js 24+**（直接使用内置 `fetch` 与全局 `WebSocket`，**零 npm 依赖**，无需 `npm install`）
- 目标应用支持 Chromium DevTools Protocol（Chrome / Edge / Electron / WebView2）

## 快速开始

```powershell
# 1. 启动支持 CDP 的目标应用（若端口已就绪会自动复用）
node scripts/cdp-ctl.mjs launch --exe "C:\path\to\app.exe" --port 9222

# 2. 查看当前调试端口下的所有 target
node scripts/cdp-ctl.mjs targets --port 9222

# 3. 获取页面标题、URL、可见按钮与正文摘要
node scripts/cdp-ctl.mjs status --port 9222

# 4. 按可见文本点击按钮 / 菜单项 / 链接（优先命中叶子节点）
node scripts/cdp-ctl.mjs click-text "保存" --port 9222
node scripts/cdp-ctl.mjs click-text "Submit" --exact --index 0 --port 9222

# 5. 向输入框或文本域填入内容（兼容 React/Vue 受控组件，支持 @filepath 读取文件）
node scripts/cdp-ctl.mjs fill "input[name='query']" "hello world" --enter --port 9222
node scripts/cdp-ctl.mjs fill "textarea" "@C:\path\to\payload.txt" --port 9222

# 6. 在页面上下文执行 JS 表达式（支持 Promise / async）
node scripts/cdp-ctl.mjs eval "document.title" --port 9222
```

所有命令均输出结构化 JSON，并在失败时返回非零退出码，方便 AI Agent 或 CI 脚本直接解析与重试。

常用可选参数：

- `--port <number>`：CDP 调试端口，默认 `9222`
- `--url-match <substr>`：当存在多个 page target 时，按 URL 子串选择目标页
- `--args "<arg1> <arg2>"`：`launch` 时附加启动参数
- `--cwd <dir>`：`launch` 时指定工作目录，默认使用可执行文件所在目录
- `--exact`：`click-text` 使用精确匹配（默认子串包含匹配）
- `--index <n>`：`click-text` 命中多个元素时选择第 `n` 个（从 `0` 开始）
- `--enter`：`fill` 完成后派发 `Enter` 键盘事件

## 兼容性说明

- **Chrome / Edge**：新启动独立实例并携带 `--remote-debugging-port=9222` 与独立 `--user-data-dir` 最稳定；若系统已有未带该参数的实例在运行，新参数可能被已有进程吞并。
- **Electron 桌面应用**：绝大多数 Electron 可执行文件原生支持 `--remote-debugging-port=<port>`，可直接通过 `launch` 子命令拉起并接管 DOM。
- **WebView2 应用（WinForms / WPF / Tauri 等）**：需在启动前设置环境变量 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>`，再由 `scripts/cdp-ctl.mjs` 连接。

更多排查步骤见 [`docs/troubleshooting.md`](docs/troubleshooting.md)。

## Agent 规则文件

仓库根目录的 [`SKILL.md`](SKILL.md) 可直接复制或挂载为 AI 编码/桌面 Agent 的规则文件，约束其始终遵循 Tier 1 -> Tier 2 -> Tier 3 顺序，并在任何 GUI 回退后强制释放桌面控制锁。

## 贡献与反馈

欢迎提交 Issue 或 Pull Request 改进命令兼容性、文档排查条目或补充更多零依赖 CDP 技巧。若你在自定义桌面自动化或 Agent 工作流落地方面需要交流，可先通过仓库 Issues 发起讨论。

## 许可证

本项目采用 [MIT License](LICENSE)。

---

## English Summary

**`win-cdp-nonintrusive-playbook`** is a zero-dependency Node.js 24+ toolkit and rulebook for **non-intrusive Windows AI agent automation**.

- **Why**: System-level GUI actions steal mouse/keyboard focus, overwrite the clipboard, and trigger screen-lock overlays.
- **3-tier rule**:
  1. **Tier 1 (CLI / HTTP / PowerShell / FileSystem)** — preferred whenever no browser/UI DOM is required.
  2. **Tier 2 (`scripts/cdp-ctl.mjs`)** — zero-dependency Node 24+ controller using built-in `fetch` and `WebSocket` over `127.0.0.1:<port>` for Chrome/Edge, Electron, and WebView2 apps.
  3. **Tier 3 (GUI fallback)** — last resort only; **always call `ControlStatus(release=true)` before ending the turn**.
- **Commands**: `targets`, `launch`, `status`, `click-text`, `fill`, `eval` (JSON output, non-zero exit codes on failure).
- **License**: MIT.
