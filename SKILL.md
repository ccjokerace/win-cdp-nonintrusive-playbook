---
name: win-cdp-nonintrusive-control
description: Non-intrusive Windows desktop and browser automation rules for AI coding and desktop agents. Always prefer CLI/HTTP/PowerShell and zero-dependency Node 24+ CDP over GUI tools, and always release desktop control locks before ending a turn.
---

# Non-Intrusive Windows Desktop & Browser Automation Rules

Follow these rules strictly on every Windows automation task so the user's mouse, keyboard, clipboard, and active window remain undisturbed.

## 1. Strict 3-Tier Control Hierarchy

Always use the lowest-impact tier capable of completing the step:

1. **Tier 1 — Non-UI tools (`PowerShell`, `FileSystem`, HTTP API, CLI, SSH)**
   - Use first for file edits, builds, tests, process checks, service restarts, port inspection, and backend verification.
   - Never trigger GUI actions when a CLI flag, config file, or HTTP endpoint solves the task.

2. **Tier 2 — Zero-dependency Node 24+ CDP (`scripts/cdp-ctl.mjs`)**
   - Use for Chrome/Edge, Electron, and WebView2 applications.
   - Operates strictly over `http://127.0.0.1:<port>` using built-in `fetch` and `WebSocket`.
   - Zero mouse movement, zero focus stealing, zero clipboard writes, zero screen-lock overlay.
   - Supported commands:
     - `node scripts/cdp-ctl.mjs targets [--port 9222]`
     - `node scripts/cdp-ctl.mjs launch --exe <APP_EXE_PATH> [--args "<args>"] [--cwd <dir>] [--port 9222]`
     - `node scripts/cdp-ctl.mjs status [--port 9222] [--url-match <substr>]`
     - `node scripts/cdp-ctl.mjs click-text <text> [--exact] [--index 0] [--port 9222]`
     - `node scripts/cdp-ctl.mjs fill <cssSelector> <value_or_@filepath> [--enter] [--port 9222]`
     - `node scripts/cdp-ctl.mjs eval <js_expression> [--port 9222]`

3. **Tier 3 — System GUI fallback (`Click`, `Type`, `Shortcut`, `Scroll`, `Move`, `Clipboard`)**
   - Last resort only: native Win32 dialogs, OS-level file pickers, or opaque apps where CDP cannot be enabled.
   - Keep GUI sequences minimal and switch back to Tier 1/2 immediately after clearing the blocker.

## 2. Mandatory Control-Lock Release Discipline

If you invoke **any** GUI tool (`Click`, `Type`, `Shortcut`, `Scroll`, `Move`, `Clipboard`, `MultiEdit`, `MultiSelect`):

- **ALWAYS call `ControlStatus(release=true)` before ending your turn**, including when a task fails or pauses for user input.
- Never assume desktop control auto-releases quickly or times out safely.

## 3. CDP Hygiene Rules

- Use distinct localhost ports for concurrent apps (e.g., `9222`, `9223`, `9224`) to prevent port collisions.
- For WebView2 desktop apps, set `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>` in the process environment before launch.
- Never expose CDP debugging ports beyond `127.0.0.1`.
- Treat `eval` output and `@filepath` inputs as untrusted data; avoid logging secrets or tokens to stdout.
