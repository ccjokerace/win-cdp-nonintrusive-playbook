#!/usr/bin/env node
/**
 * cdp-ctl.mjs — Zero-dependency Node.js 24+ CDP controller for local
 * Chrome/Edge, Electron, and WebView2 desktop/web apps on Windows.
 *
 * Operates strictly over local Chrome DevTools Protocol (127.0.0.1:<port>):
 *   - Real UI DOM interaction (supports controlled React/Vue inputs)
 *   - Zero mouse movement, zero keyboard focus stealing, zero clipboard pollution
 *   - Zero desktop-control lock overlay
 *
 * Requirements:
 *   - Node.js 24+ (uses built-in global fetch and WebSocket)
 *
 * Usage:
 *   node scripts/cdp-ctl.mjs targets [--port 9222]
 *   node scripts/cdp-ctl.mjs launch --exe <path> [--args "<arg1> <arg2>"] [--cwd <dir>] [--port 9222] [--url-match <substr>]
 *   node scripts/cdp-ctl.mjs status [--port 9222] [--url-match <substr>]
 *   node scripts/cdp-ctl.mjs click-text <text> [--exact] [--index 0] [--port 9222] [--url-match <substr>]
 *   node scripts/cdp-ctl.mjs fill <cssSelector> <text_or_@filepath> [--enter] [--port 9222] [--url-match <substr>]
 *   node scripts/cdp-ctl.mjs eval <js_expression> [--port 9222] [--url-match <substr>]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_PORT = 9222;
const DEFAULT_LAUNCH_TIMEOUT_MS = 25_000;
const HELP_TEXT = `Usage:
  node scripts/cdp-ctl.mjs targets [--port 9222]
  node scripts/cdp-ctl.mjs launch --exe <path> [--args "<arg1> <arg2>"] [--cwd <dir>] [--port 9222] [--url-match <substr>]
  node scripts/cdp-ctl.mjs status [--port 9222] [--url-match <substr>]
  node scripts/cdp-ctl.mjs click-text <text> [--exact] [--index 0] [--port 9222] [--url-match <substr>]
  node scripts/cdp-ctl.mjs fill <cssSelector> <text_or_@filepath> [--enter] [--port 9222] [--url-match <substr>]
  node scripts/cdp-ctl.mjs eval <js_expression> [--port 9222] [--url-match <substr>]`;

function parseArgs(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      opts.help = true;
      continue;
    }
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        opts[k] = true;
      } else {
        opts[k] = next;
        i++;
      }
    } else {
      args.push(a);
    }
  }
  return { cmd: args[0], rest: args.slice(1), opts };
}

function parsePort(raw) {
  const port = Number(raw ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return port;
}

async function listTargets(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!res.ok) {
    throw new Error(`CDP /json/list returned HTTP ${res.status} on port ${port}`);
  }
  return res.json();
}

async function getPageTarget(port, urlMatch) {
  const targets = await listTargets(port);
  const pages = targets.filter(
    (t) =>
      t.type === 'page' &&
      t.webSocketDebuggerUrl &&
      !String(t.url || '').startsWith('devtools://')
  );
  const page = urlMatch
    ? pages.find((t) => String(t.url || '').includes(urlMatch))
    : pages[0];
  if (!page) {
    const hint = urlMatch ? ` matching "${urlMatch}"` : '';
    throw new Error(`No page target found on port ${port}${hint}`);
  }
  return { wsUrl: page.webSocketDebuggerUrl, title: page.title, url: page.url };
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      this.ws = new WebSocket(this.wsUrl);

      this.ws.addEventListener('open', () => {
        settled = true;
        resolve();
      });

      this.ws.addEventListener('error', (err) => {
        const error = new Error(`WebSocket error: ${err?.message || err}`);
        if (!settled) {
          settled = true;
          reject(error);
        } else {
          this._rejectAll(error);
        }
      });

      this.ws.addEventListener('close', () => {
        this._rejectAll(new Error('WebSocket connection closed'));
      });

      this.ws.addEventListener('message', (ev) => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
        } catch {
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            res(msg.result);
          }
        }
      });
    });
  }

  _rejectAll(error) {
    for (const { reject } of this.pending.values()) {
      reject(error);
    }
    this.pending.clear();
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket is not open'));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        r.exceptionDetails.exception?.description ||
          r.exceptionDetails.text ||
          'JS evaluation exception'
      );
    }
    return r.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // Ignore close errors during teardown.
    }
  }
}

async function withCDP(port, urlMatch, fn) {
  const { wsUrl } = await getPageTarget(port, urlMatch);
  const cdp = new CDPClient(wsUrl);
  await cdp.connect();
  try {
    return await fn(cdp);
  } finally {
    cdp.close();
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cmdLaunch(opts, port) {
  try {
    const info = await getPageTarget(port, opts['url-match']);
    console.log(JSON.stringify({ ok: true, reused: true, port, ...info }, null, 2));
    return;
  } catch {
    // No existing CDP target on this port; launch executable below.
  }

  if (!opts.exe || typeof opts.exe !== 'string') {
    throw new Error('Missing required option: --exe <path>');
  }
  if (!fs.existsSync(opts.exe)) {
    throw new Error(`Executable not found: ${opts.exe}`);
  }

  const extraArgs =
    typeof opts.args === 'string'
      ? opts.args.split(/\s+/).filter(Boolean)
      : [];

  const child = spawn(
    opts.exe,
    [`--remote-debugging-port=${port}`, ...extraArgs],
    {
      cwd: typeof opts.cwd === 'string' ? opts.cwd : path.dirname(opts.exe),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    }
  );
  child.unref();

  const deadline = Date.now() + DEFAULT_LAUNCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const info = await getPageTarget(port, opts['url-match']);
      console.log(
        JSON.stringify({ ok: true, reused: false, pid: child.pid, port, ...info }, null, 2)
      );
      return;
    } catch {
      await sleep(500);
    }
  }

  throw new Error(
    `Timed out waiting for CDP target on port ${port} after ${DEFAULT_LAUNCH_TIMEOUT_MS}ms`
  );
}

async function main() {
  const { cmd, rest, opts } = parseArgs(process.argv.slice(2));
  if (opts.help || !cmd) {
    console.log(HELP_TEXT);
    return;
  }

  const port = parsePort(opts.port);
  const urlMatch = typeof opts['url-match'] === 'string' ? opts['url-match'] : undefined;

  if (cmd === 'targets') {
    const list = await listTargets(port);
    console.log(
      JSON.stringify(
        list.map((t) => ({ type: t.type, title: t.title, url: t.url })),
        null,
        2
      )
    );
    return;
  }

  if (cmd === 'launch') {
    await cmdLaunch(opts, port);
    return;
  }

  if (cmd === 'status') {
    const data = await withCDP(port, urlMatch, (cdp) =>
      cdp.eval(`(() => ({
        title: document.title,
        url: location.href,
        buttons: [...document.querySelectorAll('button')]
          .filter((b) => b.offsetParent)
          .map((b) => (b.innerText || '').trim())
          .filter(Boolean)
          .slice(0, 20),
        textSnippet: (document.body?.innerText || '').slice(0, 400)
      }))()`)
    );
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (cmd === 'click-text') {
    const target = rest[0];
    if (!target) {
      throw new Error('Missing required argument: click-text <text>');
    }
    const exact = Boolean(opts.exact);
    const idx = Number.isInteger(Number(opts.index)) ? Number(opts.index) : 0;
    const data = await withCDP(port, urlMatch, (cdp) =>
      cdp.eval(`(() => {
        const target = ${JSON.stringify(target)};
        const exact = ${JSON.stringify(exact)};
        const idx = ${JSON.stringify(idx)};
        const els = [...document.querySelectorAll('button, [role="button"], [role="menuitem"], a, div')]
          .filter((el) => {
            if (!el.offsetParent) return false;
            const t = (el.innerText || '').trim();
            if (!t || t.length > 100) return false;
            return exact ? t === target : t.includes(target);
          });
        const leaf = els.filter((el) => !els.some((o) => o !== el && el.contains(o)));
        const pick = leaf[idx];
        if (!pick) {
          return { ok: false, matched: leaf.map((e) => (e.innerText || '').trim()).slice(0, 10) };
        }
        pick.scrollIntoView({ block: 'center' });
        pick.click();
        return { ok: true, clicked: (pick.innerText || '').trim(), count: leaf.length };
      })()`)
    );
    console.log(JSON.stringify(data, null, 2));
    if (!data.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'fill') {
    const [selector, textArg] = rest;
    if (!selector || textArg === undefined) {
      throw new Error('Usage: fill <cssSelector> <text_or_@filepath>');
    }
    const val = textArg.startsWith('@')
      ? fs.readFileSync(textArg.slice(1), 'utf8')
      : textArg;
    const pressEnter = Boolean(opts.enter);
    const data = await withCDP(port, urlMatch, (cdp) =>
      cdp.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { ok: false, error: 'Selector not found' };
        const proto = el.tagName === 'TEXTAREA'
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, ${JSON.stringify(val)});
        else el.value = ${JSON.stringify(val)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (${JSON.stringify(pressEnter)}) {
          el.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
          }));
        }
        return { ok: true, len: el.value.length };
      })()`)
    );
    console.log(JSON.stringify(data, null, 2));
    if (!data.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'eval') {
    const expr = rest.join(' ');
    if (!expr) {
      throw new Error('Missing required argument: eval <js_expression>');
    }
    const data = await withCDP(port, urlMatch, (cdp) => cdp.eval(expr));
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  throw new Error(`Unknown command "${cmd}". Supported: targets, launch, status, click-text, fill, eval`);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
