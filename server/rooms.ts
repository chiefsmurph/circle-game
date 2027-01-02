// Rooms: one main room (a second opens when it is full) and private friend games. The server owns the game:
// it runs the shared engine at fixed 60 Hz steps, decides ownership and the winner, and rebroadcasts every tap
// with its tick so clients replay the same engine.
import { listed } from './names';
import type { Server, Socket } from 'socket.io';
import { randomBytes } from 'node:crypto';
import { createBot, HABITS, type Habit, botStep, Bot, nextSkill, START_SKILL, START_USE, nextUse, gameSpread } from '../shared/engine/bot';
import { LEND, type Pace, PACES, randomPace, refill, STACK } from '../shared/engine/stack';
import { ARENAS, DT, MAX_ROUNDS, TICK_RATE, WINS_NEEDED } from '../shared/engine/config';
import { createGame, Game, PlayerInput, shownPct, step, winnerOf } from '../shared/engine/game';
import { matchWinner } from '../shared/engine/match';

import { mulberry32 } from '../shared/engine/rng';
import {
  BANNERS, BOT_NAMES, CHAT_MAX, DEFAULT_ROOM_SETTINGS, GRACE_MS, MAX_SEATS, MAX_TAP_QUEUE, TAP_BURST, TAP_REFILL, MatchEnd, Phase, PlayerInfo, ROUND_CHOICES,
  RoomSettings, RoomState, RoundEnd, RoundStart, SizeName, TapEvent, WinRow, WinWindow,
} from '../shared/protocol';
import { dateLabel, Store } from './store';

export interface Timings {
  countMs: number; lobbyMs: number; revealMs: number; matchEndMs: number; gameEndMs: number; gameRevealMs: number; breakMs: number; winnersCacheMs: number; botJoinMin: number; botJoinMax: number; graceMs: number;
  /** tests only: shorten rounds (seconds) regardless of the room setting */
  roundSecondsOverride?: number;
}
export const DEFAULT_TIMINGS: Timings = { countMs: 3000, lobbyMs: 6000, revealMs: 6500, matchEndMs: 25000, gameEndMs: 7000, gameRevealMs: 3600, breakMs: 600_000, winnersCacheMs: 5000, botJoinMin: 400, botJoinMax: 2900, graceMs: GRACE_MS };

export interface Streak { cur: { games: number; points: number }; top: { games: number; points: number } }
export interface Ctx { io: Server; store: Store; timings: Timings; rooms: Rooms }

export interface Conn {
  socket: Socket; id: string; username: string | null; score: number;
  room: Room | null; seat: number; token: string | null;
}
export interface Seat {
  seat: number; name: string; bot: Bot | null; botLeaving: boolean; conn: Conn | null; token: string; username: string | null;
  grace: NodeJS.Timeout | null; left: boolean; inRound: boolean; onBreak: boolean; breakAt: number; breakTimer: NodeJS.Timeout | null;
  stack: number; use: number; // circles left right now, and how much of the stack they use (1 = never sits full)
  tapTicks: number[]; // when this person tapped this round (their speed)
  queue: { x: number; y: number; n: number }[]; held: boolean; tokens: number; refilled: number;
}

const TICK_MS = 1000 / TICK_RATE;
const ARENA = ARENAS.tall;
const FILL_TO = 4; // two players is only reflexes; with four you have to choose whom to cover (John 12/31)
const USUAL = 2; // circles a second of somebody who uses their whole stack in an even game
const SRV_BURST = TAP_BURST + 3, SRV_REFILL = TAP_REFILL + 1; // a little looser than the client, so taps bunched up by the network still count
const rid = (n: number) => randomBytes(n).toString('hex');

export class Room {
  seats: (Seat | null)[] = Array(MAX_SEATS).fill(null);
  phase: Phase = 'lobby';
  settings: RoomSettings = { ...DEFAULT_ROOM_SETTINGS };
  hostSeat = -1;
  game: Game | null = null;
  goAt = 0;
  roundNo = 0;
  wins = Array(MAX_SEATS).fill(0) as number[];
  won: number[] = []; // who won each round, in order
  totals = Array(MAX_SEATS).fill(0) as number[]; // sum of per-round percentages
  roundsPlayed = 0;
  log: TapEvent[] = [];
  pending: TapEvent[] = [];
  active: number[] = [];
  timer: NodeJS.Timeout | null = null;
  startTimer: NodeJS.Timeout | null = null; startsAt = 0;
  botTimer: NodeJS.Timeout | null = null;
  roundTicks = 0;
  chatBucket = new Map<number, { t: number; n: number }>();
  closed = false;
  lastHumans = 0;
  gameId = rid(6);
  spread = 0.15; // this game's amount of randomness in the computers' tapping speed
  filling = false;
  picked = false; // somebody chose the next game's settings on this end screen
  winnerSeat = -1; // main room, after a match: the human who won it picks the next game's settings
  resetAfter = false; // a bot left mid-round: start a fresh match after this round
  rng = mulberry32((Date.now() & 0xffffff) | 1);

  constructor(public ctx: Ctx, public code: string, public kind: 'main' | 'private') {}

  get chan() { return 'room:' + this.code; }
  get io() { return this.ctx.io; }
  get T() { return this.ctx.timings; }

  // ---------- membership ----------
  seatList() { return this.seats.filter((s): s is Seat => !!s); }
  present() { return this.seatList().filter((s) => !s.left); }
  humans() { return this.present().filter((s) => !s.bot); }
  /** humans who are not on a break: they are the ones who count for the computer rule and for starting rounds */
  activeHumans() { return this.humans().filter((s) => !s.onBreak); }
  connectedHumans() { return this.activeHumans().filter((s) => s.conn); }
  /** everybody who would be in the next round */
  playable() { return this.present().filter((s) => !s.onBreak); }
  /** main room: a seat that has been on break past the limit (it is released when somebody needs the place) */
  staleBreak(): Seat | undefined { return this.kind === 'main' ? this.seatList().find((s) => s.onBreak && !s.left && Date.now() - s.breakAt >= this.T.breakMs) : undefined; }
  bots() { return this.present().filter((s) => s.bot); }
  free() { return this.seats.findIndex((s) => !s); }
  isFull() { return this.free() < 0; }
  isEmpty() { return this.humans().length === 0; }

  join(conn: Conn): { ok: true; seat: number } | { ok: false; error: string } {
    // same account already seated here -> take over that seat (a reconnect from another tab / device)
    if (conn.username) {
      const dup = this.humans().find((s) => s.username === conn.username);
      if (dup) { this.rebind(dup, conn); return { ok: true, seat: dup.seat }; }
    }
    // a main room keeps one seat for humans: a lone bot gives its place away
    let i = this.free();
    if (i < 0 && this.kind === 'main') { const b = this.bots().find((x) => x.botLeaving) ?? this.bots()[0]; if (b) { this.removeSeat(b.seat, true); i = this.free(); } }
    if (i < 0 && this.kind === 'main') { const b = this.staleBreak(); if (b) { this.kickBreak(b); i = this.free(); } }
    if (i < 0) return { ok: false, error: 'room is full' };
    const token = rid(12);
    const s: Seat = { seat: i, name: conn.username ?? 'player', bot: null, botLeaving: false, conn, token, username: conn.username, grace: null, left: false, inRound: false, onBreak: false, breakAt: 0, breakTimer: null, queue: [], tapTicks: [], stack: STACK, use: START_USE, held: false, tokens: SRV_BURST, refilled: Date.now() };
    this.seats[i] = s; conn.room = this; conn.seat = i; conn.token = token;
    conn.socket.join(this.chan);
    if (this.hostSeat < 0 && this.kind === 'private') this.hostSeat = i;
    this.rooms.register(token, this, i);
    const u = conn.username; if (u && !this.rooms.rates.has(u)) this.ctx.store.profile(u).then((p) => { if (p.speed && !this.rooms.rates.has(u)) this.rooms.rates.set(u, p.speed); }).catch(() => {}); // their usual speed from earlier days
    this.note(`${s.name} (${conn.score}) just joined.`);
    this.afterMembership(true);
    this.sendFullTo(conn);
    return { ok: true, seat: i };
  }
  get rooms() { return this.ctx.rooms; }

  private rebind(s: Seat, conn: Conn) {
    if (s.conn && s.conn !== conn) { const old = s.conn; s.conn = null; old.room = null; old.seat = -1; old.socket.leave(this.chan); old.socket.emit('kicked', { reason: 'signed in somewhere else' }); }
    if (s.grace) { clearTimeout(s.grace); s.grace = null; }
    s.conn = conn; conn.room = this; conn.seat = s.seat; conn.token = s.token; conn.socket.join(this.chan);
    s.name = conn.username ?? s.name;
    this.afterMembership(false);
    this.sendFullTo(conn);
  }
  resume(conn: Conn, seat: number) { const s = this.seats[seat]; if (!s || s.bot || s.left) return false; this.rebind(s, conn); return true; }

  /** socket dropped: keep the seat for the grace period */
  disconnected(conn: Conn) {
    const s = this.seats[conn.seat]; if (!s || s.conn !== conn) return;
    s.conn = null; s.queue.length = 0;
    if (this.phase === 'lobby' || this.phase === 'matchEnd') { /* seat kept for grace too */ }
    s.grace = setTimeout(() => { s.grace = null; this.leaveSeat(s.seat); }, this.T.graceMs);
    this.afterMembership(false);
  }
  /** player chose to leave (or grace ran out) */
  leaveSeat(seat: number, force = false) {
    const s = this.seats[seat]; if (!s) return;
    if (s.grace) { clearTimeout(s.grace); s.grace = null; }
    if (s.breakTimer) { clearTimeout(s.breakTimer); s.breakTimer = null; }
    if (s.conn) { s.conn.socket.leave(this.chan); s.conn.room = null; s.conn.seat = -1; s.conn.token = null; s.conn = null; }
    this.rooms.unregister(s.token);
    if (!s.bot) this.note(`${s.name} just left.`);
    if (!force && (this.phase === 'play' || this.phase === 'count')) { s.left = true; s.queue.length = 0; } // stays in this round's picture, gone after it
    else this.seats[seat] = null;
    if (this.winnerSeat === seat) this.winnerSeat = -1;
    if (this.hostSeat === seat) { const h = this.humans()[0]; this.hostSeat = h ? h.seat : -1; }
    this.rooms.streakLeft(s.username);
    this.afterMembership(true);
  }
  removeSeat(seat: number, immediate = false) {
    const s = this.seats[seat]; if (!s) return;
    if (s.bot && this.phase === 'play' && !immediate) { s.botLeaving = true; this.broadcastState(); return; }
    if (s.bot) BOTS_IN_USE.delete(s.name);
    this.seats[seat] = null;
  }

  private afterMembership(joined: boolean) {
    if (this.closed) return;
    this.syncBots();
    const present = this.present();
    const live = this.phase === 'count' || this.phase === 'play' || this.phase === 'reveal';
    if (this.phase !== 'lobby' && (present.length < 2 || this.connectedHumans().length < 1 || (live && this.playable().length < 2))) { this.abort(); }
    else if (this.phase === 'lobby') this.evaluate(joined);
    this.broadcastState();
    this.rooms.cleanup(this);
  }

  /** how good the computer should be right now: the average of the people it is playing */
  private botSkill() { const h = this.activeHumans().filter((s) => s.username); return h.length ? h.reduce((a, s) => a + this.rooms.skillOf(s.username!), 0) / h.length : START_SKILL; }
  /** after a round against a computer, move each person's level toward a close game */
  private learn(counts: number[]) {
    for (const s of this.seatList()) if (!s.bot && s.inRound && s.username && s.tapTicks.length) this.rooms.rates.set(s.username, s.tapTicks.length / (this.roundTicks / TICK_RATE));
    const act = this.seatList().filter((s) => this.active.includes(s.seat)), bots = act.filter((s) => s.bot && !s.botLeaving); if (!bots.length) return;
    const b = Math.max(...bots.map((s) => counts[s.seat]));
    for (const s of act) if (!s.bot && s.username && !s.left && counts[s.seat] > 0) this.rooms.skills.set(s.username, nextSkill(this.rooms.skillOf(s.username), counts[s.seat], b));
  }

  // ---------- bots (main room: computers fill up to four players; private: host adds) ----------
  /** main room: computers fill the board up to FILL_TO players, one steps out for each person who comes in */
  private botsWanted() { const h = this.activeHumans().length; if (!this.humans().length) return 0; return h < 1 ? this.bots().filter((b) => !b.botLeaving).length : Math.max(0, FILL_TO - h); }
  private syncBots() {
    if (this.kind !== 'main') return;
    const all = this.humans().length, humans = this.activeHumans().length; // people on a break do not count for the computer rule
    const bots = this.bots().filter((b) => !b.botLeaving);
    for (const b of bots.slice(this.botsWanted())) this.removeSeat(b.seat, all === 0);
    // somebody joined a lone person who was playing the computers: new match, 0-0
    if (humans === 2 && this.lastHumans === 1) { if (this.phase === 'play' || this.phase === 'count') this.resetAfter = true; else this.resetMatch(); }
    this.lastHumans = humans;
    if (all === 0) { this.settings = { ...DEFAULT_ROOM_SETTINGS }; }
    if (humans === 0) { this.cancelBotTimer(); return; }
    const missing = () => this.botsWanted() - this.bots().filter((b) => !b.botLeaving).length;
    if (missing() > 0 && !this.botTimer && !this.filling) {
      const d = this.T.botJoinMin + Math.floor(this.rng() * (this.T.botJoinMax - this.T.botJoinMin));
      this.botTimer = setTimeout(() => { this.botTimer = null; if (this.closed) return; this.filling = true; try { while (missing() > 0 && this.addBot()) { /* they come in together */ } } finally { this.filling = false; } }, d);
    }
  }
  /** each computer keeps its own habit, and no two share one while there are enough to go round */
  private freeHabit(seat: number): Habit {
    const used = this.bots().filter((b) => b.seat !== seat && b.bot).map((b) => b.bot!.habit);
    const free = HABITS.filter((h) => !used.includes(h)), from = free.length ? free : HABITS;
    return from[Math.floor(this.rng() * from.length)]!;
  }
  private cancelBotTimer() { if (this.botTimer) { clearTimeout(this.botTimer); this.botTimer = null; } }
  addBot(): boolean {
    const i = this.free(); if (i < 0) return false;
    const name = BOT_NAMES.find((n) => !BOTS_IN_USE.has(n)); if (!name) return false;
    BOTS_IN_USE.add(name);
    this.seats[i] = { seat: i, name, bot: null, botLeaving: false, conn: null, token: rid(6), username: null, grace: null, left: false, inRound: false, onBreak: false, breakAt: 0, breakTimer: null, queue: [], tapTicks: [], stack: STACK, use: START_USE, held: false, tokens: 0, refilled: 0 };
    this.seats[i]!.bot = createBot(i, this.botSkill(), this.rng, ARENA.w, ARENA.h, this.freeHabit(i));
    this.afterMembership(true);
    return true;
  }

  // ---------- take a break ----------
  /** between games only (lobby or match end). The seat is kept; a person on a break is not put into rounds. */
  setBreak(seat: number, on: boolean): boolean {
    const s = this.seats[seat]; if (!s || s.bot || s.left || s.onBreak === on) return false;
    if (on && this.phase !== 'lobby' && this.phase !== 'matchEnd') return false;
    s.onBreak = on;
    if (s.breakTimer) { clearTimeout(s.breakTimer); s.breakTimer = null; }
    if (on) {
      s.breakAt = Date.now();
      if (this.kind === 'main') s.breakTimer = setTimeout(() => { s.breakTimer = null; if (this.seats[s.seat] === s && s.onBreak && this.isFull() && this.bots().length === 0) this.kickBreak(s); }, this.T.breakMs);
      if (this.winnerSeat === seat) this.winnerSeat = -1; // the match winner who goes on a break loses the pick
      this.note(`${s.name} is taking a break.`);
    } else this.note(`${s.name} is back.`);
    this.afterMembership(!on);
    return true;
  }
  /** a long break in a full main room: the seat goes back to the room */
  private kickBreak(s: Seat) {
    s.conn?.socket.emit('kicked', { reason: 'you were on a break for too long' });
    this.leaveSeat(s.seat, true);
  }

  // ---------- settings ----------
  picker() { return !this.canChangeSettings() ? -1 : this.kind === 'private' ? this.hostSeat : this.phase === 'matchEnd' ? this.winnerSeat : -1; }
  canChangeSettings() { return this.phase === 'matchEnd' || (this.phase === 'lobby' && this.roundsPlayed === 0); }
  setSettings(seat: number, data: unknown): boolean {
    if (seat < 0 || seat !== this.picker() || !data || typeof data !== 'object') return false;
    const d = data as { size?: unknown; speed?: unknown; round?: unknown; best?: unknown; pace?: unknown };
    let changed = false;
    if (d.size === 'small' || d.size === 'medium' || d.size === 'large') { this.settings.size = d.size as SizeName; changed = true; }
    if (d.speed === 'slow' || d.speed === 'medium' || d.speed === 'fast') { this.settings.speed = d.speed; changed = true; }
    if (typeof d.round === 'number' && ROUND_CHOICES.includes(d.round)) { this.settings.round = d.round; changed = true; }
    if ((d.best === 1 || d.best === 5) && this.kind === 'private') { this.settings.best = d.best; changed = true; }
    const pace = d.pace === 'random' ? 'random' as const : PACES.find((p) => p === d.pace); if (pace) { this.settings.pace = pace; changed = true; }
    if (changed) { this.picked = true; this.broadcastState(); }
    return changed;
  }

  /** big room: nobody picked, so the next game is a surprise, never the same as the one just played */
  private surprise() {
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(this.rng() * xs.length)]!, was = this.settings;
    let s = was; while (s.size === was.size && s.speed === was.speed && s.round === was.round) s = { ...was, size: pick(['small', 'medium', 'large'] as const), speed: pick(['slow', 'medium', 'fast'] as const), round: pick(ROUND_CHOICES) };
    this.settings = s;
  }
  // ---------- lobby / rounds ----------
  private canStart() { return this.playable().length >= 2 && this.connectedHumans().length >= 1; }
  private evaluate(joined: boolean) {
    if (this.phase !== 'lobby') return;
    if (!this.canStart()) { if (this.startTimer) { clearTimeout(this.startTimer); this.startTimer = null; this.startsAt = 0; } return; }
    if (this.startTimer && !joined) return;
    this.scheduleStart(this.T.lobbyMs);
  }
  private scheduleStart(ms: number) {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startsAt = Date.now() + ms;
    this.startTimer = setTimeout(() => { this.startTimer = null; this.startsAt = 0; this.beginRound(); }, ms);
  }
  private clearTimers() {
    for (const t of [this.timer, this.startTimer]) if (t) clearTimeout(t);
    this.timer = null; this.startTimer = null; this.startsAt = 0;
  }
  resetMatch() { this.wins.fill(0); this.totals.fill(0); this.won = []; this.roundsPlayed = 0; }
  abort() {
    this.clearTimers(); this.game = null; this.phase = 'lobby'; this.resetMatch(); this.active = [];
    for (const s of this.seatList()) { s.inRound = false; if (s.left) this.seats[s.seat] = null; else if (s.botLeaving) { BOTS_IN_USE.delete(s.name); this.seats[s.seat] = null; } }
    this.io.to(this.chan).emit('aborted', {});
    if (this.canStart()) this.scheduleStart(this.T.lobbyMs);
  }

  private beginRound() {
    if (this.closed || !this.canStart()) { this.phase = 'lobby'; this.broadcastState(); return; }
    for (const s of this.seatList()) { if (s.botLeaving) { BOTS_IN_USE.delete(s.name); this.seats[s.seat] = null; } }
    if (this.resetAfter) { this.resetMatch(); this.resetAfter = false; }
    if (this.roundsPlayed === 0) { this.wins.fill(0); this.totals.fill(0); this.won = []; this.spread = gameSpread(this.rng); this.gameId = rid(6); }
    const part = this.playable();
    this.active = part.map((s) => s.seat).sort((a, b) => a - b);
    for (const s of this.seatList()) { s.inRound = this.active.includes(s.seat); s.queue.length = 0; s.held = false; }
    this.roundNo = this.roundsPlayed + 1;
    this.roundTicks = Math.round((this.T.roundSecondsOverride ?? this.settings.round) * TICK_RATE);
    this.pace = PACES.find((p) => p === process.env.CC_PACE) ?? (this.settings.pace === 'random' ? randomPace(this.rng) : this.settings.pace);
    this.phase = 'count'; this.goAt = Date.now() + this.T.countMs; this.log = []; this.pending = []; this.game = null;
    this.io.to(this.chan).emit('roundStart', this.roundStartMsg());
    this.broadcastState();
    this.timer = setTimeout(() => this.startPlay(), this.T.countMs);
  }
  private pace: Pace = 'normal';
  roundStartMsg(): RoundStart {
    const n = Math.max(...this.active) + 1;
    return {
      id: `${this.gameId}-${this.roundNo}`, round: this.roundNo, goAt: this.goAt, serverNow: Date.now(), roundTicks: this.roundTicks, size: this.settings.size, speed: this.settings.speed, n, active: this.active,
      names: this.names(), wins: [...this.wins], best: this.settings.best, pace: this.pace,
    };
  }
  names() { return Array.from({ length: MAX_SEATS }, (_, i) => this.seats[i]?.name ?? ''); }

  private startPlay() {
    this.timer = null;
    if (this.present().filter((s) => s.inRound).length < 2) { this.abort(); this.broadcastState(); return; }
    const n = Math.max(...this.active) + 1;
    this.game = createGame({ players: n, mode: 'classic', size: this.settings.size, speed: this.settings.speed, roundTicks: this.roundTicks, orient: 'tall', pace: this.pace });
    for (const s of this.seatList()) if (s.bot && s.inRound) s.bot = createBot(s.seat, this.botSkill(), this.rng, this.game.w, this.game.h, s.bot.habit, this.spread);
    for (const s of this.seatList()) { s.tapTicks = []; s.stack = STACK; s.use = Math.min(1, (this.rooms.rates.get(s.username ?? '') ?? START_USE * USUAL) / USUAL); }
    this.phase = 'play';
    this.goAt = Math.max(this.goAt, Date.now() - 5); // clients computed ticks from the announced goAt
    this.broadcastState();
  }

  /** called by the global loop */
  pump(now: number) {
    const g = this.game; if (this.phase !== 'play' || !g) return;
    const target = Math.min(g.roundTicks, Math.floor((now - this.goAt) / TICK_MS));
    while (g.tick < target && !g.over) this.stepOnce(g);
    if (this.pending.length) { this.io.to(this.chan).emit('taps', this.pending); this.pending = []; }
    if (g.over) this.endRound(g);
  }

  private stepOnce(g: Game) {
    const t = g.tick + 1, ins: PlayerInput[] = [], use = this.peopleUse();
    for (let p = 0; p < g.n; p++) {
      const s = this.seats[p];
      let inp: PlayerInput = { x: 0, y: 0, hold: false };
      if (s && s.inRound) {
        if (s.bot) {
          s.bot.use = use; const b = botStep(s.bot, g, DT);
          if (b.hold && !s.held) { inp = { x: clampI(b.x, 0, g.w), y: clampI(b.y, 0, g.h), hold: true }; this.record(t, p, inp.x, inp.y, 0); }
          s.held = b.hold;
        } else if (s.held) { s.held = false; s.stack = refill(s.stack, g.counts[p] / g.cells, g.maxR, g.pace); }
        else {
          s.stack = refill(s.stack, g.counts[p] / g.cells, g.maxR, g.pace); s.use = nextUse(s.use, s.stack >= STACK);
          const q = s.queue.shift();
          if (q && s.stack >= 1 - LEND) { s.stack -= 1; inp = { x: q.x, y: q.y, hold: true }; s.held = true; s.tapTicks.push(t); this.record(t, p, q.x, q.y, q.n); }
        }
      }
      ins[p] = inp;
    }
    step(g, ins);
  }
  /** how much of their stacks the people in this round are using right now (average); the computers keep to that pace */
  private peopleUse() {
    const h = this.seatList().filter((s) => !s.bot && s.inRound && !s.left && s.conn);
    return h.length ? h.reduce((a, s) => a + s.use, 0) / h.length : START_USE;
  }
  private record(t: number, p: number, x: number, y: number, n: number) { const e: TapEvent = [t, p, x, y, n]; this.log.push(e); this.pending.push(e); }

  /** one tap from a human. Everything is validated by the caller; here only game rules + rate limit. */
  tap(seat: number, x: number, y: number, n: number): boolean {
    const s = this.seats[seat];
    if (!s || s.bot || this.phase !== 'play' || !s.inRound || s.left || !this.game || this.game.over) return false;
    const now = Date.now();
    s.tokens = Math.min(SRV_BURST, s.tokens + ((now - s.refilled) / 1000) * SRV_REFILL); s.refilled = now;
    if (s.tokens < 1) return false;
    if (s.queue.length >= MAX_TAP_QUEUE) return false;
    s.tokens -= 1;
    s.queue.push({ x: clampI(x, 0, ARENA.w), y: clampI(y, 0, ARENA.h), n });
    return true;
  }

  private endRound(g: Game) {
    const counts = Array.from({ length: MAX_SEATS }, (_, i) => (i < g.n ? g.counts[i] : 0));
    const res = this.scoreRound(g, counts);
    this.learn(counts); this.keepHistory(res);
    this.phase = 'reveal'; this.game = null;
    this.roundsPlayed++;
    this.io.to(this.chan).emit('roundEnd', res);
    this.broadcastState();
    void this.applyScores(res, counts, g.cells);
    this.timer = setTimeout(() => this.afterReveal(res.matchOver), this.settings.best === 1 ? this.T.gameRevealMs : this.T.revealMs);
  }

  /** remember how each person played, for grouping similar people later */
  private keepHistory(res: RoundEnd) {
    const act = this.seatList().filter((s) => res.active.includes(s.seat)), people = act.filter((s) => !s.bot);
    const rows = people.filter((s) => s.username && !s.left && s.tapTicks.length).map((s) => ({ username: s.username!, game: this.gameId, seconds: Math.round(this.roundTicks / TICK_RATE), taps: s.tapTicks.length, people: people.length, computers: act.length - people.length, won: res.winners.length === 1 && res.winners[0] === s.seat, pct: res.pct[s.seat] }));
    if (rows.length) this.ctx.store.recordRounds(rows).catch((e: Error) => console.error('could not keep a round:', e.message));
  }
  /** winners, win-by, per-seat percentages, match bookkeeping */
  scoreRound(g: Game, counts: number[]): RoundEnd {
    const cells = g.cells, act = this.active;
    const top = winnerOf(counts, g.placed), winners = top >= 0 ? [top] : [];
    for (const w of winners) { this.wins[w]++; this.won.push(w); }
    const pct = shownPct(counts, cells, top);
    for (const i of act) this.totals[i] += (counts[i] / cells) * 100;
    const sorted = act.map((i) => counts[i]).sort((a, b) => b - a), sum = act.reduce((a, i) => a + counts[i], 0);
    const diff = (sorted[0] ?? 0) - (sorted[1] ?? 0);
    const winBy = Math.max(winners.length, Math.round((diff / cells) * 16000)); // original: pixel difference / 10 on a ~400x400 board
    const winByPerc = sum > 0 ? Math.round((diff / sum) * 100) : 0; // original: winBy / sum * 100
    const over = this.settings.best === 1 || this.roundsPlayed + 1 >= MAX_ROUNDS || act.some((i) => this.wins[i] >= WINS_NEEDED);
    return {
      round: this.roundNo, counts, cells, pct, winners, winBy, winByPerc, wins: [...this.wins],
      totalsPct: this.totals.map((t) => Math.round((t / Math.max(1, this.roundsPlayed + 1)) * 10) / 10), matchOver: over, active: [...act], names: this.names(),
    };
  }

  private afterReveal(matchOver: boolean) {
    this.timer = null;
    for (const s of this.seatList()) {
      s.inRound = false;
      if (s.left) this.seats[s.seat] = null;
      else if (s.botLeaving) { BOTS_IN_USE.delete(s.name); this.seats[s.seat] = null; }
    }
    if (this.playable().length < 2 || this.connectedHumans().length < 1) { this.abort(); this.broadcastState(); this.rooms.cleanup(this); return; }
    if (this.resetAfter) { this.resetMatch(); this.resetAfter = false; matchOver = false; }
    if (matchOver) {
      const act = this.active, champ = matchWinner(this, act.filter((i) => this.seats[i])), cand = champ >= 0 ? [champ] : [];
      const quick = this.settings.best === 1; this.picked = false;
      const msg: MatchEnd = {
        winners: cand, wins: [...this.wins], avgPct: quick ? shownPct(this.totals, 100, champ) : this.totals.map((t) => Math.round((t / Math.max(1, this.roundsPlayed)) * 10) / 10),
        names: this.names(), active: [...act], nextIn: quick ? this.T.gameEndMs : this.T.matchEndMs, best: this.settings.best,
      };
      if (this.kind === 'main') this.settings.pace = 'random'; // a picked pace lasts one game
      this.winnerSeat = cand.length === 1 && !this.seats[cand[0]]?.bot ? cand[0] : -1;
      const ws = cand.length === 1 ? this.seats[cand[0]] : null;
      if (this.kind === 'main' && ws && !ws.bot && ws.username) this.rooms.recordWin(ws.username, act.filter((i) => i !== ws.seat && this.seats[i] && !this.seats[i]!.bot).length); // outright human wins in main rooms only
      this.phase = 'matchEnd'; this.io.to(this.chan).emit('matchEnd', msg); this.broadcastState();
      this.timer = setTimeout(() => {
        this.timer = null; this.resetMatch(); if (this.kind === 'main' && !this.picked) this.surprise();
        if (quick && this.canStart()) { this.beginRound(); return; } // straight into the next game
        this.phase = 'lobby'; this.broadcastState(); if (this.canStart()) this.scheduleStart(1500);
      }, msg.nextIn);
    } else this.beginRound();
  }

  // ---------- scores (original rules, now computed here and nowhere else) ----------
  private async applyScores(res: RoundEnd, counts: number[], cells: number) {
    void cells;
    const humans = this.seatList().filter((s) => !s.bot && s.username && res.active.includes(s.seat));
    const tie = res.winBy === 0 || res.winners.length !== 1;
    const winnerSeat = tie ? -1 : res.winners[0];
    for (const s of humans) {
      const u = s.username!;
      try {
        const row = await this.ctx.store.getUser(u); if (!row) continue;
        const mult = s.seat === winnerSeat ? 1 + (res.winByPerc * humans.length / 2) / 100 : 1 - ((res.winByPerc / 3) / 100);
        const score = Math.ceil(row.score * mult);
        const rotate = false; // the handshake stays the same (1/1/2027): the same name is saved on circlebattle.com and sixthirtygames.com, and a new one would lock the other copy out
        const hs = await this.ctx.store.setScore(u, score, rotate);
        await this.rooms.streakUpdate(u, s.seat === winnerSeat, res.winBy);
        if (s.conn) { s.conn.score = score; s.conn.socket.emit('updateUsrObj', { username: u, handshake: hs ?? row.handshake, score, streak: this.rooms.streakOf(u) }); }
      } catch (e) { console.error('score update failed:', (e as Error).message); }
    }
    void counts;
    await this.rooms.broadcastHighScores();
  }

  // ---------- chat / state ----------
  note(text: string) { this.io.to(this.chan).emit('chatMsg', { username: 'CB', msg: text }); }
  chat(seat: number, msg: string) {
    const s = this.seats[seat]; if (!s || s.bot || !s.username) return;
    const now = Date.now(), b = this.chatBucket.get(seat) ?? { t: now, n: 3 };
    b.n = Math.min(3, b.n + (now - b.t) / 1500); b.t = now; this.chatBucket.set(seat, b);
    if (b.n < 1) return; b.n -= 1;
    this.io.to(this.chan).emit('chatMsg', { username: s.username, msg: msg.slice(0, CHAT_MAX) });
  }

  stateFor(conn: Conn | null): RoomState {
    const players: PlayerInfo[] = this.present().map((s) => ({
      seat: s.seat, name: s.name, bot: !!s.bot, connected: !!s.bot || !!s.conn, wins: this.wins[s.seat], host: s.seat === this.hostSeat,
      watching: (this.phase === 'play' || this.phase === 'count' || this.phase === 'reveal') && !s.inRound && !s.onBreak, onBreak: s.onBreak || undefined, score: s.conn?.score,
    }));
    return {
      code: this.code, kind: this.kind, phase: this.phase, you: conn ? conn.seat : -1, settings: { ...this.settings }, players, max: MAX_SEATS,
      picker: this.picker(),
      canAddBot: this.kind === 'private' && !this.isFull() && this.bots().length < 3, startsIn: this.startsAt ? Math.max(0, this.startsAt - Date.now()) : undefined,
    };
  }
  broadcastState() {
    for (const s of this.seatList()) if (s.conn) s.conn.socket.emit('room', this.stateFor(s.conn));
  }
  /** a (re)connecting client gets everything needed to draw the room right now */
  sendFullTo(conn: Conn) {
    conn.socket.emit('joined', { token: conn.token, seat: conn.seat, code: this.code, kind: this.kind });
    conn.socket.emit('room', this.stateFor(conn));
    if (this.phase === 'count' || this.phase === 'play') {
      conn.socket.emit('roundStart', this.roundStartMsg());
      if (this.log.length) conn.socket.emit('taps', this.log);
    }
    conn.socket.emit('banner', { text: BANNERS[Math.floor(Math.random() * BANNERS.length)] });
  }

  close() {
    this.closed = true; this.clearTimers(); this.cancelBotTimer();
    for (const s of this.seatList()) { if (s.grace) clearTimeout(s.grace); if (s.breakTimer) clearTimeout(s.breakTimer); if (s.bot) BOTS_IN_USE.delete(s.name); this.rooms.unregister(s.token); }
  }
}

const BOTS_IN_USE = new Set<string>();
const clampI = (v: number, a: number, b: number) => Math.round(Math.min(b, Math.max(a, v)));

// ---------- the room list ----------
export class Rooms {
  byCode = new Map<string, Room>();
  tokens = new Map<string, { room: Room; seat: number }>();
  streaks = new Map<string, Streak>();
  skills = new Map<string, number>(); // computer level per person, kept while the server runs
  rates = new Map<string, number>(); // each person's usual taps per second, from their last round
  skillOf(u: string) { return this.skills.get(u) ?? START_SKILL; }
  loop: NodeJS.Timeout;
  mainCount = 0;
  constructor(public ctx: Omit<Ctx, 'rooms'>) {
    (this.ctx as Ctx).rooms = this;
    this.loop = setInterval(() => { const now = Date.now(); for (const r of this.byCode.values()) r.pump(now); }, 8);
    this.mainRoom(); // the one main room always exists
  }
  private get c() { return this.ctx as Ctx; }
  stop() { clearInterval(this.loop); for (const r of [...this.byCode.values()]) { r.close(); } this.byCode.clear(); this.tokens.clear(); }

  register(token: string, room: Room, seat: number) { this.tokens.set(token, { room, seat }); }
  unregister(token: string) { this.tokens.delete(token); }
  find(token: string) { return this.tokens.get(token) ?? null; }

  private newMain(): Room { const r = new Room(this.c, 'main-' + ++this.mainCount, 'main'); this.byCode.set(r.code, r); return r; }
  /** the room everybody lands in: the first main room with a free seat; a new one opens automatically when all are full */
  mainRoom(): Room {
    for (const r of this.byCode.values()) if (r.kind === 'main' && (!r.isFull() || (r.bots().length > 0 && r.humans().length < MAX_SEATS) || r.staleBreak())) return r;
    return this.newMain();
  }
  /** people (not computers) in the main rooms right now, for the title screen */
  mainHumans(): number { let n = 0; for (const r of this.byCode.values()) if (r.kind === 'main') n += r.connectedHumans().length; return n; }
  /** connected people in main rooms whose name is not an owner's (never returns names) */
  mainGuests(owners: Set<string>): number { let n = 0; for (const r of this.byCode.values()) if (r.kind === 'main') n += r.connectedHumans().filter((s) => !owners.has((s.username ?? '').toLowerCase())).length; return n; }
  createPrivate(): Room {
    let code = ''; do { code = randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 7).toLowerCase(); } while (this.byCode.has(code));
    const r = new Room(this.c, code, 'private'); this.byCode.set(code, r); return r;
  }
  privateRoom(code: string): Room | null { const r = this.byCode.get(code); return r && r.kind === 'private' ? r : null; }

  /** drop empty private rooms and surplus empty main rooms */
  cleanup(room: Room) {
    if (!room.isEmpty()) return;
    if (room.kind === 'private' || (room.code !== 'main-1' && room.kind === 'main')) { room.close(); this.byCode.delete(room.code); }
  }

  // ---------- recent winners (cached a few seconds so the board cannot be used to hammer the database) ----------
  winCache = new Map<WinWindow, { at: number; p: Promise<WinRow[]> }>();
  recentWinners(win: WinWindow): Promise<WinRow[]> {
    const now = Date.now(), hit = this.winCache.get(win);
    if (hit && now - hit.at < this.c.timings.winnersCacheMs) return hit.p;
    const p = this.c.store.recentWinners(win).catch(() => [] as WinRow[]);
    this.winCache.set(win, { at: now, p }); return p;
  }
  recordWin(username: string, beaten = 0) {
    const done = () => this.winCache.clear();
    this.c.store.recordWin(username, undefined, beaten).then(done, (e: Error) => { console.error('could not record a win:', e.message); });
  }

  // ---------- streaks + high scores (server-side now; the browser can no longer submit them) ----------
  async streakUpdate(username: string, won: boolean, winBy: number) {
    const st = this.streaks.get(username) ?? { cur: { games: 0, points: 0 }, top: { games: 0, points: 0 } };
    this.streaks.set(username, st);
    if (!won) { st.cur = { games: 0, points: 0 }; return; }
    st.cur.games++; st.cur.points += winBy;
    if (st.cur.games > st.top.games) {
      st.top = { ...st.cur };
      const row = await this.c.store.getUser(username);
      if (row && (st.top.games > row.games || (st.top.games === row.games && st.top.points > row.points))) await this.c.store.submitStreak(username, dateLabel(), st.top.games, st.top.points);
    }
  }
  streakLeft(username: string | null) { if (username) { const st = this.streaks.get(username); if (st) st.cur = { games: 0, points: 0 }; } }
  streakOf(username: string) { return this.streaks.get(username) ?? { cur: { games: 0, points: 0 }, top: { games: 0, points: 0 } }; }
  async broadcastHighScores() { try { this.c.io.emit('highScores', { scoreArr: listed(await this.c.store.streaks()) }); } catch { /* ignore */ } }
}
