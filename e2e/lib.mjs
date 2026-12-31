// Headless, muted Playwright helpers (never a visible window).
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const OUT = new URL('../e2e-out/', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const results = [];
export const ok = (name, cond, extra = '') => { if (!cond) fails++; results.push({ name, pass: !!cond, extra }); console.log(cond ? 'PASS' : 'FAIL', name, extra); };
export const failed = () => fails;
export const summary = () => results;

export async function startServer(port, env = {}) {
  const srv = spawn('node', ['server.js'], { cwd: new URL('..', import.meta.url).pathname, env: { ...process.env, PORT: String(port), CC_ROUND_SECONDS: '8', CC_LOBBY_MS: '2500', CC_REVEAL_MS: '3500', CC_MATCHEND_MS: '5000', DATABASE_URL: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100 && !/listening/.test(log); i++) await sleep(100);
  if (!/listening/.test(log)) throw new Error('server did not start: ' + log);
  return { srv, base: `http://127.0.0.1:${port}/circleclash/`, log: () => log, stop: () => srv.kill() };
}
export async function launch() {
  const exe = fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined;
  return chromium.launch({ executablePath: exe, headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
}

/** Delay every websocket frame both ways by lag +- jitter ms, keeping order (a real network never reorders a TCP stream). */
export async function addLatency(page, lag, jitter) {
  await page.routeWebSocket(/socket\.io/, (ws) => {
    const server = ws.connectToServer();
    // strictly ordered delay line (a TCP stream never reorders; plain setTimeouts can swap two frames due in the same millisecond)
    const pipe = (send) => {
      const q = []; let last = 0, busy = false;
      const drain = () => { if (!q.length) { busy = false; return; } const wait = q[0].at - Date.now(); if (wait > 0) return void setTimeout(drain, wait); send(q.shift().m); drain(); };
      return (m) => { const at = Math.max(last, Date.now() + lag + (Math.random() * 2 - 1) * jitter); last = at; q.push({ at, m }); if (!busy) { busy = true; setTimeout(drain, 0); } };
    };
    const toServer = pipe((m) => server.send(m)), toPage = pipe((m) => ws.send(m));
    ws.onMessage(toServer); server.onMessage(toPage);
    ws.onClose((c, r) => server.close({ code: c, reason: r })); server.onClose((c, r) => ws.close({ code: c, reason: r }));
  });
}

export class Player {
  constructor(browser, label, opts, base) { this.browser = browser; this.label = label; this.opts = opts; this.base = base; this.errs = []; }
  async open(url, { lag = 0, jitter = 0 } = {}) {
    this.ctx = await this.browser.newContext(this.opts); this.page = await this.ctx.newPage();
    this.page.on('pageerror', (e) => this.errs.push(String(e))); this.page.on('console', (m) => m.type() === 'error' && this.errs.push(m.text()));
    if (lag) await addLatency(this.page, lag, jitter);
    await this.page.goto(url ?? this.base); await this.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(600);
    return this;
  }
  cc(expr) { return this.page.evaluate(`(() => { const c = window.__cc; return ${expr}; })()`); }
  online() { return this.cc('c.online()'); }
  async canvasPt(x, y) { const g = await this.cc('c.geo()'), r = await this.page.evaluate(() => { const b = window.__cc.canvas.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height }; }); return { x: r.l + x / g.CW * r.w, y: r.t + y / g.CH * r.h }; }
  async tapRect(r) { const p = await this.canvasPt(r[0] + r[2] / 2, r[1] + r[3] / 2); await this.click(p.x, p.y); }
  async click(x, y) { if (this.opts.hasTouch) await this.page.touchscreen.tap(x, y); else await this.page.mouse.click(x, y); }
  async arenaTap(x, y) { const g = await this.cc('c.geo()'), p = await this.canvasPt(g.ax + x * g.s, g.ay + y * g.s); await this.click(p.x, p.y); }
  async pressBtn(id) { const T = await this.cc('c.title()'); await this.tapRect(T.find((t) => t.btn.id === id).r); }
  async pressOnline() { await this.pressBtn('online'); }
  async shot(name) { await this.page.screenshot({ path: `${OUT}${name}.png` }); return `${OUT}${name}.png`; }
  async waitDom(sel, ms = 15000) { await this.page.waitForSelector(sel, { state: 'visible', timeout: ms }); }
  async enterName(name) {
    await this.waitDom('#name-input'); await this.page.fill('#name-input', name); await this.shot_hook?.('name');
  }
  async close() { await this.ctx?.close(); }
}

/** tap random spots at a human pace until the phase leaves 'play' */
export async function playRound(players, rate = 5) {
  const t0 = Date.now();
  for (const p of players) await p.page.waitForFunction(() => window.__cc.online().view === 'play', null, { timeout: 25000 }).catch(() => {});
  while (Date.now() - t0 < 60000) {
    const v = await Promise.all(players.map((p) => p.online()));
    if (v.every((s) => s.view !== 'play' && s.view !== 'count')) break;
    await Promise.all(players.map((p, i) => v[i].view === 'play' ? p.arenaTap(40 + Math.random() * 1000, 40 + Math.random() * 1500).catch(() => {}) : null));
    await sleep(1000 / rate);
  }
}
