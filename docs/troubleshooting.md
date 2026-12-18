# Windows CDP 常见问题排查 / Troubleshooting

本文档整理 Windows 上使用 `scripts/cdp-ctl.mjs` 进行零依赖 CDP 自动化时最常见的问题与处理清单。

## 1. 端口冲突或被旧进程占用

**现象**：`launch` 报错超时，或 `targets` 返回的不是目标应用页面。

**排查与处理**：

```powershell
# 查看指定端口占用与对应 PID
Get-NetTCPConnection -LocalPort 9222 -ErrorAction SilentlyContinue |
  Select-Object LocalAddress, LocalPort, State, OwningProcess

# 根据 PID 确认进程名称
Get-Process -Id <PID> | Select-Object Id, ProcessName, Path
```

- 若端口被其他调试进程占用，直接改用空闲端口（如 `--port 9223`、`--port 9224`）。
- 仅在确认是僵尸调试进程时终止它，不要盲目杀死用户正在使用的主浏览器进程。

## 2. 已有浏览器实例未开启 `--remote-debugging-port`

**现象**：手动启动 Chrome / Edge 并附加 `--remote-debugging-port=9222` 后，`http://127.0.0.1:9222/json/list` 仍无法连接。

**原因**：Chromium 默认将启动参数合并到已运行的同 Profile 实例中，如果既有实例没有开启远程调试端口，新参数会被忽略。

**处理**：为自动化会话指定独立的临时用户数据目录（不要动用户默认日常 Profile）：

```powershell
node scripts/cdp-ctl.mjs launch `
  --exe "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --port 9222 `
  --args "--user-data-dir=C:\path\to\cdp-profile --no-first-run about:blank"
```

## 3. WebView2 应用无法直接通过命令行参数开启 CDP

**现象**：部分基于 WinForms / WPF / Tauri 的 WebView2 应用会忽略直接传入主进程的 `--remote-debugging-port`。

**处理**：在启动目标进程之前设置环境变量 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"
Start-Process -FilePath "C:\path\to\webview2-app.exe"

# 等待页面就绪后连接
node scripts/cdp-ctl.mjs targets --port 9223
node scripts/cdp-ctl.mjs status --port 9223
```

> 注意：该环境变量仅对当前 PowerShell 会话及由它启动的子进程生效。若目标应用是单实例应用且已在后台运行，需先正常退出旧实例后再用上述命令重启。

## 4. `targets` 有结果，但找不到 `page` target

**现象**：`No page target found on port <port>`。

**常见原因**：

- 应用尚在启动或渲染进程初始化中，稍等 1–2 秒重试。
- 目标端口上只存在 `background_page`、`service_worker` 或 `devtools://` target。
- 使用了 `--url-match <substr>`，但实际 URL 不包含该子串；先运行 `node scripts/cdp-ctl.mjs targets --port <port>` 查看完整 URL。

## 5. `click-text` 命中了多个元素或未触发反应

- 先执行 `status` 查看可见按钮文本。
- 加 `--exact` 避免模糊匹配到外层容器或相近文案。
- 同名按钮有多个时，用 `--index <n>` 指定具体索引（从 `0` 开始）。
- 若元素使用非标准交互监听且 `click()` 无效，可通过 `eval` 手动检查或派发事件。

## 6. GUI 回退后的安全释放清单 (`ControlStatus(release=true)`)

如果某一步确实无法通过 CLI / HTTP / CDP 完成，而调用了系统级 GUI 工具（`Click`、`Type`、`Shortcut`、`Scroll`、`Move`、`Clipboard` 等），在**结束回合前**逐项核对：

- [ ] 已停止所有后续 GUI 操作并切回非侵入式工具（或确认任务已结束）。
- [ ] 已调用 `ControlStatus(release=true)` 释放桌面控制锁。
- [ ] 已确认用户屏幕不再残留蓝色控制遮罩。
- [ ] 若任务中途失败或需要等待用户确认，同样已提前执行 `ControlStatus(release=true)`。
- [ ] 不在仓库、Issue 或日志中粘贴真实用户名、主机名、私人路径、Token 或内网地址。
