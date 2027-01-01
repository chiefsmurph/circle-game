// Users + high scores. Postgres when a database is configured (the EXISTING `highscores` table, no destructive changes),
// otherwise an in-memory list so the game still runs.
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { WIN_WINDOW_MS, WinRow, WinWindow } from '../shared/protocol';

export interface UserRow { username: string; handshake: string; score: number; games: number; points: number }
export interface StreakRow { username: string; dateset: string; games: number; points: number }
export interface TopRow { username: string; score: number }

/** one person's round, kept so players can be grouped by how they play (John 12/31) */
export interface RoundRow { username: string; game: string; seconds: number; taps: number; people: number; computers: number; won: boolean; pct: number }
/** what we know about how somebody plays; minutes and games over the last 24 h and 7 days; speed = taps per second over their last 7 games */
export interface Profile { speed: number | null; games: number; winRate: number | null; firstPlayed: Date | null; games24h: number; minutes24h: number; games7d: number; minutes7d: number }
export const SPEED_GAMES = 7;
type Stored = RoundRow & { at: number };
/** rows: newest first */
export function profileOf(rows: Stored[], now = Date.now()): Profile {
  const last = [...new Set(rows.map((r) => r.game))].slice(0, SPEED_GAMES), recent = rows.filter((r) => last.includes(r.game)), secs = recent.reduce((a, r) => a + r.seconds, 0);
  const win = (ms: number) => { const w = rows.filter((r) => now - r.at <= ms); return { games: new Set(w.map((r) => r.game)).size, minutes: Math.round(w.reduce((a, r) => a + r.seconds, 0) / 6) / 10 }; };
  const d = win(86_400_000), k = win(7 * 86_400_000);
  return { speed: secs > 0 ? recent.reduce((a, r) => a + r.taps, 0) / secs : null, games: new Set(rows.map((r) => r.game)).size, winRate: rows.length ? rows.filter((r) => r.won).length / rows.length : null,
    firstPlayed: rows.length ? new Date(Math.min(...rows.map((r) => r.at))) : null, games24h: d.games, minutes24h: d.minutes, games7d: k.games, minutes7d: k.minutes };
}

/** games played in the last 24 h / 7 d / 30 d / 1 y. withPeople = games with two or more real people in them */
export const PLAY_WINDOWS = { day: 1, week: 7, month: 30, year: 365 } as const;
export type PlayWindow = keyof typeof PLAY_WINDOWS;
export interface PlayCount { games: number; withPeople: number; players: number }
export interface PlayStats { windows: Record<PlayWindow, PlayCount>; days: { day: string; games: number; withPeople: number }[]; since: Date | null }
type PlayRow = { game: string; username: string; people: number; at: number };
const DAY_MS = 86_400_000, laDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' });
/** days = the last 30 in Los Angeles, oldest first; a game counts on the day it started */
export function playStatsOf(rows: PlayRow[], now = Date.now()): PlayStats {
  const count = (ms: number): PlayCount => { const w = rows.filter((r) => now - r.at <= ms); return { games: new Set(w.map((r) => r.game)).size, withPeople: new Set(w.filter((r) => r.people > 1).map((r) => r.game)).size, players: new Set(w.map((r) => r.username)).size }; };
  const games = new Map<string, { at: number; people: number }>();
  for (const r of rows) { const g = games.get(r.game); games.set(r.game, { at: Math.min(r.at, g?.at ?? r.at), people: Math.max(r.people, g?.people ?? 0) }); }
  const noon = Date.parse(laDay.format(now) + 'T12:00:00Z'), days = Array.from({ length: 30 }, (_, i) => ({ day: new Date(noon - (29 - i) * DAY_MS).toISOString().slice(0, 10), games: 0, withPeople: 0 })), byDay = new Map(days.map((d) => [d.day, d]));
  for (const g of games.values()) { const d = byDay.get(laDay.format(g.at)); if (d) { d.games++; if (g.people > 1) d.withPeople++; } }
  const windows = Object.fromEntries((Object.keys(PLAY_WINDOWS) as PlayWindow[]).map((k) => [k, count(PLAY_WINDOWS[k] * DAY_MS)])) as PlayStats['windows'];
  return { windows, days, since: rows.length ? new Date(rows.reduce((a, r) => Math.min(a, r.at), Infinity)) : null };
}

export interface Store {
  readonly kind: 'postgres' | 'memory';
  init(): Promise<void>;
  nameTaken(name: string): Promise<boolean>;
  createUser(name: string): Promise<UserRow | null>;
  verify(username: string, handshake: string): Promise<UserRow | null>;
  getUser(username: string): Promise<UserRow | null>;
  /** new score; when `rotate` is true a new handshake is stored and returned */
  setScore(username: string, score: number, rotate: boolean): Promise<string | null>;
  submitStreak(username: string, date: string, games: number, points: number): Promise<void>;
  streaks(): Promise<StreakRow[]>;
  top(): Promise<TopRow[]>;
  /** a human won a whole match in a main room (never deletes anything) */
  /** beaten = how many PEOPLE were in the match besides the winner (computers never count): future crowns board */
  recordWin(username: string, at?: Date, beaten?: number): Promise<void>;
  recordRounds(rows: RoundRow[]): Promise<void>;
  profile(username: string): Promise<Profile>;
  playStats(): Promise<PlayStats>;
  /** top 10 by matches won in the rolling window, ties broken by the most recent win */
  recentWinners(win: WinWindow): Promise<WinRow[]>;
  close(): Promise<void>;
}

export const newHandshake = () => randomUUID(); // 36 chars: fits the existing varchar(40)

// ---------- in memory ----------
export class MemoryStore implements Store {
  readonly kind = 'memory' as const;
  users: UserRow[] = [];
  dates = new Map<string, string>();
  async init() {}
  async nameTaken(name: string) { const l = name.toLowerCase(); return this.users.some((u) => u.username.toLowerCase() === l); }
  async createUser(name: string) {
    if (await this.nameTaken(name)) return null;
    const u: UserRow = { username: name, handshake: newHandshake(), score: 100, games: 0, points: 0 };
    this.users.push(u); return { ...u };
  }
  async verify(username: string, handshake: string) { const u = this.users.find((x) => x.username === username && x.handshake === handshake); return u ? { ...u } : null; }
  async getUser(username: string) { const u = this.users.find((x) => x.username === username); return u ? { ...u } : null; }
  async setScore(username: string, score: number, rotate: boolean) {
    const u = this.users.find((x) => x.username === username); if (!u) return null;
    u.score = Math.round(score) || 0; if (rotate) u.handshake = newHandshake(); return rotate ? u.handshake : null;
  }
  async submitStreak(username: string, date: string, games: number, points: number) {
    const u = this.users.find((x) => x.username === username); if (!u) return;
    u.games = games; u.points = points; this.dates.set(username, date);
  }
  async streaks() {
    return this.users.filter((u) => u.games > 0).sort((a, b) => b.games - a.games || b.points - a.points).slice(0, 10)
      .map((u) => ({ username: u.username, dateset: this.dates.get(u.username) ?? 'today', games: u.games, points: u.points }));
  }
  wins: { username: string; at: number; beaten: number }[] = [];
  async recordWin(username: string, at: Date = new Date(), beaten = 0) { this.wins.push({ username, at: at.getTime(), beaten }); }
  async recentWinners(win: WinWindow) {
    const since = Date.now() - WIN_WINDOW_MS[win], agg = new Map<string, WinRow & { last: number }>();
    for (const w of this.wins) if (w.at >= since) { const a = agg.get(w.username) ?? { username: w.username, wins: 0, last: 0 }; a.wins++; a.last = Math.max(a.last, w.at); agg.set(w.username, a); }
    return [...agg.values()].sort((a, b) => b.wins - a.wins || b.last - a.last).slice(0, 10).map((a) => ({ username: a.username, wins: a.wins }));
  }
  rounds: Stored[] = [];
  async recordRounds(rows: RoundRow[]) { for (const r of rows) this.rounds.unshift({ ...r, at: Date.now() }); }
  async profile(username: string) { return profileOf(this.rounds.filter((r) => r.username === username)); }
  async playStats() { return playStatsOf(this.rounds); }
  async top() { return [...this.users].sort((a, b) => b.score - a.score).slice(0, 10).map((u) => ({ username: u.username, score: u.score })); }
  async close() {}
}

// ---------- postgres ----------
export class PgStore implements Store {
  readonly kind = 'postgres' as const;
  pool: Pool;
  constructor(cfg: ConstructorParameters<typeof Pool>[0] | Pool) {
    this.pool = cfg instanceof Pool || typeof (cfg as unknown as Pool).query === 'function' ? (cfg as unknown as Pool) : new Pool(cfg as ConstructorParameters<typeof Pool>[0]);
    this.pool.on?.('error', (e: Error) => console.error('pg pool:', e.message));
  }
  async init() {
    await this.pool.query('SELECT 1');
    // same idempotent creation as the original (never drops or alters anything)
    await this.pool.query('CREATE TABLE IF NOT EXISTS highscores (scoreId serial primary key, username VARCHAR(20) not null, handshake VARCHAR(40), dateset varchar(40), games INT, points INT, score INT)');
    await this.pool.query('CREATE TABLE IF NOT EXISTS players (playerId serial primary key, username VARCHAR(20) not null, handshake VARCHAR(40), dateset VARCHAR(20) not null, starscaught INT)');
    await this.ensureWins();
    await this.ensureRounds();
  }
  winsOk = false;
  /** the one new table (recent winners). If it cannot be made the game still runs on Postgres; the board is just empty. */
  async ensureWins() {
    try {
      await this.pool.query('CREATE TABLE IF NOT EXISTS matchwins (id serial primary key, username VARCHAR(20) not null, won_at timestamptz not null default now())');
      await this.pool.query('ALTER TABLE matchwins ADD COLUMN IF NOT EXISTS beaten INT NOT NULL DEFAULT 0');
      await this.pool.query('CREATE INDEX IF NOT EXISTS matchwins_won_at ON matchwins (won_at)');
      this.winsOk = true;
    } catch (e) { this.winsOk = false; console.error('recent winners table unavailable, the board will be empty:', (e as { code?: string }).code ?? (e as Error).message.split('\n')[0]); }
  }
  async recordWin(username: string, at?: Date, beaten = 0) {
    if (!this.winsOk) return;
    if (at) await this.pool.query('INSERT INTO matchwins (username, won_at, beaten) VALUES ($1, $2, $3)', [username, at, beaten]);
    else await this.pool.query('INSERT INTO matchwins (username, beaten) VALUES ($1, $2)', [username, beaten]);
  }
  async recentWinners(win: WinWindow) {
    if (!this.winsOk) return [];
    try {
      const r = await this.pool.query('SELECT username, count(*) AS wins, max(won_at) AS last FROM matchwins WHERE won_at >= $1 GROUP BY username ORDER BY count(*) DESC, max(won_at) DESC LIMIT 10', [new Date(Date.now() - WIN_WINDOW_MS[win])]);
      return r.rows.map((x) => ({ username: String(x.username), wins: Number(x.wins) || 0 }));
    } catch (e) { console.error('recent winners query failed:', (e as Error).message); return []; }
  }
  roundsOk = false;
  /** new table, one row per person per round. If it cannot be made the game runs without it. */
  async ensureRounds() {
    try {
      await this.pool.query('CREATE TABLE IF NOT EXISTS circle_rounds (id serial primary key, username VARCHAR(20) not null, played_at timestamptz not null default now(), game VARCHAR(16) not null, seconds INT not null, taps INT not null, people INT not null, computers INT not null, won BOOLEAN not null, pct REAL not null)');
      await this.pool.query('CREATE INDEX IF NOT EXISTS circle_rounds_user ON circle_rounds (username, played_at)');
      this.roundsOk = true;
    } catch (e) { this.roundsOk = false; console.error('player history table unavailable:', (e as { code?: string }).code ?? (e as Error).message.split('\n')[0]); }
  }
  async recordRounds(rows: RoundRow[]) {
    if (!this.roundsOk) return;
    for (const r of rows) await this.pool.query('INSERT INTO circle_rounds (username, game, seconds, taps, people, computers, won, pct) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [r.username, r.game, r.seconds, r.taps, r.people, r.computers, r.won, r.pct]);
  }
  async profile(username: string) {
    if (!this.roundsOk) return profileOf([]);
    const r = await this.pool.query('SELECT * FROM circle_rounds WHERE username = $1 ORDER BY played_at DESC, id DESC LIMIT 5000', [username]);
    return profileOf(r.rows.map((x) => ({ username, game: String(x.game), seconds: Number(x.seconds), taps: Number(x.taps), people: Number(x.people), computers: Number(x.computers), won: !!x.won, pct: Number(x.pct), at: new Date(x.played_at).getTime() })));
  }
  async playStats() {
    if (!this.roundsOk) return playStatsOf([]);
    const r = await this.pool.query('SELECT game, username, people, played_at FROM circle_rounds WHERE played_at >= $1', [new Date(Date.now() - PLAY_WINDOWS.year * DAY_MS)]);
    return playStatsOf(r.rows.map((x) => ({ game: String(x.game), username: String(x.username), people: Number(x.people), at: new Date(x.played_at).getTime() })));
  }
  private row(r: Record<string, unknown>): UserRow {
    return { username: String(r.username), handshake: String(r.handshake ?? ''), score: Number(r.score) || 0, games: Number(r.games) || 0, points: Number(r.points) || 0 };
  }
  async nameTaken(name: string) { const r = await this.pool.query('SELECT 1 FROM highscores WHERE lower(username) = lower($1) LIMIT 1', [name]); return r.rows.length > 0; }
  async createUser(name: string) {
    if (await this.nameTaken(name)) return null;
    const hs = newHandshake();
    const r = await this.pool.query('INSERT INTO highscores (username, dateset, games, points, score, handshake) VALUES($1, $2, $3, $4, $5, $6) RETURNING *', [name, 'today', 0, 0, 100, hs]);
    return this.row(r.rows[0]);
  }
  async verify(username: string, handshake: string) {
    const r = await this.pool.query('SELECT * FROM highscores WHERE username = $1 AND handshake = $2 LIMIT 1', [username, handshake]);
    return r.rows[0] ? this.row(r.rows[0]) : null;
  }
  async getUser(username: string) { const r = await this.pool.query('SELECT * FROM highscores WHERE username = $1 LIMIT 1', [username]); return r.rows[0] ? this.row(r.rows[0]) : null; }
  async setScore(username: string, score: number, rotate: boolean) {
    const s = Math.round(score) || 0;
    if (!rotate) { await this.pool.query('UPDATE highscores SET score = $1 WHERE username = $2', [s, username]); return null; }
    const hs = newHandshake();
    await this.pool.query('UPDATE highscores SET score = $1, handshake = $2 WHERE username = $3', [s, hs, username]);
    return hs;
  }
  async submitStreak(username: string, date: string, games: number, points: number) {
    await this.pool.query('UPDATE highscores SET dateset = $1, games = $2, points = $3 WHERE username = $4', [date, games, points, username]);
  }
  async streaks() {
    const r = await this.pool.query('SELECT username, dateset, games, points FROM highscores ORDER BY games DESC, points DESC LIMIT 10');
    return r.rows.map((x) => ({ username: String(x.username), dateset: String(x.dateset ?? ''), games: Number(x.games) || 0, points: Number(x.points) || 0 }));
  }
  async top() {
    const r = await this.pool.query('SELECT username, score FROM highscores ORDER BY score DESC LIMIT 10');
    return r.rows.map((x) => ({ username: String(x.username), score: Number(x.score) || 0 }));
  }
  async close() { await this.pool.end(); }
}

/** Postgres if configured and reachable, else memory. Never logs the connection settings. */
export async function openStore(cfg: ConstructorParameters<typeof Pool>[0] | null): Promise<Store> {
  if (cfg) {
    const pg = new PgStore(cfg);
    try { await pg.init(); console.log('database: postgres ready'); return pg; }
    catch (e) { console.error('database unavailable, using the in-memory score list:', (e as { code?: string }).code ?? 'error'); await pg.close().catch(() => {}); }
  } else console.log('database: none configured, using the in-memory score list');
  const m = new MemoryStore(); await m.init(); return m;
}

/** the original's date label: today in US Pacific-ish (UTC-5 shift), MM-DD-YYYY */
export function dateLabel(now = new Date()): string {
  const adj = new Date(now.getTime() - 5 * 3600_000), t = adj.toISOString().slice(0, 10);
  return t.slice(5) + '-' + t.slice(0, 4);
}
