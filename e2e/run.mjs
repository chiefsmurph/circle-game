// Browser tests: two phones by private link (plain + 120 ms latency with jitter) and a computer + a phone. Headless, muted.
// Usage: npm run build && node e2e/run.mjs [scenario...]   (scenarios: phones lag desktop)
import { launch, ok, failed, Player, playRound, sleep, startServer, OUT, summary } from './lib.mjs';
import fs from 'node:fs';
import { io as ioc } from 'socket.io-client';

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const DESK = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const want = process.argv.slice(2);
const rname = () => 'p' + Math.random().toString().replace(/[2-9]/g, (d) => 'bdghjkmn'[+d - 2]).replace('.', '0').slice(2, 8);

async function toLobbyAsHost(p, name, shots) {
  await p.pressBtn('friend');
  await p.waitDom('#name-input');
  if (shots) await p.shot(shots + '-1-name-box');
  await p.page.fill('#name-input', name); await p.page.click('#name-go');
  await p.waitDom('#share-btn');
  await p.page.waitForFunction(() => document.querySelector('#share-link').textContent.includes('?g='));
  if (shots) await p.shot(shots + '-3-share-link');
  await p.page.click('#lobby-settings .chip[data-v="5"]'); // these checks follow a whole best-of-5 match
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


// ---------- chat between games, take a break, recent winners (own servers: a long match end, short rounds) ----------
const PHONE_S = { ...PHONE, viewport: { width: 375, height: 620 } }, PHONE_XS = { ...PHONE, viewport: { width: 360, height: 640 } };
const CHAT_ENV = { CC_ROUND_SECONDS: '4', CC_LOBBY_MS: '2500', CC_REVEAL_MS: '2500', CC_MATCHEND_MS: '25000' };
async function sockPlayer(base, name) {
  const s = ioc(new URL(base).origin, { path: '/circleclash/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise((r) => s.once('connect', r));
  const fb = new Promise((r) => s.once('username-feedback', r)); s.emit('usernameSubmit', { username: name }); const f = await fb;
  if (f.res !== 'good') throw new Error('sock name ' + f.msg);
  await new Promise((r) => s.emit('play', { mode: 'main' }, r));
  return s;
}
async function joinMainBrowser(p, name) {
  await p.open(p.base); await p.pressOnline(); await p.waitDom('#name-input'); await p.page.fill('#name-input', name); await p.page.click('#name-go');
  await p.waitDom('#lobby-players');
}
/** the first player taps through the whole match; resolves when everybody's page shows the match end screen */
async function tapToMatchEnd(tapper, all) {
  const t0 = Date.now();
  while (Date.now() - t0 < 170000) {
    const st = await Promise.all(all.map((p) => p.online()));
    if (st.every((x) => x.view === 'matchEnd' && x.me)) return st;
    const me = st[all.indexOf(tapper)];
    if (me.view === 'play') await tapper.arenaTap(40 + Math.random() * 1000, 40 + Math.random() * 1500).catch(() => {});
    await sleep(150);
  }
  throw new Error('no match end');
}
function layoutChecks(tag, st) {
  const L = st.lay, nextTop = L.next ? L.next.top : L.dock?.top;
  ok(`${tag}: chat log + input are on screen`, !!L.docked && !!L.dock && L.dock.top >= 0 && L.dock.bottom <= L.vh && L.dock.left >= 0 && L.dock.right <= L.vw, JSON.stringify(L.dock));
  ok(`${tag}: names row (${st.me.active.length} players) ends above "next game in"`, L.namesBottom + 2 <= L.nextInTop, `names ${L.namesBottom.toFixed(0)} < ${L.nextInTop.toFixed(0)}`);
  ok(`${tag}: "next game in" is above the picker / chat`, L.nextInBottom <= nextTop, `${L.nextInBottom.toFixed(0)} <= ${nextTop?.toFixed(0)}`);
  ok(`${tag}: picker box sits above the chat and inside the screen`, !L.next || (L.next.bottom <= L.dock.top && L.next.top >= 0 && L.next.left >= 0 && L.next.right <= L.vw), JSON.stringify(L.next));
}
async function chatScenario() {
  let S = await startServer(5792, CHAT_ENV); const b = await launch(); const socks = [];
  try {
    // ---- six players, three phones (390x844, 375x620, 360x640) + three computers-free sockets; A taps and wins ----
    for (const n of ['sockone', 'socktwo', 'sockthree']) socks.push(await sockPlayer(S.base, n.slice(0, 4) + rname().slice(1, 6)));
    const A = new Player(b, 'A', PHONE, S.base), B = new Player(b, 'B', PHONE_S, S.base), C = new Player(b, 'C', PHONE_XS, S.base);
    const nA = rname(), nB = rname(), nC = rname();
    await joinMainBrowser(A, nA); await joinMainBrowser(B, nB); await joinMainBrowser(C, nC);
    ok('chat: main room has six people', (await A.online()).players.length === 6, JSON.stringify((await A.online()).players.map((p) => p.name)));
    const st = await tapToMatchEnd(A, [A, B, C]);
    await A.page.waitForSelector('#dock-input', { state: 'visible' });
    // chat: three people write, A types one through the box
    socks.forEach((sk, i) => sk.emit('chat', { msg: ['gg all', 'nice one ' + nA, 'rematch?'][i] }));
    await A.page.fill('#dock-input', 'thanks, that was fun'); await A.page.press('#dock-input', 'Enter');
    await sleep(500);
    for (const p of [A, B, C]) ok(`chat: ${p.label} sees the log on the match-end screen`, (await p.page.textContent('#dock-chat')).includes('rematch?') && (await p.page.textContent('#dock-chat')).includes('thanks, that was fun'));
    const sA = await A.online(), sB = await B.online(), sC = await C.online();
    layoutChecks('390x844 six players (winner)', sA); layoutChecks('375x620 six players', sB); layoutChecks('360x640 six players', sC);
    ok('chat: the winner (A) gets the picker, others see who is picking', (await A.page.isVisible('#next .chip[data-v="large"]')) && (await B.page.textContent('#next')).includes('is picking'));
    ok('chat: the dock chat is not shown twice (no side panel on a phone)', !(await A.page.isVisible('#side-right')));
    await A.shot('chat-6p-390x844-winner'); await B.shot('chat-6p-375x620'); await C.shot('chat-6p-360x640');
    // a re-render never wipes typing or focus: B types half a sentence, then the room changes twice (chat + the winner's settings)
    await B.page.click('#dock-input'); await B.page.keyboard.type('half a sen');
    socks[0].emit('chat', { msg: 'interrupting you' }); await A.page.click('#next .chip[data-v="large"]'); await sleep(150); socks[1].emit('chat', { msg: 'and again' }); await A.page.click('#next .chip[data-v="fast"]'); await sleep(500);
    const b2 = await B.online();
    ok('chat: typed text and focus survive re-renders', b2.dockValue === 'half a sen' && b2.chatFocus, `value=${b2.dockValue} focus=${b2.chatFocus}`);
    await B.page.fill('#dock-input', '');
    // keyboard: a shorter window (Android-style resize): the chat input stays on screen
    await B.page.setViewportSize({ width: 375, height: 330 }); await sleep(400);
    const kb = await B.page.evaluate(() => { const r = document.querySelector('#dock-input').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; });
    ok('chat: with the keyboard up (short window) the input is still visible', kb.top >= 0 && kb.bottom <= kb.vh, JSON.stringify(kb));
    await B.page.setViewportSize({ width: 375, height: 620 }); await sleep(400);
    // ---- take a break ----
    await C.page.click('#dock-break'); await C.page.waitForSelector('#break-btn', { state: 'visible' });
    await C.page.waitForFunction(() => document.querySelector('#break-btn').textContent === "I'M BACK");
    await sleep(300);
    ok('break: C sees the lobby-style screen with I\'M BACK, the player list and chat', (await C.page.isVisible('#lobby-players')) && (await C.page.isVisible('#lobby-chat')) && (await C.page.textContent('#lobby-players')).includes('on a break'));
    ok('break: others see C tagged on a break, and chat says so', (await A.online()).players.length === 6 && (await A.page.textContent('#dock-chat')).includes('is taking a break'));
    await C.shot('chat-break-screen');
    const seenBreak = await A.page.evaluate(() => window.__cc.online().players.length);
    ok('break: the seat is kept', seenBreak === 6);
    await C.page.click('#break-btn'); await C.page.waitForSelector('#dock-input', { state: 'visible' });
    ok('break: I\'M BACK returns to the match-end screen with chat', (await C.online()).view === 'matchEnd');
    // ---- recent winners board (the winner of this match is in it) ----
    const W = new Player(b, 'board', PHONE, S.base); await W.open(S.base); await W.shot('chat-title-phone');
    await W.pressBtn('scores'); await W.waitDom('#hs-body');
    await W.page.waitForFunction(() => document.querySelectorAll('#hs-body tr').length >= 2, null, { timeout: 8000 });
    const tabs = await W.page.$$eval('#scr-hs .chip', (e) => e.map((x) => x.textContent));
    ok('board: tabs are LAST HOUR, 24 HOURS, 7 DAYS, 30 DAYS then OVERALL', JSON.stringify(tabs) === JSON.stringify(['LAST HOUR', '24 HOURS', '7 DAYS', '30 DAYS', 'OVERALL']), tabs.join('|'));
    ok('board: 24 HOURS is the default tab and lists the match winner', (await W.page.getAttribute('#scr-hs .chip.on', 'data-tab')) === 'day' && (await W.page.textContent('#hs-body')).includes(nA), await W.page.textContent('#hs-body'));
    await W.shot('chat-board-rows');
    await W.page.click('#hs-close'); await sleep(200);
    ok('board: CLOSE returns to the title', (await W.cc('c.scene()')) === 'title' && !(await W.page.isVisible('#scr-hs')));
    const WD = new Player(b, 'boardd', DESK, S.base); await WD.open(S.base); await WD.shot('chat-title-desktop'); await WD.close();
    ok('board: no page errors', [A, B, C, W].every((p) => p.errs.length === 0), [A, B, C, W].flatMap((p) => p.errs).slice(0, 3).join(' / '));
    for (const p of [A, B, C, W]) await p.close(); socks.forEach((x) => x.close());
    ok('chat: before the room reset every phone showed the same winner', st.every((x) => JSON.stringify(x.me.winners) === JSON.stringify(st[0].me.winners)));
  } finally { await b.close(); S.stop(); }

  // ---- three people, the winner on the smallest-height phone ----
  S = await startServer(5793, CHAT_ENV); const b2 = await launch();
  try {
    const A = new Player(b2, 'A3', PHONE_S, S.base), B = new Player(b2, 'B3', PHONE, S.base), C = new Player(b2, 'C3', PHONE_XS, S.base);
    await joinMainBrowser(A, rname()); await joinMainBrowser(B, rname()); await joinMainBrowser(C, rname());
    // ---- mute button: during a round, on every phone size ----
    for (const p of [A, B, C]) await p.page.waitForFunction(() => { const o = window.__cc.online(); return o.view === 'play' && o.tick > 90; }, null, { timeout: 60000 });
    for (const p of [A, B, C]) {
      const g = await p.page.evaluate(() => { const gg = window.__cc.geo(), cr = window.__cc.canvas.getBoundingClientRect(), m = document.querySelector('#mute').getBoundingClientRect(), k = cr.width / gg.CW;
        return { m: { l: m.left, t: m.top, r: m.right, b: m.bottom, w: m.width, h: m.height }, timerR: cr.left + (gg.ax + gg.bw - 150) * k, timerT: cr.top + 14 * k, boardTop: cr.top + gg.ay * k, vw: innerWidth }; });
      ok(`mute (${p.label}): at least 44x44, inside the screen, clear of the timer`, g.m.w >= 44 && g.m.h >= 44 && g.m.r <= g.vw && (g.m.l >= g.timerR - 1 || g.m.b <= g.timerT), JSON.stringify(g));
    }
    const gh0 = (await A.online()).ghosts;
    await A.page.touchscreen.tap(...(await A.page.evaluate(() => { const r = document.querySelector('#mute').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })));
    await sleep(200);
    ok('mute: a tap on it mutes and drops no circle', (await A.page.getAttribute('#mute', 'aria-pressed')) === 'true' && (await A.online()).ghosts <= gh0 && (await A.page.evaluate(() => window.__cc.online().ghosts)) === gh0, 'ghosts ' + gh0);
    await A.shot('chat-round-mute-muted'); await B.shot('chat-round-mute-375x620'); await C.shot('chat-round-mute-360x640');
    await C.page.reload(); await C.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(400);
    ok('mute: remembered on the device (A muted it, same browser profile storage is per context: C starts unmuted)', (await C.page.getAttribute('#mute', 'aria-pressed')) === 'false');
    await C.page.click('#mute'); await C.page.reload(); await C.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(400);
    ok('mute: remembered after a reload', (await C.page.getAttribute('#mute', 'aria-pressed')) === 'true' && (await C.page.evaluate(() => localStorage.getItem('cc.muted'))) === '1');
    await C.page.keyboard.press('KeyM'); await sleep(150);
    ok('mute: the M key stays in step with the button', (await C.page.getAttribute('#mute', 'aria-pressed')) === 'false');
    await C.pressOnline(); await C.page.waitForFunction(() => window.__cc.online().code);
    const st = await tapToMatchEnd(A, [A, B, C]); await A.page.waitForSelector('#dock-input', { state: 'visible' });
    await A.page.fill('#dock-input', 'good game everybody'); await A.page.press('#dock-input', 'Enter'); await sleep(400);
    const sA = await A.online(), sB = await B.online(); layoutChecks('375x620 three players (winner)', sA); layoutChecks('390x844 three players', sB);
    await A.shot('chat-3p-375x620-winner'); await B.shot('chat-3p-390x844');
    ok('chat: the match end screen now lasts 25 s', st[0].me.nextIn === 25000, String(st[0].me.nextIn));
    for (const p of [A, B, C]) await p.close();
  } finally { await b2.close(); S.stop(); }

  // ---- the computer wins: nobody is the picker ----
  S = await startServer(5794, CHAT_ENV); const b3 = await launch();
  try {
    const A = new Player(b3, 'solo', PHONE_XS, S.base); await joinMainBrowser(A, rname());
    const t0 = Date.now(); let st;
    while (Date.now() - t0 < 170000) { st = await A.online(); if (st.view === 'matchEnd' && st.me) break; await sleep(300); }
    await A.page.waitForSelector('#dock-input', { state: 'visible' }); await A.page.fill('#dock-input', 'the computer got me'); await A.page.press('#dock-input', 'Enter'); await sleep(400);
    st = await A.online(); layoutChecks('360x640 computer won', st);
    ok('chat: nobody picks when the computer won', st.me.winners.length === 1 && st.players.find((p) => p.seat === st.me.winners[0])?.bot && !(await A.page.isVisible('#next')), JSON.stringify(st.me.winners));
    await A.shot('chat-computer-won-360x640'); await A.close();
  } finally { await b3.close(); S.stop(); }

  // ---- an empty board ----
  S = await startServer(5795, CHAT_ENV); const b4 = await launch();
  try {
    const W = new Player(b4, 'empty', PHONE, S.base); await W.open(S.base); await W.pressBtn('scores'); await W.waitDom('#hs-empty');
    ok('board: an empty window says "nobody yet. go win one."', (await W.page.textContent('#hs-empty')) === 'nobody yet. go win one.');
    await W.page.click('#scr-hs .chip[data-tab="hour"]'); await W.page.waitForSelector('#hs-empty', { state: 'visible' });
    await W.shot('chat-board-empty'); await W.close();
  } finally { await b4.close(); S.stop(); }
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
    ok('lag: measured round trip is about 240 ms (120 each way)', st.rtt > 140 && st.rtt < 400, String(st.rtt));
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
    await A.waitDom('#lobby-players');
    await A.page.waitForFunction(() => [...document.querySelectorAll('#lobby-players .pl')].some((r) => r.textContent.includes('COMPUTER')), null, { timeout: 8000 });
    let st = await A.online();
    ok('main room: a computer (original name COMPUTER) joins a lone human', st.players.some((p) => p.bot && p.name === 'COMPUTER') && st.code === 'main-1', JSON.stringify(st.players));
    ok('main room: settings are start at medium / medium / 15 s', JSON.stringify(st.settings) === JSON.stringify({ size: 'medium', speed: 'medium', round: 15, best: 1 }), JSON.stringify(st.settings));
    await A.shot('main-4-lobby-waiting-with-computer');
    await A.page.waitForFunction(() => window.__cc.online().view === 'play', null, { timeout: 15000 });
    for (let i = 0; i < 14; i++) { await A.arenaTap(60 + Math.random() * 960, 60 + Math.random() * 1460); await sleep(250); }
    await A.shot('main-5-mid-round-vs-computer');
    await B.open(S.base); const nameB = rname(); await B.pressOnline(); await B.waitDom('#name-input'); await B.page.fill('#name-input', nameB); await B.page.click('#name-go');
    await A.page.waitForFunction(() => { const s = window.__cc.online(); return s.players.length === 4 && s.players.filter((p) => p.bot).length === 2; }, null, { timeout: 25000 });
    st = await A.online();
    ok('main room: two people get two computers (four on the board)', st.players.filter((p) => p.bot).length === 2 && st.players.length === 4, JSON.stringify(st.players.map((p) => p.name)));
    // watching: B joined mid-round or mid-match; wait until both are playing a round together
    await B.page.waitForFunction(() => { const s = window.__cc.online(); return s.view === 'play' && s.rs && s.rs.active.length === 4; }, null, { timeout: 40000 });
    await B.shot('main-6-second-human-playing');
    // reconnect inside 20 s: same seat, game goes on
    const seatBefore = (await B.online()).you; await B.cc('c.dropSocket()');
    await B.page.waitForFunction(() => document.querySelector('#conn') && !document.querySelector('#conn').hidden, null, { timeout: 5000 }).catch(() => {});
    await B.page.waitForFunction((n) => { const s = window.__cc.online(); return s.phase && s.you === n && document.querySelector('#conn').hidden; }, seatBefore, { timeout: 15000 });
    ok('reconnect: same seat after the connection dropped', (await B.online()).you === seatBefore, 'seat ' + seatBefore);
    const stA = await A.online(); ok('reconnect: the other player never lost the room', stA.players.length === 4 && stA.players.every((p) => p.name));
    // remembered name: reload goes straight into the room
    await A.page.reload(); await A.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(500); await A.pressOnline();
    await A.page.waitForFunction(() => window.__cc.online().account && window.__cc.online().code === 'main-1', null, { timeout: 10000 });
    ok('names: remembered on the device (no name box after a reload)', (await A.online()).account === nameA);
    await A.close(); await B.close();
  }
  if (!want.length || want.includes('hold')) {
    // a brand-new person holds down and drags: about 4 circles a second, tips in the first match only
    for (const [label, opts] of [['phone', PHONE], ['computer', DESK]]) {
      const P = new Player(browser, 'hold-' + label, opts, S.base); await P.open(); let taps = 0; 
      const sent = (f) => { if (String(f.payload).includes('["tap"')) taps++; }; P.page.on('websocket', (w) => w.on('framesent', sent));
      await P.pressOnline(); await P.waitDom('#name-input'); await P.page.fill('#name-input', rname()); await P.page.click('#name-go');
      await P.page.waitForFunction(() => window.__cc.online().view === 'count', null, { timeout: 20000 }); await sleep(500); await P.shot('tip-1-count-' + label);
      const g = await P.cc('c.geo()'), at = (x, y) => P.canvasPt(g.ax + x * g.s, g.ay + y * g.s);
      await P.page.waitForFunction(() => window.__cc.online().view === 'play', null, { timeout: 15000 });
      let p = await at(200, 300); await P.page.mouse.move(p.x, p.y); await P.page.mouse.down(); const t0 = Date.now();
      for (let i = 0; i < 20; i++) { p = await at(200 + i * 30, 300 + i * 50); await P.page.mouse.move(p.x, p.y); await sleep(100); if (i === 10) await P.shot('hold-' + label); }
      await sleep(1000); await P.page.waitForFunction(() => window.__cc.online().tip >= 0, null, { timeout: 4000 }).catch(() => {}); const sT = await P.online(), tip = sT.tip, lead = sT.counts[sT.you] >= Math.max(...sT.counts) - sT.cells * 0.02; await P.shot('tip-2-cover-' + label); const n = taps, sec = (Date.now() - t0) / 1000; await P.page.mouse.up(); await sleep(700); const after = taps;
      ok(`hold (${label}): holding unloads the stack, then keeps going as circles refill`, n >= 5 && n / sec < 5.5, `${n} in ${sec.toFixed(1)} s`);
      ok(`hold (${label}): letting go stops it`, after - n <= 1, `${after - n} more`);
      ok(`tips (${label}): says whose circles to cover when somebody is ahead`, tip >= 0 || lead, 'seat ' + tip + (lead ? ' (this player leads)' : ''));
      await P.page.waitForFunction(() => window.__cc.online().view === 'matchEnd', null, { timeout: 120000 });
      ok(`tips (${label}): counted, so they stop after 3 games`, (await P.page.evaluate(() => localStorage.getItem('cc.tipGames'))) === '1');
      const id1 = (await P.online()).rs.id; // the next game: a new, empty board, same picture as the server
      await P.page.waitForFunction((id) => { const s = window.__cc.online(); return s.view === 'play' && s.rs.id !== id; }, id1, { timeout: 30000 });
      const fresh = await P.online(); ok(`next game (${label}): starts on an empty board within seconds`, fresh.tick < 60, `tick ${fresh.tick}`);
      const t1 = Date.now(); while (Date.now() - t1 < 40000) { const s = await P.online(); if (s.view === 'matchEnd' && s.rs.id !== id1) break; if (s.view === 'play' && s.stack >= 1) await P.arenaTap(60 + Math.random() * 960, 60 + Math.random() * 1460).catch(() => {}); await sleep(120); }
      const done = await P.online(); ok(`next game (${label}): the board matches the server`, done.view === 'matchEnd' && done.desync === 0, `off by ${done.desync}`);
      ok(`brag (${label}): the "beat me" button shows only to the winner`, done.brag === (done.me.winners.length === 1 && done.me.winners[0] === done.you), `${done.brag} winners ${done.me.winners} me ${done.you}`); await P.shot('game-over-' + label);
      ok(`hold (${label}): no page errors`, P.errs.length === 0, P.errs.join(' | ')); await P.close();
    }
  }
  if (!want.length || want.includes('offline')) {
    // single-player and same-screen must keep working with no server connection at all
    for (const [label, opts, how] of [['computer', DESK, 'mouse'], ['phone', PHONE, 'touch']]) {
      const P = new Player(browser, 'off-' + label, opts, S.base); let sockets = 0;
      P.ctx = await browser.newContext(opts); P.page = await P.ctx.newPage(); P.page.on('websocket', () => sockets++); P.page.on('pageerror', (e) => P.errs.push(String(e)));
      await P.page.goto(S.base); await P.page.waitForFunction(() => window.__cc && window.__cc.ready); await sleep(500);
      await P.shot('offline-1-title-' + label);
      await P.cc('c.solo()');
      await P.page.waitForFunction(() => window.__cc.scene() === 'play', null, { timeout: 10000 });
      for (let i = 0; i < 6; i++) { await P.arenaTap(100 + i * 150, 300 + i * 120); await sleep(200); }
      await P.cc('c.ff(6)'); await sleep(300);
      const counts = await P.cc('c.counts()');
      ok(`offline ${label}: a solo match runs locally (circles placed)`, counts.reduce((a, b) => a + b, 0) > 0, JSON.stringify(counts));
      await P.shot('offline-2-vs-computer-' + label);
      ok(`offline ${label}: no websocket was opened`, sockets === 0 && P.errs.length === 0, `sockets ${sockets} errs ${P.errs.join(' / ')}`);
      if (label === 'computer') {
        await P.page.keyboard.press('Escape'); await sleep(300);
        await P.page.keyboard.press('Digit3'); await P.page.waitForFunction(() => window.__cc.scene() === 'lobby');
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
  if (!want.length || want.includes('chat')) await chatScenario();
} finally {
  await browser.close(); S.stop();
}
const sc = summary(); fs.writeFileSync(OUT + 'results.json', JSON.stringify(sc, null, 1));
console.log(`\n${sc.filter((r) => r.pass).length}/${sc.length} checks passed`);
process.exit(failed() ? 1 : 0);
