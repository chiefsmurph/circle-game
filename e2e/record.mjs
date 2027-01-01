// Records a real four-player game (four phones, one private room, local server); saves player 1's screen with sound. node e2e/record.mjs <outdir>
import { launch, Player, sleep, startServer } from './lib.mjs';
import fs from 'node:fs';
const out = process.argv[2]; const PH = { viewport: { width: 405, height: 720 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const S = await startServer(5177, { CC_ROUND_SECONDS: '', CC_MATCHEND_MS: '9000', CC_REVEAL_MS: '', CC_LOBBY_MS: '' }); const b = await launch();
const hook = () => { const o = AudioNode.prototype.connect; AudioNode.prototype.connect = function (d, ...a) { if (d === this.context.destination) { const c = this.context; window.__ms ??= c.createMediaStreamDestination(); o.call(this, window.__ms); } return o.call(this, d, ...a); };
  window.__rec = () => { const s = window.__cc.canvas.captureStream(60); if (window.__ms) window.__ms.stream.getAudioTracks().forEach((t) => s.addTrack(t)); const m = new MediaRecorder(s, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 14e6 }), ch = []; m.ondataavailable = (e) => ch.push(e.data); m.start(500); window.__t0 = Date.now(); window.__stop = () => new Promise((r) => { m.onstop = async () => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(new Blob(ch)); }; m.stop(); }); return window.__t0; }; };
const SM = { ...PH, deviceScaleFactor: 1 }, A = new Player(b, 'a', PH, S.base), rest = ['b', 'c', 'd'].map((l) => new Player(b, l, SM, S.base)), P = [A, ...rest];
for (const p of P) { const nc = b.newContext.bind(b); p.browser = { newContext: async (o) => { const c = await nc(o); await c.addInitScript(hook); return c; } }; }
await A.open(); await A.pressBtn('friend'); await A.waitDom('#name-input'); await A.page.fill('#name-input', 'PLAYER1'); await A.page.click('#name-go'); await A.waitDom('#share-btn');
await A.page.waitForFunction(() => document.querySelector('#share-link').textContent.includes('?g='));
for (const v of ['15', '1']) await A.page.click(`#lobby-settings .chip[data-v="${v}"]`).catch(() => {});
const link = await A.page.textContent('#share-link');
for (const [i, p] of rest.entries()) { await p.open(link); await p.waitDom('#name-input'); await p.page.fill('#name-input', 'PLAYER' + (i + 2)); await p.page.click('#name-go'); await p.waitDom('#lobby-players'); }
for (const p of P) { await p.page.waitForFunction(() => ['count', 'play'].includes(window.__cc.online().view), null, { timeout: 40000 }); }
await A.page.evaluate(() => window.__rec());
const seat = await Promise.all([A].map((p) => p.cc('({s:c.online().settings,w:c.canvas.width,h:c.canvas.height,a:c.arena(),n:c.online().players})'))); console.log(JSON.stringify({ ...seat[0], a: { w: seat[0].a.w, h: seat[0].a.h } }));
const play = async (p, rate) => { const mine = []; for (;;) { const o = await p.online(); if (['timeup', 'reveal', 'matchEnd'].includes(o.view)) return; if (o.view === 'play') { let best = null, bd = -1; for (let i = 0; i < 7; i++) { const c = [90 + Math.random() * 900, 90 + Math.random() * 1400], d = Math.min(900, ...mine.slice(-6).map((m) => Math.hypot(m[0] - c[0], m[1] - c[1]))); if (d > bd) { bd = d; best = c; } } mine.push(best); await p.arenaTap(...best).catch(() => {}); await sleep(rate * (0.55 + Math.random() * 0.9)); } else await sleep(40); } };
await Promise.all(P.map((p, i) => play(p, [300, 340, 320, 380][i])));
await A.page.waitForFunction(() => window.__cc.online().view === 'matchEnd', null, { timeout: 20000 }); await sleep(3500);
console.log('pct', await A.cc('c.online().me && c.online().me.avgPct'), 'errs', P.map((p) => p.errs));
fs.writeFileSync(`${out}/four.webm`, Buffer.from(await A.page.evaluate(() => window.__stop()), 'base64'));
await b.close(); S.stop();
