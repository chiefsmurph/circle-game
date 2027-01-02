// PLAY ONLINE. The server owns the game; this file only sends taps and replays what the server decided with the SAME engine.
//  - screens (name, main/friend, share link, lobby) are DOM; every piece of text goes in with textContent, never innerHTML
//  - the board is the shared engine fed with the server's tap log (tick-stamped); late packets rewind and replay
//  - your own tap shows at once as a "ghost" circle, then the server's copy takes over
import { balloonEase, DT, MAX_ROUNDS, sizeRadius, TICK_RATE } from '../../../shared/engine/config';
import { partyLine } from './party';
import { trackJoin } from './stats';
import { Game } from '../../../shared/engine/game';
import { Sim } from './sim';
import { MatchEnd, RoomState, RoundEnd, RoundStart, TapEvent, ROUND_CHOICES, BANNERS, NAME_MAX, NAME_MIN, BAD_WORDS, BOT_NAMES, WIN_WINDOWS, WinRow, WinWindow } from '../../../shared/protocol';
import { type Pace, refill, STACK } from '../../../shared/engine/stack';
import { Audio_ } from './audio';
import { Fx } from './fx';
import { geo, Input } from './input';
import { forgetHandshake, HUB, loadAccount, loadToken, net, rememberedName, saveAccount, saveToken, Account } from './net';
import { COLORS, drawSymbol, NAMES } from './palette';
import { beatLink, parseBeat } from './beat';
import { leaderToCover, tipsFinished, tipsOn } from './tips';
import { Renderer, YELLOW } from './render';

const TICK_MS = 1000 / TICK_RATE;
export interface OnlineEnv {
  R: Renderer; fx: Fx; audio: Audio_; input: Input; canvas: HTMLCanvasElement;
  touchDev(): boolean; goTall(on: boolean): void; backdrop(): Game; exit(): void; muted(): boolean;
}
const PACE_WORDS: Partial<Record<Pace, { name: string; what: string; back: string }>> = { rapid: { name: 'RAPID FIRE!', what: 'your circles come back super fast', back: 'rgba(214,72,0,0.94)' }, slow: { name: 'SLOW BURN', what: 'few circles, so make each one count', back: 'rgba(24,74,140,0.94)' } };
type View = 'menu' | 'wait' | 'count' | 'play' | 'timeup' | 'reveal' | 'matchEnd';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
}
function btn(label: string, cls = '', sub = ''): HTMLButtonElement {
  const b = el('button', 'btn ' + cls, label); b.type = 'button';
  if (sub) b.appendChild(el('small', '', sub));
  return b;
}

interface Streak { cur: { games: number; points: number }; top: { games: number; points: number } }
interface ScoreRow { username: string; dateset: string; games: number; points: number }
interface TopRow { username: string; score: number }
type HsTab = WinWindow | 'streaks' | 'overall';
const WIN_LABEL: Record<WinWindow, [string, string]> = { hour: ['LAST HOUR', 'in the last hour'], day: ['24 HOURS', 'in the last 24 hours'], week: ['7 DAYS', 'in the last 7 days'], month: ['30 DAYS', 'in the last 30 days'] };
interface Ghost { n: number; x: number; y: number; t0: number; seat: number }

export class Online {
  acct: Account | null = null;
  room: RoomState | null = null;
  rs: RoundStart | null = null; re: RoundEnd | null = null; me: MatchEnd | null = null;
  sim: Sim | null = null; view: View = 'menu'; viewT = 0; delay = 6; shown: number[] = []; seq = 0; ghosts: Ghost[] = []; confirmed = new Map<number, number>();
  active = false; started = false; connLost = false; lastBeep = 99; desync = 0; lastSide = 0;
  chat: { u: string; m: string }[] = []; scores: ScoreRow[] = []; top: TopRow[] = [];
  beat = parseBeat(location.search); brag!: HTMLButtonElement; sideBrag!: HTMLButtonElement;
  stack = STACK; emptyT = 0; tipSeat = -1; tipT = 0;
  banner = ''; bannerTimer = 0; link = ''; streak: Streak = { cur: { games: 0, points: 0 }, top: { games: 0, points: 0 } }; wantCode: string | null = null;
  // dom
  ui = document.getElementById('ui')!; S: Record<string, HTMLElement> = {};
  nameInput!: HTMLInputElement; nameMsg!: HTMLElement; hello!: HTMLElement;
  shareBox!: HTMLElement; linkInput!: HTMLElement; shareBtn!: HTMLButtonElement; plist!: HTMLElement; status!: HTMLElement; setBox!: HTMLElement; chatBox!: HTMLElement; chatInput!: HTMLInputElement;
  lobbyTitle!: HTMLElement; botBtn!: HTMLButtonElement; leaveBtn!: HTMLButtonElement; nextBox!: HTMLElement; banEl!: HTMLElement; connEl!: HTMLElement; hsBody!: HTMLElement; hsSel!: HTMLSelectElement;
  sideL!: HTMLElement; sideR!: HTMLElement; sideChat!: HTMLElement; sideLink!: HTMLElement; sideInfo!: HTMLElement;
  sureTimer = 0;
  breakBtn!: HTMLButtonElement; dock!: HTMLElement; dockLog!: HTMLElement; dockInput!: HTMLInputElement; dockBreak!: HTMLButtonElement; sideBreak!: HTMLButtonElement;
  hsTab: HsTab = 'day'; hsTabs: HTMLButtonElement[] = []; hsNote!: HTMLElement; hsEmpty!: HTMLElement; hsTable!: HTMLElement; winners: Partial<Record<WinWindow, WinRow[]>> = {}; hail = false;
  fromTitle = false; wide = false; meAt = 0; mdraw = { namesBottom: 0, nextIn: 0 }; mlay = { docked: false, nextInY: 0 };

  constructor(private env: OnlineEnv) { this.build(); }
  get seatNames() { return this.rs?.names ?? this.room?.players.reduce<string[]>((a, p) => { a[p.seat] = p.name; return a; }, []) ?? []; }
  get iAmHost() { return !!this.room?.players.find((p) => p.seat === this.room!.you)?.host; }

  // ======================= DOM =======================
  private screen(id: string): HTMLElement { const s = el('div', 'scr'); s.id = id; s.hidden = true; this.ui.appendChild(s); this.S[id] = s; return s; }
  private build() {
    // --- name ---
    const n = this.screen('scr-name'), nc = el('div', 'card'); n.appendChild(nc);
    nc.appendChild(el('h2', '', 'PICK A NAME'));
    this.nameInput = el('input'); this.nameInput.type = 'text'; this.nameInput.maxLength = NAME_MAX; this.nameInput.autocomplete = 'off'; this.nameInput.autocapitalize = 'none'; this.nameInput.spellcheck = false; this.nameInput.id = 'name-input';
    this.nameInput.setAttribute('inputmode', 'text'); this.nameInput.setAttribute('aria-label', 'your name');
    nc.appendChild(this.nameInput);
    nc.appendChild(el('p', 'dim', `${NAME_MIN} to ${NAME_MAX} letters or numbers. No password. We remember it on this device.`));
    this.nameMsg = el('p', 'err'); this.nameMsg.id = 'name-msg'; nc.appendChild(this.nameMsg);
    const go = btn('LET\'S GO', 'yes'); go.id = 'name-go'; nc.appendChild(go);
    const back = btn('BACK', 'ghost'); nc.appendChild(back);
    go.onclick = () => void this.submitName();
    this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') void this.submitName(); });
    back.onclick = () => this.exit();
    const have = btn('I already have a name on Tap Four', 'ghost'); have.id = 'name-from'; nc.insertBefore(have, back); // Tap Four sends the browser right back with the name saved there
    have.onclick = () => { const g = this.wantCode; location.href = HUB + 'tapfour/?to=circle' + (g ? '&g=' + encodeURIComponent(g) : ''); };

    // --- choose ---
    const c = this.screen('scr-choose'), cc = el('div', 'card'); c.appendChild(cc);
    cc.appendChild(el('h2', '', 'CIRCLE BATTLE'));
    this.hello = el('p', 'dim'); cc.appendChild(this.hello);
    const mr = btn('PLAY', '', 'one big room, jump right in'); mr.id = 'choose-main'; cc.appendChild(mr);
    const fr = btn('PLAY A FRIEND', '', 'a private game: share a link'); fr.id = 'choose-friend'; cc.appendChild(fr);
    const hs = btn('HIGH SCORES', 'ghost'); cc.appendChild(hs);
    const cb = btn('BACK', 'ghost'); cc.appendChild(cb);
    const who = btn('not you? change name', 'ghost'); cc.appendChild(who);
    this.nameMsg2 = el('p', 'err'); this.nameMsg2.id = 'choose-msg'; cc.appendChild(this.nameMsg2);
    mr.onclick = () => void this.joinMain(); fr.onclick = () => void this.createFriend(); hs.onclick = () => this.showScores(); cb.onclick = () => this.exit();
    who.onclick = () => { forgetHandshake(); this.acct = null; this.show('scr-name'); this.nameInput.value = ''; this.nameInput.focus(); };

    // --- lobby (waiting room; also the share screen) ---
    const l = this.screen('scr-lobby'), lc = el('div', 'card'); l.appendChild(lc);
    this.lobbyTitle = el('h2'); this.lobbyTitle.id = 'lobby-title'; lc.appendChild(this.lobbyTitle);
    this.shareBox = el('div', 'card'); this.shareBox.style.margin = '0';
    this.shareBox.appendChild(el('h3', '', 'SEND THIS LINK TO YOUR FRIENDS'));
    this.linkInput = el('div', 'linkbox'); this.linkInput.id = 'share-link'; this.shareBox.appendChild(this.linkInput);
    this.shareBtn = btn('SHARE LINK', 'yes big'); this.shareBtn.id = 'share-btn'; this.shareBox.appendChild(this.shareBtn);
    this.shareBtn.onclick = () => void this.share();
    lc.appendChild(this.shareBox);
    this.status = el('p'); this.status.id = 'lobby-status'; lc.appendChild(this.status);
    this.breakBtn = btn('TAKE A BREAK', 'ghost'); this.breakBtn.id = 'break-btn'; this.breakBtn.hidden = true; lc.appendChild(this.breakBtn); this.breakBtn.onclick = () => net.emit('break', !this.onBreak);
    this.meLine = el('p', 'dim'); this.meLine.id = 'me-line'; lc.appendChild(this.meLine);
    this.plist = el('div', 'plist'); this.plist.id = 'lobby-players'; lc.appendChild(this.plist);
    this.setBox = el('div', 'card'); this.setBox.style.margin = '0'; this.setBox.id = 'lobby-settings'; lc.appendChild(this.setBox);
    this.chatBox = el('div', 'chat'); this.chatBox.id = 'lobby-chat'; lc.appendChild(this.chatBox);
    this.chatInput = el('input'); this.chatInput.type = 'text'; this.chatInput.maxLength = 200; this.chatInput.placeholder = 'say something'; this.chatInput.style.fontSize = '18px'; this.chatInput.id = 'chat-input'; lc.appendChild(this.chatInput);
    this.chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.sendChat(this.chatInput); });
    const lv = btn('LEAVE', 'ghost'); lv.id = 'lobby-leave'; lc.appendChild(lv); lv.onclick = () => this.leave();

    // --- high scores ---
    const h = this.screen('scr-hs'), hc = el('div', 'card'); h.appendChild(hc);
    hc.appendChild(el('h2', '', 'HIGH SCORES'));
    const mkTab = (t: HsTab, label: string) => { const c = el('button', 'chip', label); c.type = 'button'; c.dataset.tab = t; c.onclick = () => this.setTab(t); this.hsTabs.push(c); return c; };
    const row1 = el('div', 'chips tabs'), row2 = el('div', 'chips tabs'); row1.id = 'hs-tabs';
    for (const w of WIN_WINDOWS) row1.appendChild(mkTab(w, WIN_LABEL[w][0]));
    row2.append(mkTab('overall', 'OVERALL')); // top streaks dropped (John 12/31): one all-time list is enough
    hc.append(row1, row2);
    this.hsNote = el('p', 'dim'); this.hsNote.id = 'hs-note'; hc.appendChild(this.hsNote);
    this.hsEmpty = el('p', '', 'nobody yet. go win one.'); this.hsEmpty.id = 'hs-empty'; this.hsEmpty.hidden = true;
    const box = el('div'); box.id = 'hs-box'; box.appendChild(this.hsEmpty); hc.appendChild(box); // always the same height, so nothing moves between tabs
    const tbl = el('table'); this.hsTable = tbl; this.hsBody = el('tbody'); this.hsBody.id = 'hs-body'; tbl.appendChild(this.hsBody); box.appendChild(tbl);
    const hb = btn('CLOSE', 'ghost'); hb.id = 'hs-close'; hc.appendChild(hb);
    hb.onclick = () => { if (this.fromTitle) { this.fromTitle = false; this.show(null); } else this.show(this.acct ? 'scr-choose' : 'scr-name'); };

    // --- in-play bits ---
    this.leaveBtn = el('button', '', '\u00d7'); this.leaveBtn.id = 'leave'; this.leaveBtn.hidden = true; this.leaveBtn.setAttribute('aria-label', 'leave game'); this.ui.appendChild(this.leaveBtn);
    this.leaveBtn.onclick = () => {
      if (this.leaveBtn.classList.contains('sure')) { this.leave(); return; }
      this.leaveBtn.classList.add('sure'); this.leaveBtn.textContent = 'leave?'; clearTimeout(this.sureTimer);
      this.sureTimer = window.setTimeout(() => { this.leaveBtn.classList.remove('sure'); this.leaveBtn.textContent = '\u00d7'; }, 2500);
    };
    // chat + break under the match-end screen on phones (computers have the side panel). Built once, never rebuilt, so typing and focus survive every refresh.
    this.dock = el('div'); this.dock.id = 'mdock'; this.dock.hidden = true; this.ui.appendChild(this.dock);
    this.dockLog = el('div', 'chat'); this.dockLog.id = 'dock-chat';
    const drow = el('div', 'row'); this.dockInput = el('input'); this.dockInput.type = 'text'; this.dockInput.maxLength = 200; this.dockInput.placeholder = 'say something'; this.dockInput.id = 'dock-input'; this.dockInput.autocomplete = 'off';
    this.dockInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.sendChat(this.dockInput); });
    this.dockBreak = btn('TAKE A BREAK', 'ghost'); this.dockBreak.id = 'dock-break'; this.dockBreak.onclick = () => net.emit('break', true);
    this.brag = btn('', 'yes'); this.brag.id = 'brag'; this.brag.hidden = true; this.brag.onclick = () => void this.bragNow(this.brag);
    drow.append(this.dockInput, this.dockBreak); this.dock.append(this.brag, this.dockLog, drow);
    const relayout = () => { if (this.active && this.room) this.refreshUi(); };
    addEventListener('resize', relayout); window.visualViewport?.addEventListener('resize', relayout); window.visualViewport?.addEventListener('scroll', relayout);
    this.nextBox = el('div'); this.nextBox.id = 'next'; this.nextBox.hidden = true; this.ui.appendChild(this.nextBox);
    this.banEl = el('div'); this.banEl.id = 'banner'; this.ui.appendChild(this.banEl);
    this.connEl = el('div', '', 'reconnecting...'); this.connEl.id = 'conn'; this.connEl.hidden = true; this.ui.appendChild(this.connEl);
    // computer side panels
    this.sideL = el('div', 'side l'); this.sideL.hidden = true; this.sideL.id = 'side-left'; this.ui.appendChild(this.sideL);
    this.sideR = el('div', 'side r'); this.sideR.hidden = true; this.sideR.id = 'side-right'; this.ui.appendChild(this.sideR);
    this.sideInfo = el('p', 'dim'); this.sideLink = el('div', 'linkbox');
    this.sideChat = el('div', 'chat'); const sci = el('input'); sci.type = 'text'; sci.maxLength = 200; sci.placeholder = 'say something'; sci.style.fontSize = '17px';
    sci.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.sendChat(sci); });
    this.sideBreak = btn('TAKE A BREAK', 'ghost'); this.sideBreak.id = 'side-break'; this.sideBreak.hidden = true; this.sideBreak.onclick = () => net.emit('break', true);
    this.sideBrag = btn('', 'yes'); this.sideBrag.id = 'side-brag'; this.sideBrag.hidden = true; this.sideBrag.onclick = () => void this.bragNow(this.sideBrag);
    this.sideR.append(this.sideInfo, this.sideLink, this.sideBrag, this.sideChat, sci, this.sideBreak);
  }
  private want: 'main' | 'friend' | 'code' | null = null;
  nameMsg2!: HTMLElement; meLine!: HTMLElement; reEvents: TapEvent[] = []; simCountsAtEnd: number[] = [];
  private meText() { const a = this.acct, s = this.streak; return a ? `${a.username}  score ${a.score ?? 100}  |  streak ${s.cur.games} (${s.cur.points} pts)  |  best ${s.top.games}` : ''; }

  private show(id: string | null) {
    for (const k of Object.keys(this.S)) this.S[k].hidden = k !== id;
    if (id === 'scr-name') setTimeout(() => this.nameInput.focus(), 50);
  }

  // ======================= flow =======================
  /** main = straight into the big room, friend = straight to a new private link, code = a link somebody sent */
  open(want: 'main' | 'friend' | 'code', code?: string) {
    this.active = true; this.want = want; this.wantCode = code ?? null; this.env.goTall(true);
    this.view = 'menu'; this.room = null; this.re = null; this.sim = null; this.rs = null;
    if (!this.started) { this.started = true; net.start(); this.wire(); } else if (!net.connected) net.socket.connect();
    this.show(null); this.refreshUi();
    const a = loadAccount();
    if (!net.connected) { this.status.textContent = ''; }
    void this.begin(a);
  }
  private async begin(a: Account | null) {
    await new Promise<void>((res) => { if (net.connected) res(); else { const f = () => { net.socket.off('connect', f); res(); }; net.socket.on('connect', f); } });
    if (a) {
      const r = await this.login(a);
      if (r) { this.afterLogin(); return; }
      forgetHandshake();
    }
    this.show('scr-name'); this.nameInput.value = rememberedName(); this.nameMsg.textContent = a ? 'Please pick your name again.' : '';
  }
  private afterLogin() {
    this.hello.textContent = `Hi ${this.acct!.username}  (score ${this.acct!.score ?? 100})`;
    if (this.wantCode) { const c = this.wantCode; this.wantCode = null; void this.joinCode(c); }
    else if (this.want === 'main') void this.joinMain(); else if (this.want === 'friend') void this.createFriend(); else this.show('scr-choose');
    this.want = null;
  }
  private once<T>(ev: string, ms = 8000): Promise<T | null> {
    return new Promise((res) => { const t = setTimeout(() => { net.socket.off(ev, f); res(null); }, ms); const f = (d: T) => { clearTimeout(t); res(d); }; net.socket.once(ev, f); });
  }
  private async login(a: Account): Promise<boolean> {
    const p = this.once<{ res: boolean; score?: number; username?: string; handshake?: string }>('login-feedback');
    net.emit('verifyLogin', { username: a.username, handshake: a.handshake });
    const r = await p; if (!r || !r.res) return false;
    this.acct = { username: r.username!, handshake: r.handshake!, score: r.score }; saveAccount(this.acct); return true;
  }
  private async submitName() {
    const v = this.nameInput.value.trim(); const lo = v.toLowerCase();
    const bad = v.length < NAME_MIN || v.length > NAME_MAX ? 'must be between 3-10 characters long' : !/^[A-Za-z0-9]+$/.test(v) ? 'letters and numbers only' : BAD_WORDS.some((w) => lo.includes(w)) ? 'no curse words' : BOT_NAMES.some((b) => b.toLowerCase() === lo) ? 'username already taken' : '';
    if (bad) { this.nameMsg.textContent = bad; return; }
    this.nameMsg.textContent = 'checking...';
    const p = this.once<{ res: string; msg: string; handshake?: string; score?: number; username?: string }>('username-feedback');
    net.emit('usernameSubmit', { username: v });
    const r = await p;
    if (!r) { this.nameMsg.textContent = 'no answer, try again'; return; }
    if (r.res !== 'good') { this.nameMsg.textContent = r.msg; return; }
    this.acct = { username: r.username!, handshake: r.handshake!, score: r.score }; saveAccount(this.acct); this.nameMsg.textContent = ''; this.afterLogin();
  }
  private async joinMain() { this.nameMsg2.textContent = ''; const r = await net.call('play', { mode: 'main' }); if (!r?.ok) { this.show('scr-choose'); this.nameMsg2.textContent = r?.error ?? 'could not join'; } }
  private async createFriend() { this.nameMsg2.textContent = ''; const r = await net.call('play', { mode: 'create' }); if (!r?.ok) { this.show('scr-choose'); this.nameMsg2.textContent = r?.error ?? 'could not start'; } }
  private async joinCode(code: string) {
    const r = await net.call('play', { mode: 'code', code });
    if (!r?.ok) { this.show('scr-choose'); this.nameMsg2.textContent = 'That game is not there any more. Start a new one, or tap PLAY.'; }
  }
  leave() {
    net.emit('leaveRoom'); saveToken(null); this.room = null; this.sim = null; this.re = null; this.rs = null; this.view = 'menu';
    this.leaveBtn.hidden = true; this.nextBox.hidden = true; this.sideL.hidden = true; this.sideR.hidden = true;
    history.replaceState(null, '', location.pathname); this.show('scr-choose');
  }
  exit() { this.active = false; this.show(null); this.leaveBtn.hidden = true; this.nextBox.hidden = true; this.sideL.hidden = this.sideR.hidden = true; if (this.room) net.emit('leaveRoom'); saveToken(null); this.room = null; this.env.goTall(false); this.env.exit(); }
  escape() { if (this.room) this.leave(); else this.exit(); }

  /** this game is over and I won it alone */
  private myWin() { const m = this.me, you = this.room?.you ?? -1; return m && m.best === 1 && this.view === 'matchEnd' && m.winners.length === 1 && m.winners[0] === you; }
  private async bragNow(b: HTMLButtonElement) {
    if (!this.myWin() || !this.acct) return;
    const url = beatLink(location.origin, location.pathname, this.acct.username), text = "I just won Circle Battle. Bet you can't beat me.";
    try { if (navigator.share) { await navigator.share({ title: 'Circle Battle', text, url }); return; } } catch (e) { if ((e as Error).name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(`${text} ${url}`); b.textContent = 'COPIED!'; } catch { b.textContent = url; }
  }
  private async share() {
    const url = this.link; const data = { title: 'Circle Battle', text: 'Play Circle Battle with me', url };
    try { if (navigator.share && (!navigator.canShare || navigator.canShare(data))) { await navigator.share(data); return; } } catch (e) { if ((e as Error).name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); }
    catch { const r = document.createRange(); r.selectNodeContents(this.linkInput); const sel = getSelection(); sel?.removeAllRanges(); sel?.addRange(r); try { document.execCommand('copy'); } catch { /* the link is selected: copy by hand */ } }
    const old = this.shareBtn.textContent; this.shareBtn.textContent = 'COPIED!'; setTimeout(() => { this.shareBtn.textContent = old; }, 1600);
  }
  private sendChat(inp: HTMLInputElement) { const m = inp.value.trim(); if (m) { net.emit('chat', { msg: m }); inp.value = ''; } }
  private showScores() { this.show('scr-hs'); net.emit('requestHighScores'); net.emit('requestTopPlayers'); for (const w of WIN_WINDOWS) net.emit('recentWinners', { window: w }); this.setTab('day', false); } // every list up front: switching tabs never waits
  /** the title's HIGH SCORES button: no name needed, no room joined */
  openScores() {
    this.fromTitle = true;
    if (!this.started) { this.started = true; net.start(); this.wire(); } else if (!net.connected) net.socket.connect();
    this.showScores();
  }
  scoresOpen() { return this.fromTitle; }
  private setTab(t: HsTab, ask = true) {
    this.hsTab = t;
    if (ask) { if ((WIN_WINDOWS as readonly string[]).includes(t)) { if (!this.winners[t as WinWindow]) net.emit('recentWinners', { window: t }); } else if (t === 'overall' && !this.top.length) net.emit('requestTopPlayers'); }
    this.renderScores();
  }
  private renderScores() {
    const t = this.hsTab, isWin = (WIN_WINDOWS as readonly string[]).includes(t), w = t as WinWindow;
    for (const c of this.hsTabs) c.classList.toggle('on', c.dataset.tab === t);
    this.hsBody.replaceChildren();
    const loaded = isWin ? this.winners[w] : undefined;
    this.hsNote.textContent = isWin ? `most matches won ${WIN_LABEL[w][1]}` : 'best scores of all time';
    const empty = isWin && !!loaded && loaded.length === 0;
    this.hsEmpty.hidden = !empty; this.hsTable.hidden = empty;
    if (empty) return;
    const head = el('tr'); for (const h of isWin ? ['#', 'name', 'wins'] : t === 'overall' ? ['#', 'name', 'score'] : ['#', 'name', 'date', 'games', 'points']) head.appendChild(el('th', '', h)); this.hsBody.appendChild(head);
    const rows = isWin ? (loaded ?? []).map((r) => [r.username, String(r.wins)]) : t === 'overall' ? this.top.map((r) => [r.username, String(r.score)]) : this.scores.map((r) => [r.username, r.dateset, String(r.games), String(r.points)]);
    rows.forEach((r, i) => { const tr = el('tr', r[0] === this.acct?.username ? 'me' : ''); tr.appendChild(el('td', '', String(i + 1))); for (const v of r) tr.appendChild(el('td', '', v)); this.hsBody.appendChild(tr); });
  }

  // ======================= server messages =======================
  private wire() {
    const s = net.socket;
    s.on('room', (r: RoomState) => { this.room = r; this.refreshUi(); });
    s.on('joined', (j: { token: string; code: string; kind: string }) => {
      saveToken(j.token); trackJoin(j.kind);
      if (j.kind === 'private') { this.link = `${location.origin}${location.pathname}?g=${j.code}`; history.replaceState(null, '', `?g=${j.code}`); } else this.link = '';
    });
    s.on('roundStart', (rs: RoundStart) => this.onRoundStart(rs));
    s.on('taps', (evs: TapEvent[]) => { if (!Array.isArray(evs)) return; this.sim?.add(evs); for (const e of evs) if (e[1] === this.room?.you && e[4]) this.confirmed.set(e[4], e[0]); });
    s.on('roundEnd', (re: RoundEnd) => this.onRoundEnd(re));
    s.on('matchEnd', (m: MatchEnd) => { if (tipsOn() && this.rs?.active.includes(this.room?.you ?? -1)) tipsFinished(); this.me = m; this.meAt = performance.now(); this.setView('matchEnd'); this.refreshUi(); });
    s.on('aborted', () => { this.setView('menu'); this.sim = null; this.re = null; this.status.textContent = 'The other players left. Waiting for more...'; this.refreshUi(); });
    s.on('kicked', () => { this.exit(); });
    s.on('chatMsg', (m: { username: string; msg: string }) => { this.chat.push({ u: String(m.username), m: String(m.msg) }); if (this.chat.length > 80) this.chat.shift(); this.renderChat(); });
    s.on('updateUsrObj', (u: { username: string; handshake: string; score: number; streak?: Streak }) => {
      if (this.acct && u.username === this.acct.username) { this.acct = { username: u.username, handshake: u.handshake, score: u.score }; saveAccount(this.acct); if (u.streak) this.streak = u.streak; this.meLine.textContent = this.meText(); this.hello.textContent = `Hi ${u.username}  (score ${u.score})`; }
    });
    s.on('highScores', (d: { scoreArr: ScoreRow[] }) => { this.scores = Array.isArray(d.scoreArr) ? d.scoreArr : []; if (this.S['scr-hs'] && !this.S['scr-hs'].hidden) this.renderScores(); if (this.active) { this.hail = true; net.emit('recentWinners', { window: 'day' }); } });
    s.on('sentTopPlayers', (d: { topPlayers: TopRow[] }) => { this.top = Array.isArray(d.topPlayers) ? d.topPlayers : []; this.renderScores(); });
    s.on('recentWinners', (d: { window: string; rows: WinRow[] }) => {
      if (!d || !(WIN_WINDOWS as readonly string[]).includes(d.window)) return;
      this.winners[d.window as WinWindow] = Array.isArray(d.rows) ? d.rows.filter((r) => r && typeof r.username === 'string').slice(0, 10).map((r) => ({ username: r.username, wins: Number(r.wins) || 0 })) : [];
      // hail the last-24-hours leader, the same name that tops the first high score tab (not the best streak ever)
      if (d.window === 'day' && this.hail) { this.hail = false; const t = this.winners.day?.[0]; if (this.active && t && !this.banner) this.say(`All hail ${t.username}!`); }
      if (this.S['scr-hs'] && !this.S['scr-hs'].hidden) this.renderScores();
    });
    s.on('banner', (d: { text: string }) => this.say(String(d.text)));
    net.onDisconnect.push(() => { if (this.active) { this.connLost = true; this.connEl.hidden = false; } });
    net.onConnect.push(() => { if (this.active && this.connLost) void this.reconnect(); });
  }
  /** the socket came back: log in again and take the same seat (the server holds it for 20 s) */
  private async reconnect() {
    this.connLost = false;
    const a = loadAccount(); const tok = loadToken();
    if (a && await this.login(a) && tok) { const r = await net.call('resume', { token: tok }); if (r?.ok) { this.connEl.hidden = true; return; } }
    this.connEl.hidden = true; this.room = null; this.sim = null; this.view = 'menu'; saveToken(null);
    if (this.acct) this.show('scr-choose'); else this.show('scr-name');
    this.nameMsg2.textContent = 'You were away too long. Join again.';
  }
  say(text: string) {
    if (/^Circle (Battle|Clash) Party every day/.test(text)) text = partyLine();
    this.banner = text; this.banEl.textContent = text; this.banEl.style.opacity = '1';
    clearTimeout(this.bannerTimer); this.bannerTimer = window.setTimeout(() => { this.banEl.style.opacity = '0'; this.banner = ''; }, 6500);
  }
  void_ = BANNERS;

  private setView(v: View) { this.view = v; this.viewT = 0; }
  private onRoundStart(rs: RoundStart) {
    const first = !this.rs || this.rs.id !== rs.id;
    this.rs = rs; this.re = null; this.me = null;
    if (!this.sim || this.sim.rs.id !== rs.id || first) { this.sim = new Sim(rs); this.ghosts = []; this.confirmed.clear(); this.shown = Array(rs.n).fill(0); }
    this.delay = Math.max(5, Math.min(16, Math.ceil((net.rtt / 2 + 45) / TICK_MS)));
    this.lastBeep = 99; this.env.fx.particles.length = 0;
    if (this.room && this.room.phase === 'lobby') this.room = { ...this.room, phase: 'count' }; // the room update follows; do not let the stale lobby state bounce us back
    this.stack = net.serverNow() - rs.goAt > 1000 ? 1 : STACK; // came back in the middle of a round: start low, the server knows the real number
    this.setView(net.serverNow() >= rs.goAt ? 'play' : 'count');
    this.refreshUi();
  }
  private onRoundEnd(re: RoundEnd) {
    this.re = re; this.finishSim(); this.setView('timeup');
    this.reEvents = this.sim ? [...this.sim.byTick.values()].flat() : [];
    this.env.audio.timeUp(); this.env.fx.flash = 0.4;
    if (this.sim) { const mine = re.counts.slice(0, this.rs?.n ?? 0).map((c, i) => c - (this.sim!.game.counts[i] ?? 0)); this.desync = mine.reduce((a, b) => a + Math.abs(b), 0); this.simCountsAtEnd = Array.from(this.sim.game.counts); }
    this.refreshUi();
  }
  private finishSim() { if (this.sim && this.rs) this.sim.advance(this.rs.roundTicks); }

  // ======================= per frame =======================
  update(dt: number) {
    this.viewT += dt;
    const inp = this.env.input;
    if (this.view === 'count' && this.rs) {
      const left = (this.rs.goAt - net.serverNow()) / 1000, sec = Math.ceil(left);
      if (sec !== this.lastBeep && sec >= 1 && sec <= 3) { this.lastBeep = sec; this.env.audio.beep(false); }
      if (left <= 0) { this.setView('play'); this.env.audio.beep(true); this.env.audio.music('round', this.rs.roundTicks / TICK_RATE, this.rs.speed); }
    }
    if (this.view === 'play' && this.sim && this.rs) {
      const target = Math.floor((net.serverNow() - this.rs.goAt) / TICK_MS) - this.delay;
      this.sim.advance(Math.max(0, target), (evs) => { for (const e of evs) if (e.type === 'place' && !this.env.muted()) this.env.audio.place(0.3 + 0.7 * Math.random()); });
      const q = inp.mouse.queue!, canTap = this.canTap();
      if (canTap) inp.repeat(dt);
      this.stack = refill(this.stack, (this.sim.game.counts[this.room!.you] ?? 0) / this.sim.game.cells, this.sim.game.maxR, this.sim.game.pace, dt); this.emptyT = Math.max(0, this.emptyT - dt);
      while (q.length) {
        const t = q.shift()!;
        if (!canTap) continue;
        if (this.stack < 1) { if (!t.held) this.emptyT = 0.35; continue; } // out of circles
        this.stack -= 1;
        const x = Math.round(t.x), y = Math.round(t.y), n = ++this.seq;
        net.emit('tap', { x, y, n });
        this.ghosts.push({ n, x, y, t0: performance.now(), seat: this.room!.you });
        if (this.ghosts.length > 60) this.ghosts.shift();
      }
      if (tipsOn() && canTap) this.coverTip(dt);
      if (this.sim.game.tick >= this.rs.roundTicks) this.setView('timeup');
    } else { inp.mouse.queue!.length = 0; }
    if (this.view === 'timeup' && this.viewT > 1.1 && this.re) this.setView('reveal');
    // smooth bars
    const g = this.sim?.game, n = this.rs?.n ?? 0, k = 1 - Math.pow(0.0001, dt * 1.6);
    if (g) for (let i = 0; i < n; i++) { const target = this.view === 'reveal' || this.view === 'timeup' ? (this.re?.pct[i] ?? 0) / 100 : g.counts[i] / g.cells; this.shown[i] = (this.shown[i] ?? 0) + (target - (this.shown[i] ?? 0)) * k; }
    // ghosts: drop when the server copy has fully swelled, or the tap never came back
    const T = this.sim ? this.sim.game.fillTicks : 70, now = performance.now();
    this.ghosts = this.ghosts.filter((gh) => {
      const age = now - gh.t0, ct = this.confirmed.get(gh.n);
      if (ct === undefined) return age < 1800;
      return !(this.sim && this.sim.game.tick >= ct + T * 0.97) && age < 3500;
    });
    inp.keyEdges.length = 0;
    if (now - this.lastSide > 150) { this.lastSide = now; this.renderSide(); }
  }
  /** first game: when somebody is ahead of you, say whose circles to cover (a few seconds, once a round) */
  private coverTip(dt: number) {
    const g = this.sim!.game, rs = this.rs!;
    if (g.tick < 5) { this.tipSeat = -1; this.tipT = 0; }
    if (this.tipSeat < 0 && g.tick > 2.5 * TICK_RATE) { this.tipSeat = leaderToCover(g.counts, rs.active, this.room!.you, g.cells); this.tipT = 0; }
    if (this.tipSeat >= 0) this.tipT += dt;
  }
  canTap() { const me = this.room?.you ?? -1; return !!this.rs && me >= 0 && this.rs.active.includes(me) && this.view === 'play'; }

  // ======================= UI refresh =======================
  get onBreak() { return !!this.room?.players.find((p) => p.seat === this.room!.you)?.onBreak; }
  private isWide() { return innerWidth / innerHeight > 1.25 && (innerWidth - Math.min(innerWidth, innerHeight * 1080 / 1920)) / 2 >= 230; }
  private refreshUi() {
    if (!this.active) return;
    const r = this.room;
    if (!r) { this.leaveBtn.hidden = true; this.nextBox.hidden = true; this.dock.hidden = true; return; }
    const brk = this.onBreak, lobby = r.phase === 'lobby' || brk; // somebody on a break always sees the lobby-style screen
    if (lobby) { this.lobbyTitle.textContent = r.kind === 'main' ? 'MAIN ROOM' : 'PRIVATE GAME'; this.renderLobby(); this.show('scr-lobby'); if (this.view !== 'menu') this.setView('menu'); }
    else { if (!this.S['scr-hs'].hidden) { /* keep */ } else this.show(null); if (this.view === 'menu') this.setView(r.phase === 'matchEnd' && this.me ? 'matchEnd' : this.sim && this.rs ? (net.serverNow() >= this.rs.goAt ? 'play' : 'count') : 'wait'); }
    this.leaveBtn.hidden = lobby; this.renderChat(); this.renderNext();
    const wide = this.isWide() && !lobby; this.wide = wide;
    this.sideL.hidden = !wide; this.sideR.hidden = !wide; this.sideBreak.hidden = !(wide && this.view === 'matchEnd' && !brk);
    this.layoutSides(); this.renderSide(true); this.layoutDock();
  }
  /** phones: chat + TAKE A BREAK under the match-end screen; the picker box sits right above it. Computers keep the side panel and the 68% spot. */
  private layoutDock() {
    const w = this.myWin(); for (const b of [this.brag, this.sideBrag]) { const t = 'SEND A FRIEND: BEAT ME'; if (b.hidden === !!w) { b.hidden = !w; b.textContent = t; } }
    const r = this.room, cr = this.env.canvas.getBoundingClientRect();
    const show = !!r && this.view === 'matchEnd' && r.phase === 'matchEnd' && !this.onBreak && !this.wide;
    if (this.dock.hidden === show) this.dock.hidden = !show;
    this.nextBox.classList.toggle('dk', show);
    let topPx = cr.top + cr.height * 0.9;
    if (show) {
      const vv = window.visualViewport, kb = vv ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0;
      this.dock.style.setProperty('--kb', kb + 'px'); this.dock.style.setProperty('--ch', Math.round(Math.min(120, Math.max(52, innerHeight * 0.12))) + 'px');
      const d = this.dock.getBoundingClientRect(); topPx = d.top;
      this.nextBox.style.visibility = kb > 80 ? 'hidden' : ''; // while the keyboard is up the picker steps aside
      if (!this.nextBox.hidden) { this.nextBox.style.top = 'auto'; this.nextBox.style.bottom = (innerHeight - d.top + 6) + 'px'; if (kb <= 80) topPx = this.nextBox.getBoundingClientRect().top; }
    } else if (!this.nextBox.hidden) { this.nextBox.style.visibility = ''; this.nextBox.style.bottom = 'auto'; this.nextBox.style.top = (cr.top + cr.height * 0.68) + 'px'; }
    this.mlay = { docked: show, nextInY: (topPx - cr.top) / (cr.height / geo.CH) - 36 };
  }
  private renderLobby() {
    const r = this.room!; this.shareBox.hidden = r.kind !== 'private';
    this.linkInput.textContent = this.link; this.shareBtn.textContent = typeof navigator.share === 'function' ? 'SHARE LINK' : 'COPY LINK';
    this.plist.replaceChildren();
    for (const p of r.players) {
      const row = el('div', 'pl'); const d = el('span', 'dot'); d.style.background = COLORS[p.seat]; row.appendChild(d);
      row.appendChild(el('span', 'nm', p.name + (p.seat === r.you ? ' (you)' : '')));
      const tags = [p.host ? 'HOST' : '', p.bot ? 'COMPUTER' : '', !p.connected ? 'away...' : '', p.onBreak ? 'on a break' : '', p.watching ? 'watching' : ''].filter(Boolean).join(' ');
      if (tags) row.appendChild(el('span', 'tag', tags)); this.plist.appendChild(row);
    }
    this.meLine.textContent = this.meText(); this.meLine.hidden = this.onBreak;
    const n = r.players.length;
    const brk = this.onBreak; this.breakBtn.hidden = !(brk || (r.kind === 'main' && r.phase === 'lobby'));
    this.breakBtn.textContent = brk ? "I'M BACK" : 'TAKE A BREAK'; this.breakBtn.className = 'btn ' + (brk ? 'yes' : 'ghost');
    this.status.textContent = brk ? "You are on a break. Tap I'M BACK to play the next round." : n < 2 ? (r.kind === 'main' ? 'Get ready...' : 'Waiting for friends to join (you need 2 or more)...') : r.startsIn !== undefined ? `Starting soon (${n} players)...` : 'Get ready...';
    this.setBox.replaceChildren(); this.setBox.hidden = brk;
    const sz = r.settings.size, rd = r.settings.round, host = this.iAmHost && r.kind === 'private' && r.phase === 'lobby';
    if (r.kind === 'private') {
      this.setBox.appendChild(el('h3', '', 'CIRCLE SIZE')); this.setBox.appendChild(this.chips([['small', 'SMALL'], ['medium', 'MEDIUM'], ['large', 'LARGE']], sz, host, (v) => net.emit('settings', { size: v })));
      this.setBox.appendChild(el('h3', '', 'SPEED')); this.setBox.appendChild(this.chips([['slow', 'SLOW'], ['medium', 'MEDIUM'], ['fast', 'FAST']], r.settings.speed, host, (v) => net.emit('settings', { speed: v })));
      this.setBox.appendChild(el('h3', '', 'PACE')); this.setBox.appendChild(this.chips([['random', 'RANDOM'], ['normal', 'NORMAL'], ['rapid', 'RAPID'], ['slow', 'SLOW']], r.settings.pace ?? 'random', host, (v) => net.emit('settings', { pace: v })));
      this.setBox.appendChild(el('h3', '', 'ROUND TIME')); this.setBox.appendChild(this.chips(ROUND_CHOICES.map((x) => [String(x), x + 's'] as [string, string]), String(rd), host, (v) => net.emit('settings', { round: Number(v) })));
      this.setBox.appendChild(el('h3', '', 'A GAME IS')); this.setBox.appendChild(this.chips([['1', 'ONE ROUND'], ['5', 'BEST OF 5']], String(r.settings.best), host, (v) => net.emit('settings', { best: Number(v) })));
      if (!host) this.setBox.appendChild(el('p', 'dim', 'The host picks the settings.'));
      const bot = r.players.find((p) => p.bot);
      if (host) {
        this.botBtn = btn(bot ? 'REMOVE THE COMPUTER' : 'ADD A COMPUTER', 'ghost'); this.botBtn.id = 'bot-btn'; this.botBtn.disabled = !bot && !r.canAddBot;
        this.botBtn.onclick = () => net.emit(bot ? 'removeBot' : 'addBot'); this.setBox.appendChild(this.botBtn);
      }
    } else this.setBox.appendChild(el('p', 'dim', `${sz} circles, ${r.settings.speed} speed, ${rd} seconds. Every round is its own game. The winner picks the next one.`));
  }
  private chips(opts: [string, string][], cur: string, enabled: boolean, onPick: (v: string) => void) {
    const row = el('div', 'chips');
    for (const [v, l] of opts) { const c = el('button', 'chip' + (v === cur ? ' on' : ''), l); c.type = 'button'; c.disabled = !enabled; c.dataset.v = v; c.onclick = () => onPick(v); row.appendChild(c); }
    return row;
  }
  private renderChat() {
    for (const box of [this.chatBox, this.sideChat, this.dockLog]) {
      box.replaceChildren();
      for (const m of this.chat.slice(-30)) {
        if (m.u === 'CB') box.appendChild(el('div', 'note', m.m));
        else { const d = el('div'); d.appendChild(el('b', '', m.u + ': ')); d.appendChild(document.createTextNode(m.m)); box.appendChild(d); }
      }
      box.scrollTop = box.scrollHeight;
    }
  }
  private renderNext() {
    const r = this.room; this.nextBox.replaceChildren();
    const show = !!r && this.view === 'matchEnd' && r.phase === 'matchEnd' && r.picker >= 0;
    this.nextBox.hidden = !show; if (!show || !r) return;
    const mine = r.picker === r.you, who = r.players.find((p) => p.seat === r.picker)?.name ?? '';
    this.nextBox.appendChild(el('h3', 'pick', mine ? 'YOU PICK THE NEXT GAME (or it is random)' : `${who} is picking the next game`));
    const row = (label: string, chips: HTMLElement) => { const d = el('div', 'nrow'); d.appendChild(el('span', 'nl', label)); d.appendChild(chips); this.nextBox.appendChild(d); };
    row('SIZE', this.chips([['small', 'SMALL'], ['medium', 'MEDIUM'], ['large', 'LARGE']], r.settings.size, mine, (v) => net.emit('settings', { size: v })));
    row('SPEED', this.chips([['slow', 'SLOW'], ['medium', 'MEDIUM'], ['fast', 'FAST']], r.settings.speed, mine, (v) => net.emit('settings', { speed: v })));
    row('PACE', this.chips([['random', 'RANDOM'], ['normal', 'NORMAL'], ['rapid', 'RAPID'], ['slow', 'SLOW']], r.settings.pace ?? 'random', mine, (v) => net.emit('settings', { pace: v })));
    row('TIME', this.chips(ROUND_CHOICES.map((x) => [String(x), x + 's'] as [string, string]), String(r.settings.round), mine, (v) => net.emit('settings', { round: Number(v) })));
  }
  private layoutSides() {
    const cw = Math.min(innerWidth, innerHeight * 1080 / 1920), side = Math.max(160, (innerWidth - cw) / 2 - 24);
    this.sideL.style.setProperty('--sw', side + 'px'); this.sideR.style.setProperty('--sw', side + 'px');
    this.sideL.style.left = '12px'; this.sideR.style.right = '12px';
    this.sideInfo.textContent = this.room?.kind === 'private' ? 'Share this link:' : 'Main room'; this.sideLink.hidden = this.room?.kind !== 'private'; this.sideLink.textContent = this.link;
  }
  /** names and scores beside the board on a computer */
  private renderSide(force = false) {
    if (this.sideL.hidden && !force) return; if (this.sideL.hidden) return;
    const r = this.room, rs = this.rs; if (!r) return;
    this.sideL.replaceChildren();
    this.sideL.appendChild(el('h3', '', this.re && (this.view === 'reveal' || this.view === 'timeup') ? 'THIS ROUND' : 'SCORES'));
    const g = this.sim?.game;
    for (const p of r.players) {
      const row = el('div', 'pl'); const d = el('span', 'dot'); d.style.background = COLORS[p.seat]; row.appendChild(d);
      row.appendChild(el('span', 'nm', p.name + (p.seat === r.you ? ' (you)' : '')));
      const inRound = rs?.active.includes(p.seat);
      const pct = this.re && (this.view === 'reveal' || this.view === 'timeup') ? this.re.pct[p.seat] : g && inRound ? Math.round((g.counts[p.seat] / g.cells) * 1000) / 10 : null;
      row.appendChild(el('span', 'pc', pct === null ? '' : pct.toFixed(1) + '%'));
      row.appendChild(el('span', 'tag', '*'.repeat(p.wins)));
      this.sideL.appendChild(row);
    }
  }

  // ======================= drawing =======================
  draw(time: number, sx: number, sy: number) {
    const { R, fx } = this.env, c = R.ctx;
    R.begin(sx, sy);
    const menu = this.view === 'menu' || this.view === 'wait' || !this.sim;
    const g = menu ? this.env.backdrop() : this.sim!.game;
    R.sync(g);
    R.drawArena(g, fx, [], time);
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (menu) { R.dimBoard(0.8); this.centerText(this.view === 'wait' ? 'NEXT ROUND SOON' : '', 0); return; }
    this.drawGhosts(g);
    const over = this.view === 'reveal' || this.view === 'matchEnd';
    if (over) R.dimBoard(0.78); else if (this.view === 'timeup') R.dimBoard(0.12);
    if (fx.flash > 0) { c.fillStyle = `rgba(255,255,255,${fx.flash * 0.3})`; c.fillRect(geo.ax, geo.ay, geo.bw, geo.bh); }
    const rs = this.rs!, left = Math.max(0, (g.roundTicks - g.tick) / TICK_RATE);
    const crit = this.view === 'play' && left <= 5 && left > 0;
    if (crit) {
      const ph = 1 - (left % 1); R.vignette(0.35 + 0.65 * Math.pow(Math.max(0, 1 - ph), 2) * (1 + (5 - left) * 0.12));
      c.save(); c.beginPath(); c.rect(geo.ax, geo.ay, geo.bw, geo.bh); c.clip(); c.globalAlpha = 0.1 + 0.07 * (1 - ph);
      R.text(String(Math.ceil(left)), geo.CW / 2, geo.ay + geo.bh / 2, 700 + 120 * (1 - ph), '#ff3b3b', 'center', 0); c.restore();
    }
    if (!over) R.hudOnline(g, this.shown, rs.round, this.re?.wins ?? rs.wins, rs.names, rs.active, this.env.audio.muted, [[rs.size.toUpperCase(), 'size'], [rs.speed.toUpperCase(), 'speed'], [`${Math.round(rs.roundTicks / TICK_RATE)}s`, 'round']], left, rs.best);
    if (this.view === 'count') this.drawCount();
    else if (this.view === 'timeup') R.text('TIME!', geo.CW / 2, geo.CH / 2, 200, '#fff', 'center', 50);
    else if (this.view === 'reveal') this.drawReveal();
    else if (this.view === 'matchEnd') this.drawMatchEnd();
    if (this.view === 'play' && !this.canTap()) { this.rrectBanner(this.rs!.active.includes(this.room?.you ?? -1) ? '' : 'WATCHING - you play next round'); }
    if ((this.view === 'play' && this.canTap()) || (this.view === 'count' && rs.active.includes(this.room?.you ?? -1))) this.drawStack(this.view === 'count' ? STACK : this.stack);
    if (this.view === 'play' && tipsOn() && this.canTap() && this.tipSeat >= 0 && this.tipT < 3.5) { const nm = NAMES[this.tipSeat]; this.rrectBanner(`${nm} IS WINNING. COVER ${nm}!`, COLORS[this.tipSeat]); }
    if (this.view === 'play' && !this.env.touchDev() && this.canTap() && this.env.input.pointerSeen) this.drawDot();
  }
  /** your circles, top of the board: full ones, the next one filling up; shakes red when you tap with none left */
  private drawStack(n: number) {
    const { R } = this.env, c = R.ctx, me = this.room!.you, r = 24, step = 66, e = this.emptyT, x0 = geo.CW / 2 - (STACK - 1) * step / 2 + (e > 0 ? Math.sin(e * 60) * 10 : 0), y = geo.ay + 52;
    c.setTransform(1, 0, 0, 1, 0, 0);
    R.rrect(x0 - 48, y - 40, (STACK - 1) * step + 96, 80, 40); c.fillStyle = e > 0 ? 'rgba(170,0,0,0.8)' : 'rgba(0,0,0,0.62)'; c.fill();
    for (let i = 0; i < STACK; i++) {
      const f = Math.min(1, Math.max(0, n - i)), x = x0 + i * step;
      c.beginPath(); c.arc(x, y, r, 0, 7); c.lineWidth = 3; c.strokeStyle = f >= 1 ? '#fff' : 'rgba(255,255,255,0.4)'; c.stroke();
      if (f > 0) { c.globalAlpha = f >= 1 ? 1 : 0.45; c.beginPath(); c.arc(x, y, (r - 3) * f, 0, 7); c.fillStyle = COLORS[me]!; c.fill(); c.globalAlpha = 1; }
    }
  }
  private drawDot() {
    const c = this.env.R.ctx, m = this.env.input.mouse, me = this.room?.you ?? 0;
    c.setTransform(1, 0, 0, 1, 0, 0); c.beginPath(); c.arc(geo.ax + m.x * geo.s, geo.ay + m.y * geo.s, 9, 0, 7); c.fillStyle = COLORS[me]; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke();
  }
  private rrectBanner(t: string, col = '#ffe81a') {
    if (!t) return; const { R } = this.env, c = R.ctx;
    R.rrect(geo.ax + 40, geo.ay + geo.bh - 150, geo.bw - 80, 110, 20); c.fillStyle = 'rgba(0,0,0,0.78)'; c.fill();
    R.fitText(t, geo.CW / 2, geo.ay + geo.bh - 95, 42, geo.bw - 120, col, 'center');
  }
  private centerText(t: string, dy: number) { if (t) this.env.R.text(t, geo.CW / 2, geo.CH / 2 + dy, 70, '#fff', 'center', 0); }
  private drawGhosts(g: Game) {
    const { R } = this.env, c = R.ctx, now = performance.now(), T = g.fillTicks * TICK_MS;
    c.save(); c.beginPath(); c.rect(geo.ax, geo.ay, geo.bw, geo.bh); c.clip(); c.translate(geo.ax, geo.ay); c.scale(geo.s, geo.s);
    for (const gh of this.ghosts) {
      const a = Math.min(1, (now - gh.t0) / T), r = g.maxR * balloonEase(Math.max(a, 0.02));
      c.beginPath(); c.arc(gh.x, gh.y, r, 0, 7); c.fillStyle = COLORS[gh.seat]; c.fill(); c.lineWidth = 2; c.strokeStyle = 'rgba(0,0,0,0.28)'; c.stroke();
      drawSymbol(c, gh.seat, gh.x, gh.y, Math.min(14, r * 0.17), 'rgba(255,255,255,0.55)', 3);
    }
    c.restore();
  }
  private drawCount() {
    const { R } = this.env, c = R.ctx, left = (this.rs!.goAt - net.serverNow()) / 1000;
    const n = Math.ceil(left), label = n > 0 ? String(Math.min(3, n)) : 'GO!', f = n > 0 ? 1 - (left % 1 || 1) : -left, s = 1 + 0.5 * Math.pow(1 - Math.min(1, Math.max(0, f) * 2.2), 2);
    c.save(); c.translate(geo.CW / 2, geo.CH / 2); c.scale(s, s); R.text(label, 0, 0, 300, n > 0 ? '#fff' : YELLOW, 'center', 40); c.restore();
    const q = this.rs!; // what this game is like: it changes every time
    if (q.best === 1) R.fitText(`${q.size.toUpperCase()} CIRCLES, ${q.speed.toUpperCase()} SPEED, ${Math.round(q.roundTicks / TICK_RATE)} SECONDS`, geo.CW / 2, geo.CH / 2 - 230, 54, geo.bw - 60, YELLOW, 'center');
    else R.text(`ROUND ${q.round}`, geo.CW / 2, geo.CH / 2 - 230, 54, '#fff', 'center', 0);
    const P = q.pace && PACE_WORDS[q.pace]; // a special round: say so, big
    if (P) { R.rrect(geo.ax + 40, geo.CH / 2 - 480, geo.bw - 80, 190, 24); c.fillStyle = P.back; c.fill(); R.fitText(P.name, geo.CW / 2, geo.CH / 2 - 412, 104, geo.bw - 130, '#fff', 'center'); R.fitText(P.what, geo.CW / 2, geo.CH / 2 - 328, 44, geo.bw - 130, '#fff', 'center'); }
    if (!this.rs!.active.includes(this.room?.you ?? -1)) this.rrectBanner('WATCHING - you play next round');
    else if (tipsOn()) {
      R.rrect(geo.ax + 40, geo.CH / 2 + 215, geo.bw - 80, 250, 24); c.fillStyle = 'rgba(0,0,0,0.78)'; c.fill();
      R.fitText('NEW CIRCLES COVER OLD ONES', geo.CW / 2, geo.CH / 2 + 270, 56, geo.bw - 130, YELLOW, 'center');
      R.fitText('MOST COLOR WINS', geo.CW / 2, geo.CH / 2 + 342, 56, geo.bw - 130, '#fff', 'center');
      R.fitText('own more of the board, get more circles', geo.CW / 2, geo.CH / 2 + 412, 44, geo.bw - 130, '#ccc', 'center');
    }
  }
  private drawReveal() {
    const { R } = this.env, c = R.ctx, re = this.re!; c.setTransform(1, 0, 0, 1, 0, 0);
    const T = 2.4, k = Math.min(1, this.viewT / T), e = 1 - Math.pow(1 - k, 3), done = this.viewT > T;
    if (this.rs?.best !== 1) R.text(`ROUND ${re.round} / ${MAX_ROUNDS}`, geo.CW / 2, 170, 42, '#fff', 'center', 0, 400);
    const names = re.names, act = re.active;
    if (done) {
      const w = re.winners, t = w.length ? names[w[0]] + ' WINS' : 'NOBODY SCORED';
      const col = w.length === 1 ? COLORS[w[0]] : '#fff', pop = 1 + 0.15 * Math.max(0, 1 - (this.viewT - T) * 4);
      c.save(); c.translate(geo.CW / 2, 270); c.scale(pop, pop); R.fitText(t, 0, 0, 96, 960, col, 'center'); c.restore();
      if (w.length === 1 && re.winByPerc > 0) R.text(`won by ${re.winByPerc}%`, geo.CW / 2, 350, 44, '#fff', 'center', 0, 400);
    } else R.text('COUNTING...', geo.CW / 2, 270, 80, '#fff', 'center', 0);
    const n = act.length, rowH = Math.min(210, 1200 / n), y0 = 400, mx = Math.max(...act.map((i) => re.pct[i]), 1);
    act.forEach((i, k2) => {
      const y = y0 + k2 * rowH, col = COLORS[i], win = done && re.winners.includes(i), l1 = y + rowH * 0.24, bh = Math.min(50, rowH * 0.3), by = y + rowH * 0.5;
      c.beginPath(); c.arc(112, l1, Math.min(32, rowH * 0.17), 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, 112, l1, 10, 'rgba(255,255,255,0.8)', 3);
      R.fitText(names[i], 165, l1, 42, 430, '#fff');
      for (let w = 0; w < (re.wins[i] ?? 0); w++) { c.beginPath(); c.arc(640 + w * 32, l1, 11, 0, 7); c.fillStyle = col; c.fill(); c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke(); }
      R.text(`${(re.pct[i] * e).toFixed(1)}%`, 1010, l1, 48, '#fff', 'right', win ? 14 : 0);
      const len = (re.pct[i] / mx) * e * 940;
      R.rrect(70, by, 940, bh, 12); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fill();
      if (len > 4) { c.save(); R.rrect(70, by, Math.max(len, 24), bh, 12); if (win) { c.shadowColor = col; c.shadowBlur = 30; } c.fillStyle = col; c.fill(); if (win) { c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke(); } c.restore(); }
    });
    if (done && !re.matchOver) { R.text('next round starting...', geo.CW / 2, 1840, 38, '#aaa', 'center', 0, 400); if (this.room?.kind === 'main') R.fitText('first to 3 rounds picks the next game', geo.CW / 2, 1890, 30, 960, '#aaa', 'center', 400); }
  }
  private drawMatchEnd() {
    const { R } = this.env, c = R.ctx, m = this.me!; c.setTransform(1, 0, 0, 1, 0, 0);
    const dk = this.mlay.docked; // phones: compact, chat sits under it
    const none = !m.winners.length, col = none ? '#fff' : COLORS[m.winners[0]];
    c.save(); R.fitText(none ? 'NOBODY SCORED' : `${m.names[m.winners[0]]} WINS!`, geo.CW / 2, dk ? 205 : 225, (dk ? 92 : 104) + Math.sin(this.viewT * 4) * 3, 980, col, 'center'); c.restore();
    const one = m.best === 1, line = this.beat && this.myWin() ? `YOU WON TOO. TELL ${this.beat.toUpperCase()}!` : none || one ? '' : 'MATCH WINNER';
    R.text(line, geo.CW / 2, dk ? 275 : 318, dk ? 36 : 40, '#fff', 'center', 0, 400);
    const act = m.active, cols = Math.min(3, act.length), cw = 1000 / cols, y0 = dk ? 355 : 420, rowH = dk ? 235 : 300;
    act.forEach((i, k) => {
      const x = 40 + (k % cols) * cw + cw / 2, y = y0 + Math.floor(k / cols) * rowH, win = m.winners.includes(i);
      if (dk) {
        c.save(); if (win) { c.shadowColor = COLORS[i]; c.shadowBlur = 30; } c.beginPath(); c.arc(x, y + 20, win ? 36 : 28, 0, 7); c.fillStyle = COLORS[i]; c.fill(); c.restore();
        drawSymbol(c, i, x, y + 20, win ? 13 : 10, 'rgba(255,255,255,0.8)', 4);
        R.text(one ? `${m.avgPct[i]!.toFixed(1)}%` : String(m.wins[i]), x, y + 84, win ? 62 : 52, '#fff', 'center', win ? 20 : 0);
        R.fitText(m.names[i], x, y + 136, 34, cw - 24, '#fff', 'center');
        if (!one) R.text(`${m.avgPct[i].toFixed(1)}%`, x, y + 176, 32, '#aaa', 'center', 0, 400);
        return;
      }
      c.save(); if (win) { c.shadowColor = COLORS[i]; c.shadowBlur = 30; } c.beginPath(); c.arc(x, y + 20, win ? 40 : 32, 0, 7); c.fillStyle = COLORS[i]; c.fill(); c.restore();
      drawSymbol(c, i, x, y + 20, win ? 14 : 11, 'rgba(255,255,255,0.8)', 4);
      R.text(one ? `${m.avgPct[i]!.toFixed(1)}%` : String(m.wins[i]), x, y + 100, win ? 78 : 64, '#fff', 'center', win ? 24 : 0);
      R.fitText(m.names[i], x, y + 160, 38, cw - 24, '#fff', 'center');
      if (!one) R.text(`${m.avgPct[i].toFixed(1)}%`, x, y + 210, 38, '#aaa', 'center', 0, 400);
    });
    const namesBottom = y0 + (Math.ceil(act.length / cols) - 1) * rowH + (dk ? 200 : 230);
    const secs = Math.max(0, Math.ceil(m.nextIn / 1000 - (performance.now() - this.meAt) / 1000));
    const ny = dk ? Math.max(this.mlay.nextInY, namesBottom + 26) : (this.room?.picker ?? -1) >= 0 ? 1225 : 1780;
    this.mdraw = { namesBottom, nextIn: ny };
    R.text(secs > 0 ? `next game in ${secs}` : 'next game starting...', geo.CW / 2, ny, 42, '#fff', 'center');
  }

  // ======================= test hooks =======================
  debug() {
    const g = this.sim?.game;
    return {
      active: this.active, settings: this.room?.settings ?? null, view: this.view, phase: this.room?.phase ?? null, code: this.room?.code ?? null, you: this.room?.you ?? -1, players: this.room?.players.map((p) => ({ name: p.name, seat: p.seat, bot: p.bot, wins: p.wins })) ?? [],
      tick: g?.tick ?? 0, counts: g ? Array.from(g.counts) : [], cells: g?.cells ?? 0, rebuilds: this.sim?.rebuilds ?? 0, ghosts: this.ghosts.length, delay: this.delay, rtt: net.rtt, offset: net.offset,
      re: this.re, me: this.me, tip: this.tipSeat, stack: this.stack, desync: this.desync, reEvents: this.reEvents, simCountsAtEnd: this.simCountsAtEnd, brag: !this.brag.hidden || !this.sideBrag.hidden, rs: this.rs ? { id: this.rs.id, round: this.rs.round, size: this.rs.size, speed: this.rs.speed, pace: this.rs.pace, active: this.rs.active } : null, streak: this.streak, account: this.acct?.username ?? null, onBreak: this.onBreak, lay: this.layDebug(), chatFocus: document.activeElement === this.dockInput || document.activeElement === this.chatInput, dockValue: this.dockInput.value,
    };
  }
  /** px geometry of everything on the match-end screen, for the overlap checks */
  private layDebug() {
    const cr = this.env.canvas.getBoundingClientRect(), k = cr.height / geo.CH, box = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return e.hidden || e.style.visibility === 'hidden' ? null : { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    return { docked: this.mlay.docked, namesBottom: cr.top + this.mdraw.namesBottom * k, nextInTop: cr.top + (this.mdraw.nextIn - 21) * k, nextInBottom: cr.top + (this.mdraw.nextIn + 21) * k, next: box(this.nextBox), dock: box(this.dock), vh: innerHeight, vw: innerWidth };
  }
  dropSocket() { net.socket.io.engine?.close(); }
  tapAt(x: number, y: number) { this.env.input.mouse.queue!.push({ x, y }); }
}
export const _unused = { sizeRadius, DT };
