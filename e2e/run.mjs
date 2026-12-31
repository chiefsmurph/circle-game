// Browser tests: two phones by private link (plain + 120 ms latency with jitter) and a computer + a phone. Headless, muted.
// Usage: npm run build && node e2e/run.mjs [scenario...]   (scenarios: phones lag desktop)
import { launch, ok, failed, Player, playRound, sleep, startServer, OUT, summary } from './lib.mjs';
import fs from 'node:fs';

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const want = process.argv.slice(2);
const rname = () => 'p' + Math.random().toString(36).slice(2, 8);

async function toLobbyAsHost(p, name, shots) {
  await p.pressOnline();
  await p.waitDom('#name-input');
  if (shots) await p.shot(shots + '-1-name-box');
  await p.page.fill('#name-input', name); await p.page.click('#name-go');
  await p.waitDom('#choose-friend');
  if (shots) await p.shot(shots + '-2-choose-main-or-friend');
  await p.page.click('#choose-friend');
  await p.waitDom('#share-btn');
  await p.page.waitForFunction(() => document.querySelector('#share-link').textContent.includes('?g='));
  if (shots) await p.shot(shots + '-3-share-link');
  return p.page.textContent('#share-link');
}
async function joinByLink(p, link, name, opts = {}) {
  await p.open(link, opts);
  await p.waitDom('#name-input'); await p.page.fill('#name-input', name); await p.page.click('#name-go');
  await p.waitDom('#lobby-players');
}

/** watch both pages through a whole match; returns per-round server results seen by each page */
async function playMatch(players, tag) {
  const seen = players.map(() => new Map()); const t0 = Date.now(); let matchEnds = null;
  const poll = async () => {
    const st = await Promise.all(players.map((p) => p.online()));
    st.forEach((s, i) => { if (s.re && !seen[i].has(s.re.round)) seen[i].set(s.re.round, { re: s.re, desync: s.desync, rebuilds: s.rebuilds }); });
    return st;
  };
  let shotMid = false;
  while (Date.now() - t0 < 180000) {
    const st = await poll();
    if (st.every((s) => s.me)) { matchEnds = st.map((s) => s.me); break; }
    if (st.every((s) => s.view === 'play')) {
      if (!shotMid && st.every((s) => s.tick > 150)) { shotMid = true; await Promise.all(players.map((p, i) => p.shot(`${tag}-5-mid-round-${p.label}`))); }
      await Promise.all(players.map((p) => p.arenaTap(40 + Math.random() * 1000, 40 + Math.random() * 1500).catch(() => {})));
      await sleep(180);
    } else await sleep(150);
  }
  await sleep(500);
  return { seen, matchEnds };
}

function check(tag, players, { seen, matchEnds }) {
  ok(`${tag}: match reached the winner screen on every device`, !!matchEnds);
  if (!matchEnds) return;
  const rounds = [...seen[0].keys()].sort((a, b) => a - b);
  ok(`${tag}: played ${rounds.length} rounds (3 to 5)`, rounds.length >= 3 && rounds.length <= 5, String(rounds.length));
  let same = true, desync = 0, maxRebuild = 0;
  for (const r of rounds) {
    const a = seen[0].get(r), b = seen[1].get(r);
    if (!b || JSON.stringify([a.re.winners, a.re.pct, a.re.counts, a.re.wins]) !== JSON.stringify([b.re.winners, b.re.pct, b.re.counts, b.re.wins])) same = false;
    desync += a.desync + (b?.desync ?? 0); maxRebuild = Math.max(maxRebuild, a.rebuilds, b?.rebuilds ?? 0);
  }
  ok(`${tag}: every round, both devices show the same winner(s) and the same percentages`, same, rounds.map((r) => `r${r}:${JSON.stringify(seen[0].get(r).re.pct.filter((x) => x > 0))} win ${seen[0].get(r).re.winners}`).join(' | '));
  ok(`${tag}: each device's own replay of the engine matches the server cell for cell (0 cells off)`, desync === 0, `off by ${desync}; rewinds per round <= ${maxRebuild}`);
  ok(`${tag}: both devices show the same match result`, JSON.stringify(matchEnds[0]) === JSON.stringify(matchEnds[1]), JSON.stringify({ w: matchEnds[0].winners, wins: matchEnds[0].wins, avg: matchEnds[0].avgPct.filter((x) => x > 0) }));
  const m = matchEnds[0]; const best = Math.max(...m.active.map((i) => m.wins[i]));
  ok(`${tag}: winner has the most round wins`, m.winners.every((i) => m.wins[i] === best), `wins ${m.active.map((i) => m.names[i] + ':' + m.wins[i])}`);
  ok(`${tag}: someone reached 3 wins or 5 rounds were played`, best >= 3 || rounds.length === 5);
  for (const p of players) ok(`${tag}: ${p.label} had no page errors`, p.errs.length === 0, p.errs.slice(0, 2).join(' / '));
}

const browser = await launch();
const S = await startServer(5791);
console.log('server up', S.base);
try {
  if (!want.length || want.includes('phones')) {
    const A = new Player(browser, 'phoneA', PHONE, S.base), B = new Player(browser, 'phoneB', PHONE, S.base);
    await A.open(S.base);
    const link = await toLobbyAsHost(A, rname(), 'phones');
    ok('phones: private link is short and unguessable', /\?g=[a-z0-9]{7}$/.test(link), link);
    await A.shot('phones-4-lobby-waiting');
    await joinByLink(B, link, rname());
    await A.page.waitForFunction(() => document.querySelectorAll('#lobby-players .pl').length === 2);
    await B.shot('phones-4-lobby-two-players-friend');
    const res = await playMatch([A, B], 'phones');
    await A.shot('phones-6-winner-A'); await B.shot('phones-6-winner-B');
    check('phones', [A, B], res);
    await A.close(); await B.close();
  }
  if (!want.length || want.includes('lag')) {
    const A = new Player(browser, 'lagA', PHONE, S.base), B = new Player(browser, 'lagB', PHONE, S.base);
    await A.open(S.base, { lag: 120, jitter: 40 });
    const link = await toLobbyAsHost(A, rname(), null);
    await joinByLink(B, link, rname(), { lag: 120, jitter: 40 });
    await A.page.waitForFunction(() => document.querySelectorAll('#lobby-players .pl').length === 2);
    const res = await playMatch([A, B], 'lag');
    await A.shot('lag-6-winner-A');
    const st = await A.online();
    ok('lag: measured round trip is about 240 ms (120 each way)', st.rtt > 170 && st.rtt < 400, String(st.rtt));
    check('lag(120ms +-40 jitter each way)', [A, B], res);
    await A.close(); await B.close();
  }
  if (!want.length || want.includes('main')) {
    // --- name box rules ---
    const N = new Player(browser, 'names', PHONE, S.base); await N.open(S.base); await N.pressOnline(); await N.waitDom('#name-input');
    const tryName = async (v) => { await N.page.fill('#name-input', v); await N.page.click('#name-go'); await sleep(500); return N.page.textContent('#name-msg'); };
    ok('names: too short is refused', /3-10/.test(await tryName('ab')));
    ok('names: symbols refused', /letters and numbers/.test(await tryName('a_b!c')));
    ok('names: bad words refused (original list)', /curse/.test(await tryName('fuck123')));
    ok('names: a bot name is taken', /taken/.test(await tryName('manik')));
    await N.close();
    // --- main room: bot in, bot out, remembered name, reconnect ---
    const A = new Player(browser, 'mainA', PHONE, S.base), B = new Player(browser, 'mainB', DESK, S.base);
    await A.open(S.base); const nameA = rname(); await A.pressOnline(); await A.waitDom('#name-input'); await A.page.fill('#name-input', nameA); await A.page.click('#name-go');
    await A.waitDom('#choose-main'); await A.shot('main-2-choose'); await A.page.click('#choose-main');
    await A.waitDom('#lobby-players');
    await A.page.waitForFunction(() => [...document.querySelectorAll('#lobby-players .pl')].some((r) => r.textContent.includes('COMPUTER')), null, { timeout: 8000 });
    let st = await A.online();
    ok('main room: a computer (original name COMPUTER) joins a lone human', st.players.some((p) => p.bot && p.name === 'COMPUTER') && st.code === 'main-1', JSON.stringify(st.players));
    await A.shot('main-4-lobby-waiting-with-computer');
    await A.page.waitForFunction(() => window.__cc.online().view === 'play', null, { timeout: 15000 });
    for (let i = 0; i < 14; i++) { await A.arenaTap(60 + Math.random() * 960, 60 + Math.random() * 1460); await sleep(250); }
    await A.shot('main-5-mid-round-vs-computer');
    await B.open(S.base); const nameB = rname(); await B.pressOnline(); await B.waitDom('#name-input'); await B.page.fill('#name-input', nameB); await B.page.click('#name-go');
    await B.waitDom('#choose-main'); await B.page.click('#choose-main');
    await A.page.waitForFunction(() => { const s = window.__cc.online(); return s.players.length === 2 && !s.players.some((p) => p.bot); }, null, { timeout: 25000 });
    st = await A.online();
    ok('main room: the computer leaves when a second human arrives', !st.players.some((p) => p.bot) && st.players.length === 2, JSON.stringify(st.players.map((p) => p.name)));
    ok('main room: settings are fixed medium / 20 s', JSON.stringify(st.settings) === JSON.stringify({ size: 'medium', round: 20 }), JSON.stringify(st.settings));
    // watching: B joined mid-round or mid-match; wait until both are playing a round together
    await B.page.waitForFunction(() => { const s = window.__cc.online(); return s.view === 'play' && s.rs && s.rs.active.length === 2; }, null, { timeout: 40000 });
    await B.shot('main-6-second-human-playing');
    // reconnect inside 20 s: same seat, game goes on
    const seatBefore = (await B.online()).you; await B.cc('c.dropSocket()');
    await B.page.waitForFunction(() => document.querySelector('#conn') && !document.querySelector('#conn').hidden, null, { timeout: 5000 }).catch(() => {});
    await B.page.waitForFunction((n) => { const s = window.__cc.online(); return s.phase && s.you === n && document.querySelector('#conn').hidden; }, seatBefore, { timeout: 15000 });
    ok('reconnect: same seat after the connection dropped', (await B.online()).you === seatBefore, 'seat ' + seatBefore);
    const stA = await A.online(); ok('reconnect: the other player never lost the room', stA.players.length === 2 && stA.players.every((p) => p.name));
    // remembered name: reload goes straight to the menu
    await A.page.reload(); await A.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(500); await A.pressOnline();
    await A.waitDom('#choose-main', 10000);
    ok('names: remembered on the device (no name box after a reload)', (await A.online()).account === nameA);
    await A.close(); await B.close();
  }
  if (!want.length || want.includes('offline')) {
    // single-player and same-screen must keep working with no server connection at all
    for (const [label, opts, how] of [['computer', DESK, 'mouse'], ['phone', PHONE, 'touch']]) {
      const P = new Player(browser, 'off-' + label, opts, S.base); let sockets = 0;
      P.ctx = await browser.newContext(opts); P.page = await P.ctx.newPage(); P.page.on('websocket', () => sockets++); P.page.on('pageerror', (e) => P.errs.push(String(e)));
      await P.page.goto(S.base); await P.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(500);
      await P.shot('offline-1-title-' + label);
      const T = await P.cc('c.title()'); await P.tapRect(T.find((t) => t.btn.id === 'vs').r);
      await P.page.waitForFunction(() => window.__cc.scene() === 'play', null, { timeout: 10000 });
      for (let i = 0; i < 6; i++) { await P.arenaTap(100 + i * 150, 300 + i * 120); await sleep(200); }
      await P.cc('c.ff(6)'); await sleep(300);
      const counts = await P.cc('c.counts()');
      ok(`offline ${label}: PLAY THE COMPUTER runs the match locally (circles placed)`, counts.reduce((a, b) => a + b, 0) > 0, JSON.stringify(counts));
      await P.shot('offline-2-vs-computer-' + label);
      ok(`offline ${label}: no websocket was opened`, sockets === 0 && P.errs.length === 0, `sockets ${sockets} errs ${P.errs.join(' / ')}`);
      if (label === 'computer') {
        await P.page.keyboard.press('Escape'); await sleep(300);
        await P.page.keyboard.press('Digit2'); await P.page.waitForFunction(() => window.__cc.scene() === 'lobby');
        await P.page.keyboard.press('Space'); await P.page.keyboard.press('Enter'); await sleep(200); await P.page.keyboard.press('Space');
        await P.page.waitForFunction(() => window.__cc.scene() === 'count' || window.__cc.scene() === 'play', null, { timeout: 5000 });
        ok('offline computer: SAME SCREEN starts with two local players', true);
        await P.shot('offline-3-same-screen');
      }
      await P.close();
    }
  }
  if (!want.length || want.includes('desktop')) {
    const A = new Player(browser, 'computer', DESK, S.base), B = new Player(browser, 'phone', PHONE, S.base);
    await A.open(S.base);
    const link = await toLobbyAsHost(A, rname(), 'desktop');
    await joinByLink(B, link, rname());
    await A.page.waitForFunction(() => document.querySelectorAll('#lobby-players .pl').length === 2);
    await A.shot('desktop-4-lobby-two-players');
    const res = await playMatch([A, B], 'desktop');
    await A.shot('desktop-6-winner');
    check('computer+phone', [A, B], res);
    const g = await A.cc('c.geo()'); ok('computer: online board is the tall one, centred', g.tall && g.CW === 1080 && g.CH === 1920);
    await A.close(); await B.close();
  }
} finally {
  await browser.close(); S.stop();
}
const sc = summary(); fs.writeFileSync(OUT + 'results.json', JSON.stringify(sc, null, 1));
console.log(`\n${sc.filter((r) => r.pass).length}/${sc.length} checks passed`);
process.exit(failed() ? 1 : 0);
