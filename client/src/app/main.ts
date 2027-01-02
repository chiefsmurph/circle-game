import { Bot, botStep, createBot, Difficulty } from '../../../shared/engine/bot';
import { DT, MAX_PLAYERS, MAX_ROUNDS, Orient, ROUND_OPTIONS, SIZES, Size, sizeRadius, TICK_RATE } from '../../../shared/engine/config';
import { createGame, Game, GameEvent, paint, PlayerInput, shownPct, step } from '../../../shared/engine/game';
import { Match, matchOver, matchWinner, newMatch, recordRound } from '../../../shared/engine/match';
import { mulberry32 } from '../../../shared/engine/rng';
import { partyTime } from './party';
import { startStats } from './stats';
import { DEFAULT_SETTINGS, Settings } from '../../../shared/engine/settings';
import { Audio_ } from './audio';
import { Fx } from './fx';
import { geo, Input, setGeo, Source } from './input';
import { COLORS, drawSymbol, NAMES } from './palette';
import { Cursor, FONT, Renderer, YELLOW } from './render';
import { Online } from './online';
import { parseBeat } from './beat';
import { noBounce } from './nobounce';
import { carry, HUB, loadAccount, settleAddress } from './net';
noBounce();
settleAddress();

const qs = new URLSearchParams(location.search);
const rnd = mulberry32((Date.now() & 0xffffff) | 1);
const loadImg = (src: string) => new Promise<HTMLImageElement>((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(i); i.src = src; });

const canvas = document.getElementById('c') as HTMLCanvasElement;
/** letterbox the canvas inside the screen minus the safe areas (notch, home bar); never changes the board shape mid-round */
function fit() {
  const cs = getComputedStyle(document.body), px = (v: string) => parseFloat(v) || 0;
  const w = innerWidth - px(cs.paddingLeft) - px(cs.paddingRight), h = innerHeight - px(cs.paddingTop) - px(cs.paddingBottom);
  const s = Math.min(w / geo.CW, h / geo.CH); canvas.style.width = geo.CW * s + 'px'; canvas.style.height = geo.CH * s + 'px';
}
const pickOrient = (): Orient => { if (onlineOn) return 'tall'; const o = qs.get('orient'); return o === 'tall' || o === 'wide' ? o : innerHeight > innerWidth ? 'tall' : 'wide'; };
const touchDev = () => (input && input.touch) || matchMedia('(pointer: coarse)').matches;
/** switch board shape (only between games) */
function applyLayout() {
  const o = pickOrient(); if (o === geo.orient && R) return;
  setGeo(o); if (R) { R.setLayout(); makeBackdrop(); } fit();
}
addEventListener('resize', () => { if (scene === 'title' || scene === 'lobby') applyLayout(); fit(); });
addEventListener('orientationchange', () => setTimeout(() => { if (scene === 'title' || scene === 'lobby') applyLayout(); fit(); }, 200));
fit();

type Scene = 'title' | 'lobby' | 'count' | 'play' | 'timeup' | 'reveal' | 'matchEnd' | 'online';
interface Player { src: Source | null; bot: Bot | null; idx: number }

// one plain settings object: always starts medium / 20 s / classic; changed only between games
const S: Settings = { ...DEFAULT_SETTINGS };
if (qs.get('size') && SIZES.includes(qs.get('size') as Size)) S.size = qs.get('size') as Size;
if (qs.get('round')) S.round = +qs.get('round')!;
if (qs.get('mode') === 'grow') S.mode = 'grow';
let M: Settings = { ...S }; // snapshot used by the match in progress (keeps a match fair)
let kind: 'vs' | 'local' = 'vs';

let onlineOn = false; // online games always use the tall board
let online: Online;
let R: Renderer, input: Input; const audio = new Audio_(), fx = new Fx();
/** round mute button (phones have no M key): remembered on the device, in step with the M key */
const muteBtn = document.createElement('button');
(() => {
  muteBtn.id = 'mute'; muteBtn.type = 'button'; muteBtn.hidden = true;
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '24'); svg.setAttribute('height', '24');
  const mk = (tag: string, a: Record<string, string>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); svg.appendChild(e); return e; };
  mk('path', { d: 'M3 9v6h4l5 4V5L7 9z', fill: 'currentColor' });
  const waves = mk('path', { d: 'M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' });
  const slash = mk('path', { d: 'M15 9l6 6M21 9l-6 6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round' });
  muteBtn.appendChild(svg);
  const sync = () => { const m = audio.muted; waves.setAttribute('visibility', m ? 'hidden' : 'visible'); slash.setAttribute('visibility', m ? 'visible' : 'hidden'); muteBtn.classList.toggle('off', m); muteBtn.setAttribute('aria-pressed', String(m)); muteBtn.setAttribute('aria-label', m ? 'sound is off, tap to turn sound on' : 'sound is on, tap to mute'); };
  audio.onMute.push(sync); sync();
  muteBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  muteBtn.onclick = (e) => { e.stopPropagation(); audio.init(); audio.toggleMute(); };
  document.getElementById('ui')!.appendChild(muteBtn);
})();
let seats: Source[] = [];
let scene: Scene = 'title', sceneT = 0, time = 0;
let players: Player[] = [], game: Game = createGame({ players: 2 }), match: Match = newMatch(2), back: Game;
let shown: number[] = [], roundWinners: number[] = [], matchWin: number[] = [];
let lastSec = 99;
const stress = qs.get('stress') === '1'; // perf test: every player spams circles (thousands per round)
const stressSt: { t: number; k: number }[] = [];
function stressInput(i: number): PlayerInput {
  const st = (stressSt[i] ??= { t: 0, k: 0 }); st.t++;
  if (game.mode === 'classic') return { x: rnd() * game.w, y: rnd() * game.h, hold: st.t % 4 === 0 };
  const len = [3, 8, 20, 3][st.k % 4];
  if (st.t > len + 1) { st.t = 0; st.k++; }
  return { x: rnd() * game.w, y: rnd() * game.h, hold: st.t <= len && st.t > 0 };
}
const auto = qs.get('auto'); // e.g. ?auto=4:hard -> bots only (used by the playtest script)

// ---------- helpers ----------
function setScene(s: Scene) { scene = s; sceneT = 0; }
function hit(x: number, y: number, w: number, h: number) { return !touchDev() && input.cx >= x && input.cx <= x + w && input.cy >= y && input.cy <= y + h; }
function clicked(x: number, y: number, w: number, h: number) { return input.clicks.some((c) => c.x >= x && c.x <= x + w && c.y >= y && c.y <= y + h); }
const nameOf = (i: number) => NAMES[i];
const totalCells = () => game.cells;

/** still, dim backdrop for the menus (no motion) */
function makeBackdrop() {
  const g = createGame({ players: 6, orient: geo.orient }); const r = mulberry32(7);
  for (let i = 0; i < 34; i++) { const o = (r() * 6) | 0, x = r() * g.w, y = r() * g.h, rad = sizeRadius('medium'); paint(g, o, x, y, rad); g.placed.push({ owner: o, x, y, r: rad, tick: 0 }); }
  g.over = true; back = g; R.clearTerr();
}

function startOnline(want: 'main' | 'friend' | 'code', code?: string) {
  audio.ui(); onlineOn = true; setScene('online'); applyLayout(); online.open(want, code);
}
function startVs(src: Source) { kind = 'vs'; seats = [src]; audio.ui(); startMatch(); }
function toLocal() { kind = 'local'; seats = []; audio.ui(); setScene('lobby'); }

function startMatch() {
  applyLayout(); // the board shape is chosen here and stays for the whole match
  M = { ...S };
  players = [];
  seats.forEach((s, i) => players.push({ src: s, bot: null, idx: i }));
  if (kind === 'vs') for (let b = 0; b < M.bots; b++) { const idx = players.length; players.push({ src: null, bot: createBot(idx, M.diff, rnd, geo.aw, geo.ah), idx }); }
  match = newMatch(players.length); startRound();
}
function startRound() {
  game = createGame({ players: players.length, mode: M.mode, size: M.size, speed: M.speed, twist: M.mode === 'grow', roundTicks: M.round * TICK_RATE, orient: geo.orient });
  R.clearTerr(); fx.particles.length = 0; fx.rings.length = 0; fx.floaters.length = 0;
  for (const p of players) if (p.bot) p.bot = createBot(p.idx, p.bot.diff, rnd, game.w, game.h);
  shown = Array(players.length).fill(0); lastSec = 99;
  audio.music('none'); setScene('count');
}
function cursors(): Cursor[] {
  const out: Cursor[] = [];
  for (const p of players) {
    if (p.src && p.src.id === 'mouse' && touchDev()) continue; // no pointer dot on a phone
    if (p.src) out.push({ i: p.idx, x: p.src.x, y: p.src.y, hold: !!game.growing[p.idx], bot: false, kind: p.src.id === 'mouse' ? 'dot' : 'cross' });
    else if (game.mode === 'grow') out.push({ i: p.idx, x: p.bot!.x, y: p.bot!.y, hold: !!game.growing[p.idx], bot: true, kind: 'cross' }); // classic bots show no cursor
  }
  return out;
}
function handleEvents(evs: GameEvent[]) {
  for (const e of evs) {
    fx.onEvent(e, game.maxR, game.mode === 'classic');
    if (e.type === 'start') audio.growStart(e.p);
    else if (e.type === 'place') { audio.growStop(e.p); audio.place(game.mode === 'classic' ? 0.3 + 0.7 * rnd() : (e.r - game.startR) / (game.maxR - game.startR)); }
    else if (e.type === 'pop') { audio.growStop(e.a); audio.growStop(e.b); audio.pop(); }
  }
}

// ---------- end-of-match settings row (mouse friendly) ----------
interface Chip { key: keyof Settings; value: string | number; label: string; x: number; y: number; w: number; h: number }
interface Layout { chips: Chip[]; labels: { text: string; x: number; y: number }[]; play: number[]; grow: number[] }
function layout(): Layout {
  const groups: { key: keyof Settings; label: string; opts: [string | number, string][]; w: number }[] = [
    { key: 'size', label: 'CIRCLE SIZE', opts: [['small', 'SMALL'], ['medium', 'MEDIUM'], ['large', 'LARGE']], w: kind === 'vs' ? 110 : 142 },
    { key: 'speed', label: 'SPEED', opts: [['slow', 'SLOW'], ['medium', 'MEDIUM'], ['fast', 'FAST']], w: kind === 'vs' ? 110 : 142 },
    { key: 'round', label: 'ROUND TIME', opts: ROUND_OPTIONS.map((r) => [r, r + 's'] as [number, string]), w: 96 },
  ];
  if (kind === 'vs') {
    groups.push({ key: 'diff', label: 'COMPUTER', opts: [['easy', 'EASY'], ['medium', 'MEDIUM'], ['hard', 'HARD']], w: 110 });
    groups.push({ key: 'bots', label: 'BOTS', opts: [[1, '1'], [2, '2'], [3, '3']], w: 74 });
  }
  const chips: Chip[] = [], labels: Layout['labels'] = [];
  if (geo.tall) { // rows: label, then three big chips across the full width; every group on its own row
    const n = players.length || 2, avRows = Math.ceil(n / 4), top = 380 + avRows * 250 + 50;
    const cw = 320, gap = 20, x0 = (geo.CW - (3 * cw + 2 * gap)) / 2, h = 136, pitch = 200;
    groups.forEach((g, gi) => {
      const y = top + 54 + gi * pitch;
      labels.push({ text: g.label, x: geo.CW / 2, y: y - 26 + 0 });
      g.opts.forEach(([v, l], k) => chips.push({ key: g.key, value: v, label: l, x: x0 + k * (cw + gap), y, w: cw, h }));
    });
    const gy = top + 54 + groups.length * pitch - 4;
    return { chips, labels, play: [70, geo.CH - 90 - 190, 940, 190], grow: [70, Math.min(gy, geo.CH - 90 - 190 - 150), 940, 136] };
  }
  const gap = 8, gg = 56, h = 58;
  const widths = groups.map((g) => g.opts.length * g.w + (g.opts.length - 1) * gap);
  const total = widths.reduce((a, b) => a + b, 0) + gg * (groups.length - 1);
  let x = geo.ax + geo.bw / 2 - total / 2;
  groups.forEach((g, gi) => {
    labels.push({ text: g.label, x: x + widths[gi] / 2, y: 624 });
    g.opts.forEach(([v, l], k) => chips.push({ key: g.key, value: v, label: l, x: x + k * (g.w + gap), y: 648, w: g.w, h }));
    x += widths[gi] + gg;
  });
  return { chips, labels, play: [960 - 380, 790, 760, 110], grow: [960 - 200, 722, 400, 46] };
}
/** Title buttons, in order (John 12/31: push everybody into the one big room). PLAY = the main room, where a computer fills in, so nobody
 *  waits and nothing says it is empty. SAME SCREEN needs one pointer per player, so it is hidden on a phone. */
const SHOW_GAMES = 20; // a small number makes the game look empty, so it stays hidden until there are this many
let gamesDay = 0; // games played in the last 24 hours
let playingNow = 0; // people in the main room, asked every few seconds while the title is showing
async function askPlaying() {
  if (scene !== 'title' || document.hidden) return;
  try { const j = await (await fetch('online', { cache: 'no-store' })).json() as { playing?: unknown; games24h?: unknown }; gamesDay = typeof j.games24h === 'number' ? Math.floor(j.games24h) : 0; playingNow = typeof j.playing === 'number' && j.playing > 0 ? Math.floor(j.playing) : 0; } catch { playingNow = 0; }
}
/** the home of all the games; the saved name goes along */
const toMore = () => { location.href = carry(HUB, loadAccount()); };
type Btn = { id: 'online' | 'friend' | 'lo' | 'scores' | 'more'; label: string; sub: string };
function titleButtons(): Btn[] {
  const b: Btn[] = [{ id: 'online', label: 'PLAY', sub: playingNow > 0 ? `${playingNow} playing now` : gamesDay >= SHOW_GAMES ? `${gamesDay} games in the last 24 hours` : 'one big room, jump right in' }, { id: 'friend', label: 'PLAY A FRIEND', sub: 'send them a link' }];
  if (!touchDev()) b.push({ id: 'lo', label: 'SAME SCREEN', sub: '2 to 8 friends, one computer' });
  b.push({ id: 'scores', label: 'HIGH SCORES', sub: '' }); // smaller third button, no name needed
  b.push({ id: 'more', label: 'MORE GAMES >', sub: '' });
  return b;
}
function titleRects(): { btn: Btn; r: number[] }[] {
  const all = titleButtons(), small = (b: Btn) => b.id === 'scores' || b.id === 'more', bs = all.filter((b) => !small(b)), sc = all.filter(small), k = bs.length;
  if (!geo.tall) {
    const w = k === 3 ? 520 : 600, gap = 40, x0 = geo.CW / 2 - (k * w + (k - 1) * gap) / 2;
    return [...bs.map((btn, i) => ({ btn, r: [x0 + i * (w + gap), 650, w, 100] })), ...sc.map((btn, i) => ({ btn, r: [geo.CW / 2 - 360 + i * 380, 766, 340, 54] }))];
  }
  const h = k === 1 ? 200 : k === 2 ? 170 : 140, gap = k === 3 ? 30 : 40, y0 = 1010;
  return [...bs.map((btn, i) => ({ btn, r: [70, y0 + i * (h + gap), 940, h] })), ...sc.map((btn, i) => ({ btn, r: [70 + i * 485, y0 + k * (h + gap), 455, 100] }))];
}
const goRect = () => (geo.tall ? [240, 1490, 600, 190] : [740, 760, 440, 100]);
/** word-wrap onto lines of at most n characters */
function wrap(t: string, n: number): string[] {
  const out: string[] = []; let line = '';
  for (const w of t.split(' ')) { if (line && (line + ' ' + w).length > n) { out.push(line); line = w; } else line = line ? line + ' ' + w : w; }
  if (line) out.push(line); return out;
}

// ---------- update (fixed 60 Hz) ----------
function update() {
  muteBtn.hidden = !(scene === 'title' || scene === 'online');
  time += DT; sceneT += DT;
  input.poll(DT); fx.update(DT);
  if ((scene !== 'play' || game.mode !== 'classic') && scene !== 'online') input.flush();
  if (input.keyEdges.includes('KeyM')) audio.toggleMute();
  if (input.keyEdges.includes('KeyF')) { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.(); }
  if (input.keyEdges.length || input.clicks.length || input.all().some((s) => s.pressed)) { const first = !audio.ctx; audio.init(); if (first && (scene === 'title' || scene === 'lobby')) audio.music('lobby'); }
  if (input.keyEdges.includes('Escape') && scene !== 'title') { if (scene === 'online') online.escape(); else backToTitle(); input.endFrame(); return; }
  const nonMousePress = () => input.all().some((s) => s.pressed && s !== input.mouse) || input.keyEdges.includes('KeyR');

  switch (scene) {
    case 'title': {
      const T = titleRects(), tapped = (id: Btn['id']) => T.some((t) => t.btn.id === id && clicked(t.r[0], t.r[1], t.r[2], t.r[3])), key = (k: string) => input.keyEdges.includes(k);
      if (online.scoresOpen()) break; // the high scores list is on top of the title
      if (tapped('scores') || (key('Digit4') && !touchDev())) { audio.ui(); online.openScores(); }
      else if (tapped('more')) { audio.ui(); toMore(); }
      else if (tapped('friend') || key('Digit2')) startOnline('friend');
      else if (tapped('lo') || (key('Digit3') && !touchDev())) toLocal();
      else if (tapped('online') || key('Digit1') || key('Enter') || key('Space') || input.all().some((s) => s.pressed && s.id.startsWith('pad'))) startOnline('main');
      break;
    }
    case 'lobby': lobbyUpdate(); break;
    case 'online': online.update(DT); break;
    case 'count': {
      for (const p of players) if (p.src) input.take(p.src); // move cursors, ignore holds
      if (sceneT >= 3.0) { setScene('play'); audio.music('round', M.round, M.speed); audio.beep(true); }
      else { const k = Math.floor(sceneT / 0.9); if (k !== Math.floor((sceneT - DT) / 0.9)) audio.beep(false); }
      break;
    }
    case 'play': {
      if (game.mode === 'classic') input.repeat(DT);
      const ins: PlayerInput[] = stress ? players.map((p) => stressInput(p.idx)) : players.map((p) => (p.src ? input.take(p.src, game.mode === 'classic') : botStep(p.bot!, game, DT)));
      handleEvents(step(game, ins));
      for (let i = 0; i < game.n; i++) { const gr = game.growing[i]; if (gr) audio.growUpdate(i, (gr.r - game.startR) / (game.maxR - game.startR)); }
      const left = (game.roundTicks - game.tick) * DT, sec = Math.ceil(left - 1e-6);
      if (sec !== lastSec) { lastSec = sec; if (sec <= 5 && sec > 0) { audio.heart(); audio.beep(false); fx.shake = Math.max(fx.shake, 4 + (5 - sec)); } }
      tickShown();
      if (game.over) { audio.music('none'); audio.timeUp(); fx.shake = 12; fx.flash = 0.5; for (let i = 0; i < game.n; i++) audio.growStop(i); setScene('timeup'); }
      break;
    }
    case 'timeup':
      tickShown();
      if (sceneT > 1.1) { shown = shown.map(() => 0); setScene('reveal'); { const w = recordRound(match, game.counts, game.placed); roundWinners = w >= 0 ? [w] : []; } }
      break;
    case 'reveal': {
      const T = 2.4;
      if (sceneT < T) { if (Math.floor(sceneT * 14) !== Math.floor((sceneT - DT) * 14)) audio.countTick(sceneT / T); }
      else if (sceneT - DT < T) { audio.win(); if (!matchOver(match)) for (const w of roundWinners) fx.burst(game.w / 2, game.h / 2, COLORS[w], 70, 800, 6); }
      const done = sceneT > T + 0.5;
      // no settings between the rounds of a match; any press or 4.5 s moves on
      if (done && (nonMousePress() || input.clicks.length > 0 || sceneT > T + 4.5 || (auto && sceneT > T + 1))) {
        if (matchOver(match)) { { const w = matchWinner(match); matchWin = w >= 0 ? [w] : []; } setScene('matchEnd'); audio.fanfare(); audio.music('lobby'); }
        else startRound();
      }
      break;
    }
    case 'matchEnd': {
      if (sceneT % 0.3 < DT && matchWin.length) fx.burst(geo.CW * (0.15 + 0.7 * rnd()), geo.CH * (0.14 + 0.5 * rnd()), COLORS[matchWin[(rnd() * matchWin.length) | 0]], 34, 600, 6);
      const L = layout();
      for (const ch of L.chips) if (clicked(ch.x, ch.y, ch.w, ch.h)) { (S as unknown as Record<string, unknown>)[ch.key] = ch.value; audio.ui(); }
      if (clicked(L.grow[0], L.grow[1], L.grow[2], L.grow[3])) { S.mode = S.mode === 'grow' ? 'classic' : 'grow'; audio.ui(); }
      const again = sceneT > 0.9 && (clicked(L.play[0], L.play[1], L.play[2], L.play[3]) || nonMousePress());
      if (again || (auto && sceneT > 3)) { audio.ui(); startMatch(); }
      break;
    }
  }
  input.endFrame();
}

function tickShown() {
  const k = 1 - Math.pow(0.0001, DT * 1.6);
  shown = shown.map((v, i) => v + (game.counts[i] / totalCells() - v) * k);
}
function backToTitle() {
  onlineOn = false; applyLayout();
  for (let i = 0; i < 8; i++) audio.growStop(i);
  audio.music('lobby'); setScene('title'); seats = []; R.clearTerr();
}
function lobbyUpdate() {
  const go = goRect();
  for (const s of input.all()) {
    if (!s.pressed) continue;
    if (s === input.mouse && clicked(go[0], go[1], go[2], go[3])) continue;
    if (!seats.includes(s)) { if (seats.length < MAX_PLAYERS) { seats.push(s); audio.join(); } }
    else if (seats.length >= 2) { audio.ui(); startMatch(); return; }
  }
  for (const s of input.all()) if (s.start && seats.length >= 2) { startMatch(); return; }
  if (input.keyEdges.includes('KeyU') && seats.length) seats.pop();
  if (clicked(go[0], go[1], go[2], go[3]) && seats.length >= 2) { audio.ui(); startMatch(); }
}

// ---------- drawing ----------
function draw() {
  const sx = (Math.random() - 0.5) * fx.shake * 2, sy = (Math.random() - 0.5) * fx.shake * 2;
  if (scene === 'online') { online.draw(time, sx, sy); return; }
  R.begin(sx, sy);
  const c = R.ctx;
  const menu = scene === 'title' || scene === 'lobby';
  const over = scene === 'reveal' || scene === 'matchEnd';
  const g = menu ? back : game;
  R.sync(g);
  const crit = scene === 'play' && (game.roundTicks - game.tick) * DT <= 5;
  R.drawArena(g, fx, menu || over ? [] : cursors(), time);
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (menu) R.dimBoard(0.8); else if (over) R.dimBoard(0.78); else if (scene === 'timeup') R.dimBoard(0.12);
  if (fx.flash > 0) { c.fillStyle = `rgba(255,255,255,${fx.flash * 0.3})`; c.fillRect(geo.ax, geo.ay, geo.bw, geo.bh); }
  if (crit) {
    const left = (game.roundTicks - game.tick) * DT, ph = 1 - (left % 1);
    R.vignette(0.35 + 0.65 * Math.pow(Math.max(0, 1 - ph), 2) * (1 + (5 - left) * 0.12));
    c.save(); c.beginPath(); c.rect(geo.ax, geo.ay, geo.bw, geo.bh); c.clip();
    c.globalAlpha = 0.1 + 0.07 * (1 - ph); R.text(String(Math.ceil(left)), geo.CW / 2, geo.ay + geo.bh / 2, 700 + 120 * (1 - ph), '#ff3b3b', 'center', 0); c.restore();
  }
  if (scene === 'title') drawTitle(); else if (scene === 'lobby') drawLobby();
  else {
    if (!over) R.hud(game, shown, match.rounds + 1, match.wins, M.mode === 'grow' ? 'GROW MODE + CLASH' : `${M.size.toUpperCase()}  ${M.speed.toUpperCase()}`, audio.muted);
    if (scene === 'count') drawCount();
    if (scene === 'timeup') R.text('TIME!', geo.CW / 2, geo.CH / 2, 200, '#fff', 'center', 50);
    if (scene === 'reveal') drawReveal();
    if (scene === 'matchEnd') drawMatchEnd();
  }
  if ((menu || scene === 'matchEnd') && !touchDev()) drawPointer();
}
function drawPointer() { if (!input.pointerSeen) return; const c = R.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.beginPath(); c.arc(input.cx, input.cy, 8, 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#000'; c.stroke(); }

const dare = parseBeat(location.search);
const party = dare ? `${dare} just won. Your turn!` : `Party every day at ${partyTime()}`;
function drawTitle() {
  const T = titleRects(), touch = touchDev(), tall = geo.tall;
  R.logo(geo.CW / 2, tall ? 560 : 400, tall ? 1.6 : 1.0);
  R.text('by Six Thirty Games', geo.CW / 2, tall ? 945 : 622, tall ? 40 : 26, '#fff', 'center', 0, 400);
  for (const { btn, r } of T) R.pill(r[0], r[1], r[2], r[3], btn.label, btn.id === 'online', hit(r[0], r[1], r[2], r[3]), btn.id === 'scores' || btn.id === 'more' ? (tall ? 46 : 28) : tall ? 64 : 40, btn.sub);
  if (tall) {
    const ly = T[T.length - 1].r[1] + T[T.length - 1].r[3] + (T.length > 3 ? 100 : 150);
    wrap('Tap to drop circles. New ones cover old ones. Most color wins.', 36).forEach((l, i) => R.text(l, geo.CW / 2, ly + i * 58, 42, '#fff', 'center', 0, 700));
    R.text(party, geo.CW / 2, 1890, 40, '#ffe81a', 'center', 0, 700);
    if (!touch) R.text('M mute   F fullscreen   Esc back', geo.CW / 2, ly + (T.length > 3 ? 150 : 215), 38, '#9a9a9a', 'center', 0, 400);
    return;
  }
  R.text(party, geo.CW / 2, 150, 30, '#ffe81a', 'center', 0, 700);
  R.text('Tap to drop circles. New ones cover old ones. Most color wins.', geo.CW / 2, 872, 30, '#fff', 'center', 0, 700);
  R.text('1 play     2 play a friend     3 same screen     4 high scores     M mute     F fullscreen     Esc back', geo.CW / 2, 920, 22, '#9a9a9a', 'center', 0, 400);
}

function drawLobby() {
  const c = R.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
  if (geo.tall) {
    R.text('SAME SCREEN', geo.CW / 2, 150, 84, '#fff', 'center');
    wrap('press your tap button to JOIN, press it again to START', 34).forEach((l, i) => R.text(l, geo.CW / 2, 250 + i * 54, 40, '#fff', 'center', 0, 400));
    const n2 = seats.length, cw2 = 480, ch2 = 230, gx = 40, gy = 18, x00 = (geo.CW - (2 * cw2 + gx)) / 2;
    for (let i = 0; i < 8; i++) {
      const x = x00 + (i % 2) * (cw2 + gx), y = 400 + Math.floor(i / 2) * (ch2 + gy), filled = i < n2;
      R.rrect(x, y, cw2, ch2, 24);
      if (filled) { c.fillStyle = 'rgba(255,255,255,0.1)'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke(); }
      else { c.strokeStyle = 'rgba(255,255,255,0.3)'; c.lineWidth = 2; c.setLineDash([10, 10]); c.stroke(); c.setLineDash([]); }
      if (filled) {
        c.beginPath(); c.arc(x + 80, y + ch2 / 2, 52, 0, 7); c.fillStyle = COLORS[i]; c.fill(); drawSymbol(c, i, x + 80, y + ch2 / 2, 17, 'rgba(255,255,255,0.8)', 5);
        R.text(nameOf(i), x + 150, y + 62, 38, '#fff', 'left'); R.text(seats[i].short, x + 150, y + 118, 38, YELLOW, 'left');
        R.text(seats[i].id === 'kbA' ? 'Space' : seats[i].id === 'kbB' ? 'Enter' : 'tap', x + 150, y + 174, 38, '#aaa', 'left', 0, 400);
      } else R.text('JOIN', x + cw2 / 2, y + ch2 / 2, 42, 'rgba(255,255,255,0.35)', 'center');
    }
    const ok2 = n2 >= 2, g2 = goRect();
    R.pill(g2[0], g2[1], g2[2], g2[3], ok2 ? 'GO!' : 'need 2+', ok2, ok2 && hit(g2[0], g2[1], g2[2], g2[3]), 72);
    if (!touchDev()) R.text('Esc back   U un-join last   M mute', geo.CW / 2, 1750, 38, '#9a9a9a', 'center', 0, 400);
    return;
  }
  R.text('SAME SCREEN', geo.CW / 2, 190, 76, '#fff', 'center');
  R.text('press your tap button to JOIN, press it again to START', geo.CW / 2, 262, 28, '#fff', 'center', 0, 400);
  R.text('mouse: click   WASD: Space   arrows: Enter   gamepad: any button', geo.CW / 2, 300, 22, '#aaa', 'center', 0, 400);
  const n = seats.length, cw = 200, gap = 14, x0 = (geo.CW - (8 * cw + 7 * gap)) / 2;
  for (let i = 0; i < 8; i++) {
    const x = x0 + i * (cw + gap), y = 350, h = 330, filled = i < n, col = COLORS[i];
    R.rrect(x, y, cw, h, 24);
    if (filled) { c.fillStyle = 'rgba(255,255,255,0.1)'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke(); }
    else { c.strokeStyle = 'rgba(255,255,255,0.3)'; c.lineWidth = 2; c.setLineDash([10, 10]); c.stroke(); c.setLineDash([]); }
    if (filled) {
      c.beginPath(); c.arc(x + cw / 2, y + 100, 62, 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, x + cw / 2, y + 100, 20, 'rgba(255,255,255,0.8)', 5);
      R.text(nameOf(i), x + cw / 2, y + 212, 28, '#fff', 'center');
      R.text(seats[i].short, x + cw / 2, y + 258, 26, YELLOW, 'center');
      R.text(seats[i].id === 'kbA' ? 'Space' : seats[i].id === 'kbB' ? 'Enter' : 'tap', x + cw / 2, y + 294, 20, '#aaa', 'center', 0, 400);
    } else R.text('JOIN', x + cw / 2, y + h / 2, 30, 'rgba(255,255,255,0.35)', 'center');
  }
  const ok = n >= 2;
  R.pill(740, 760, 440, 100, ok ? 'GO!' : 'need 2+', ok, ok && hit(740, 760, 440, 100), 48);
  R.text('Esc back     U un-join last     M mute', geo.CW / 2, 910, 22, '#9a9a9a', 'center', 0, 400);
}

function drawCount() {
  const k = sceneT / 0.9, n = 3 - Math.floor(k);
  const label = n > 0 ? String(n) : 'GO!', f = k % 1, s = 1 + 0.5 * Math.pow(1 - Math.min(1, f * 2.2), 2);
  const c = R.ctx; c.save(); c.translate(geo.CW / 2, geo.CH / 2); c.scale(s, s);
  R.text(label, 0, 0, 300, n > 0 ? '#fff' : YELLOW, 'center', 40); c.restore();
  R.text(`ROUND ${match.rounds + 1}`, geo.CW / 2, geo.CH / 2 - 230, 54, '#fff', 'center', 0);
}

function drawReveal() {
  const c = R.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
  const T = 2.4, k = Math.min(1, sceneT / T), e = 1 - Math.pow(1 - k, 3);
  const n = players.length, tall = geo.tall;
  const cnt = game.counts, mx = Math.max(...cnt, 1), pc = shownPct(cnt, totalCells(), roundWinners[0] ?? -1);
  const done = sceneT > T;
  if (tall) {
    R.text(`ROUND ${match.rounds} / ${MAX_ROUNDS}`, geo.CW / 2, 170, 42, '#fff', 'center', 0, 400);
    if (done) {
      const t = roundWinners.length ? nameOf(roundWinners[0]) + ' WINS' : 'NOBODY SCORED';
      const col = roundWinners.length === 1 ? COLORS[roundWinners[0]] : '#fff', sz = Math.max(40, Math.min(96, 960 / (t.length * 0.62)));
      const s = 1 + 0.15 * Math.max(0, 1 - (sceneT - T) * 4);
      c.save(); c.translate(geo.CW / 2, 270); c.scale(s, s); R.text(t, 0, 0, sz, col, 'center', 40); c.restore();
    } else R.text('COUNTING...', geo.CW / 2, 270, 80, '#fff', 'center', 0);
    const rowH = Math.min(210, 1250 / n), y0 = 380;
    for (let i = 0; i < n; i++) {
      const y = y0 + i * rowH, col = COLORS[i], win = done && roundWinners.includes(i), l1 = y + rowH * 0.24, bh = Math.min(50, rowH * 0.3), by = y + rowH * 0.5;
      c.beginPath(); c.arc(112, l1, Math.min(32, rowH * 0.17), 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, 112, l1, 10, 'rgba(255,255,255,0.8)', 3);
      R.text(nameOf(i), 165, l1, 42, '#fff', 'left');
      for (let w = 0; w < match.wins[i]; w++) { c.beginPath(); c.arc(430 + w * 32, l1, 11, 0, 7); c.fillStyle = col; c.fill(); c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke(); }
      R.text(`${(pc[i] * e).toFixed(1)}%`, 1010, l1, 48, '#fff', 'right', win ? 14 : 0);
      const len = (cnt[i] / mx) * e * 940;
      R.rrect(70, by, 940, bh, 12); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fill();
      if (len > 4) { c.save(); R.rrect(70, by, Math.max(len, 24), bh, 12); if (win) { c.shadowColor = col; c.shadowBlur = 30; } c.fillStyle = col; c.fill(); if (win) { c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke(); } c.restore(); }
    }
    if (done) R.text(touchDev() ? 'tap for the next round' : 'press any key or click for the next round', geo.CW / 2, 1840, 38, '#aaa', 'center', 0, 400);
    return;
  }
  const rowH = Math.min(86, 560 / n), y0 = 300, bx = 540, bw = 880;
  R.text(`ROUND ${match.rounds} / ${MAX_ROUNDS}`, geo.CW / 2, 160, 36, '#fff', 'center', 0, 400);
  if (done) {
    const t = roundWinners.length ? nameOf(roundWinners[0]) + ' WINS' : 'NOBODY SCORED';
    const col = roundWinners.length === 1 ? COLORS[roundWinners[0]] : '#fff';
    const s = 1 + 0.15 * Math.max(0, 1 - (sceneT - T) * 4);
    c.save(); c.translate(geo.CW / 2, 225); c.scale(s, s); R.text(t, 0, 0, 92, col, 'center', 40); c.restore();
  } else R.text('COUNTING...', geo.CW / 2, 225, 72, '#fff', 'center', 0);
  for (let i = 0; i < n; i++) {
    const y = y0 + i * rowH + rowH / 2, col = COLORS[i], win = done && roundWinners.includes(i);
    c.beginPath(); c.arc(330, y, rowH * 0.32, 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, 330, y, rowH * 0.12, 'rgba(255,255,255,0.8)', 3);
    R.text(nameOf(i), 380, y, Math.min(30, rowH * 0.38), '#fff', 'left');
    const len = (cnt[i] / mx) * e * (bw - 60);
    R.rrect(bx + 60, y - rowH * 0.26, bw - 60, rowH * 0.52, 10); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fill();
    if (len > 4) { c.save(); R.rrect(bx + 60, y - rowH * 0.26, Math.max(len, 20), rowH * 0.52, 10); if (win) { c.shadowColor = col; c.shadowBlur = 30; } c.fillStyle = col; c.fill(); if (win) { c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke(); } c.restore(); }
    R.text(`${(pc[i] * e).toFixed(1)}%`, bx + bw + 30, y, Math.min(40, rowH * 0.5), '#fff', 'left', win ? 14 : 0);
    for (let w = 0; w < match.wins[i]; w++) { c.beginPath(); c.arc(1590 + w * 28, y, 9, 0, 7); c.fillStyle = col; c.fill(); c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke(); }
  }
  if (done) R.text('press any key or click for the next round', geo.CW / 2, 915, 24, '#aaa', 'center', 0, 400);
}

function drawMatchEnd() {
  const c = R.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
  const none = !matchWin.length, col = none ? '#fff' : COLORS[matchWin[0]], tall = geo.tall;
  const n = players.length, L = layout();
  if (tall) {
    R.text(none ? 'NOBODY SCORED' : `${nameOf(matchWin[0])} WINS!`, geo.CW / 2, 225, 104 + Math.sin(time * 4) * 3, col, 'center', 46);
    R.text(none ? '' : (players[matchWin[0]].bot ? 'the computer takes the match' : 'MATCH WINNER'), geo.CW / 2, 308, 40, '#fff', 'center', 0, 400);
    const cols = Math.min(4, n), cw = 1000 / cols;
    for (let i = 0; i < n; i++) {
      const x = 40 + (i % cols) * cw + cw / 2, y = 380 + Math.floor(i / cols) * 250, win = matchWin.includes(i);
      c.save(); if (win) { c.shadowColor = COLORS[i]; c.shadowBlur = 30; }
      c.beginPath(); c.arc(x, y + 20, win ? 40 : 32, 0, 7); c.fillStyle = COLORS[i]; c.fill(); c.restore();
      drawSymbol(c, i, x, y + 20, win ? 14 : 11, 'rgba(255,255,255,0.8)', 4);
      R.text(String(match.wins[i]), x, y + 100, win ? 78 : 64, '#fff', 'center', win ? 24 : 0);
      R.text(nameOf(i), x, y + 154, 38, '#fff', 'center');
      R.text(`${(match.totals[i] / totalCells() / Math.max(1, match.rounds) * 100).toFixed(1)}%`, x, y + 200, 38, '#aaa', 'center', 0, 400);
    }
    R.text('NEXT GAME', geo.CW / 2, L.chips[0].y - 84, 42, '#fff', 'center');
  } else {
    R.text(none ? 'NOBODY SCORED' : `${nameOf(matchWin[0])} WINS!`, geo.CW / 2, 195, 112 + Math.sin(time * 4) * 3, col, 'center', 46);
    R.text(none ? '' : (players[matchWin[0]].bot ? 'the computer takes the match' : 'MATCH WINNER'), geo.CW / 2, 280, 30, '#fff', 'center', 0, 400);
    const cw = Math.min(180, 1500 / n), x0 = geo.CW / 2 - (n * cw) / 2;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * cw + cw / 2, win = matchWin.includes(i);
      c.save(); if (win) { c.shadowColor = COLORS[i]; c.shadowBlur = 30; }
      c.beginPath(); c.arc(x, 360, win ? 38 : 30, 0, 7); c.fillStyle = COLORS[i]; c.fill(); c.restore();
      drawSymbol(c, i, x, 360, win ? 13 : 10, 'rgba(255,255,255,0.8)', 4);
      R.text(String(match.wins[i]), x, 445, win ? 78 : 64, '#fff', 'center', win ? 24 : 0);
      R.text(nameOf(i), x, 505, 22, '#fff', 'center');
      R.text(`${(match.totals[i] / totalCells() / Math.max(1, match.rounds) * 100).toFixed(1)}% avg`, x, 534, 18, '#aaa', 'center', 0, 400);
    }
    R.text('NEXT GAME', geo.CW / 2, 590, 24, '#fff', 'center');
  }
  // settings for the NEXT game: pick with the mouse / finger, or just play again with the same ones
  for (const lb of L.labels) R.text(lb.text, lb.x, lb.y, 17, '#bbb', 'center', 0, 400);
  for (const ch of L.chips) R.pill(ch.x, ch.y, ch.w, ch.h, ch.label, S[ch.key] === ch.value, hit(ch.x, ch.y, ch.w, ch.h), 24);
  const gr = L.grow;
  R.pill(gr[0], gr[1], gr[2], gr[3], S.mode === 'grow' ? (tall ? 'GROW MODE: ON' : 'GROW MODE: ON (hold + Clash)') : 'GROW MODE: OFF', S.mode === 'grow', hit(gr[0], gr[1], gr[2], gr[3]), 19);
  const pl = L.play;
  R.pill(pl[0], pl[1], pl[2], pl[3], 'PLAY AGAIN', hit(pl[0], pl[1], pl[2], pl[3]), false, tall ? 80 : 60);
  if (!tall) R.text('click a choice to change it for the next game  -  any key or button also plays again  -  Esc title', geo.CW / 2, 925, 18, '#aaa', 'center', 0, 400);
}

// ---------- main loop ----------
const perf = { frames: [] as number[], work: [] as number[] };
let last = 0, acc = 0, ff = 0;
function frame(now: number) {
  const dtm = last ? now - last : 16.7; last = now; acc += Math.min(0.1, dtm / 1000);
  const w0 = performance.now();
  while (acc >= DT) { update(); acc -= DT; }
  while (ff > 0) { ff--; update(); }
  draw();
  perf.frames.push(dtm); perf.work.push(performance.now() - w0);
  if (perf.frames.length > 20000) { perf.frames.shift(); perf.work.shift(); }
  requestAnimationFrame(frame);
}
function pct(a: number[], p: number) { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0; }

async function boot() {
  startStats();
  const [asfalt, frameImg] = await Promise.all([loadImg('img/asfalt-light.png'), loadImg('img/back-pattern.png'), document.fonts.load(`700 40px ${FONT}`), document.fonts.load(`400 40px ${FONT}`)]).then((r) => [r[0], r[1]] as [HTMLImageElement, HTMLImageElement]);
  setGeo(pickOrient()); fit();
  R = new Renderer(canvas, { asfalt, frame: frameImg }); input = new Input(canvas);
  makeBackdrop();
  online = new Online({
    R, fx, audio, input, canvas, touchDev, backdrop: () => back, muted: () => audio.muted,
    goTall: (on) => { onlineOn = on; applyLayout(); },
    exit: () => { onlineOn = false; applyLayout(); audio.music('lobby'); setScene('title'); seats = []; R.clearTerr(); },
  });
  audio.music('lobby'); setScene('title');
  void askPlaying(); setInterval(() => void askPlaying(), 4000);
  const joinCode = qs.get('g');
  if (joinCode && /^[a-z0-9]{3,16}$/.test(joinCode)) startOnline('code', joinCode);
  if (auto) {
    const [n, d] = auto.split(':'); const bots = Math.max(2, Math.min(8, +n || 4));
    kind = 'vs'; seats = []; S.diff = (d as Difficulty) || 'hard'; S.bots = bots;
    startMatch(); sceneT = 0;
  }
  (window as unknown as Record<string, unknown>).__cc = {
    scene: () => scene, placed: () => game.placed.length, left: () => (game.roundTicks - game.tick) * DT,
    placedList: () => game.placed.map((p) => ({ owner: p.owner, x: p.x, y: p.y, r: p.r })), maxR: () => game.maxR,
    counts: () => Array.from(game.counts), tick: () => game.tick, match: () => ({ ...match }), settings: () => ({ ...S, M }),
    ff: (sec: number) => { ff += Math.round(sec / DT); }, resetPerf: () => { perf.frames.length = 0; perf.work.length = 0; },
    perf: () => ({ n: perf.frames.length, avgFrame: perf.frames.reduce((a, b) => a + b, 0) / Math.max(1, perf.frames.length), p95Frame: pct(perf.frames, 0.95), p99Frame: pct(perf.frames, 0.99), maxFrame: Math.max(0, ...perf.frames), avgWork: perf.work.reduce((a, b) => a + b, 0) / Math.max(1, perf.work.length), p99Work: pct(perf.work, 0.99), maxWork: Math.max(0, ...perf.work) }),
    goto: (s: Scene) => setScene(s), solo: () => startVs(input.mouse), canvas, ready: true, layout: () => layout(), geo: () => ({ ...geo }), title: () => titleRects(),
    arena: () => ({ w: game.w, h: game.h, cells: game.cells }), online: () => online.debug(), onlineTap: (x: number, y: number) => online.tapAt(x, y), dropSocket: () => online.dropSocket(),
  };
  requestAnimationFrame(frame);
}
void boot();

