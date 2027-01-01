import { io as ioc, Socket } from 'socket.io-client';
import { balloonEase, balloonTicks, CELL, sizeRadius, ARENAS } from '../shared/engine/config';
import { createGameServer, GameServer } from '../server/index';
import { MemoryStore } from '../server/store';
import type { Timings } from '../server/rooms';
import type { RoomState, RoundEnd, RoundStart, TapEvent, MatchEnd } from '../shared/protocol';

export const FAST: Partial<Timings> = { countMs: 120, lobbyMs: 150, revealMs: 250, matchEndMs: 500, gameEndMs: 500, gameRevealMs: 250, graceMs: 900, botJoinMin: 100, botJoinMax: 200, roundSecondsOverride: 1.5 };
export async function startServer(t: Partial<Timings> = {}): Promise<GameServer> {
  return createGameServer({ port: 0, host: '127.0.0.1', store: new MemoryStore(), timings: { ...FAST, ...(t.matchEndMs ? { gameEndMs: t.matchEndMs } : {}), ...t }, staticDir: null, classicDir: null });
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(fn: () => T | undefined | false | null, ms = 8000, what = 'condition'): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = fn(); if (v) return v as T; if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what); await sleep(10); }
}

let seq = 0;
export class Client {
  s: Socket; name = ''; handshake = ''; token = '';
  state: RoomState | null = null; start: RoundStart | null = null; ends: RoundEnd[] = []; matchEnds: MatchEnd[] = [];
  taps: TapEvent[] = []; chats: { username: string; msg: string }[] = []; got: Record<string, unknown[]> = {}; aborted = 0; kicked = 0;
  updates: { username: string; handshake: string; score: number }[] = [];
  constructor(public gs: GameServer) {
    this.s = ioc(`http://127.0.0.1:${gs.port}`, { path: '/circleclash/socket.io', transports: ['websocket'], reconnection: false, forceNew: true });
    this.wire();
  }
  private wire() {
    const s = this.s;
    s.on('room', (r: RoomState) => { this.state = r; });
    s.on('roundStart', (r: RoundStart) => { this.start = r; this.taps = []; });
    s.on('taps', (t: TapEvent[]) => { this.taps.push(...t); });
    s.on('roundEnd', (r: RoundEnd) => { this.ends.push(r); });
    s.on('matchEnd', (m: MatchEnd) => { this.matchEnds.push(m); });
    s.on('chatMsg', (m) => this.chats.push(m));
    s.on('aborted', () => { this.aborted++; });
    s.on('kicked', () => { this.kicked++; });
    s.on('joined', (j: { token: string }) => { this.token = j.token; });
    s.on('updateUsrObj', (u) => this.updates.push(u));
    s.onAny((ev, ...a) => { (this.got[ev] ??= []).push(a[0]); });
  }
  connected() { return until(() => this.s.connected, 5000, 'connect'); }
  emit<T = any>(ev: string, data?: unknown): Promise<T> { return new Promise((res) => { this.s.timeout(3000).emit(ev, data, (err: unknown, r: T) => res(err ? (undefined as T) : r)); }); }
  async register(name?: string) {
    await this.connected();
    this.name = name ?? 'u' + Math.random().toString().replace(/[2-9]/g, (d) => 'bdghjkmn'[+d - 2]).replace('.', '0').slice(2, 8) + (++seq);
    this.name = this.name.slice(0, 10);
    const r = await new Promise<any>((res) => { this.s.once('username-feedback', res); this.s.emit('usernameSubmit', { username: this.name }); });
    if (r.res !== 'good') throw new Error('register failed: ' + r.msg);
    this.handshake = r.handshake; return this;
  }
  async login(name: string, handshake: string) {
    await this.connected();
    const r = await new Promise<any>((res) => { this.s.once('login-feedback', res); this.s.emit('verifyLogin', { username: name, handshake }); });
    if (r.res) { this.name = name; this.handshake = handshake; }
    return r;
  }
  /** a private game; best of 5 unless asked otherwise, because most of these tests follow several rounds */
  async create(best: 1 | 5 = 5) { const r = await this.emit<{ ok: boolean; code: string; error?: string }>('play', { mode: 'create' }); if (r?.ok) this.s.emit('settings', { best }); return r; }
  joinCode(code: string) { return this.emit<{ ok: boolean; code: string; error?: string }>('play', { mode: 'code', code }); }
  joinMain() { return this.emit<{ ok: boolean; code: string; error?: string }>('play', { mode: 'main' }); }
  get seat() { return this.state?.you ?? -1; }
  tap(x: number, y: number, n = 1) { this.s.emit('tap', { x, y, n }); }
  close() { this.s.close(); }
  waitPhase(p: string, ms = 8000) { return until(() => this.state?.phase === p, ms, 'phase ' + p); }
}

/** Independent recount: no engine code. Last circle (in placement order) whose final disc covers a cell centre owns it. */
export function bruteCount(start: RoundStart, taps: TapEvent[], cellsOut?: { cells: number }): number[] {
  const { w, h } = ARENAS.tall, gw = w / CELL, gh = h / CELL, G = start.roundTicks, T = balloonTicks(start.speed);
  const full = sizeRadius(start.size);
  const circles: { x: number; y: number; r: number; o: number }[] = [];
  const last = new Map<number, [number, number]>();
  for (const [t, o, x, y] of taps) {
    if (t > G) continue;
    const l = last.get(o); if (l && l[0] === x && l[1] === y) continue; // the old game: same exact spot twice in a row does nothing
    last.set(o, [x, y]);
    circles.push({ x, y, r: full * balloonEase(Math.max(1, G - t) / T), o });
  }
  const counts = Array(start.n).fill(0);
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    const px = (cx + 0.5) * CELL, py = (cy + 0.5) * CELL;
    for (let i = circles.length - 1; i >= 0; i--) { const c = circles[i]; if ((px - c.x) ** 2 + (py - c.y) ** 2 <= c.r * c.r) { counts[c.o]++; break; } }
  }
  if (cellsOut) cellsOut.cells = gw * gh;
  return counts;
}
