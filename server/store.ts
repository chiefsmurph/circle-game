// Users + high scores. Postgres when a database is configured (the EXISTING `highscores` table, no destructive changes),
// otherwise an in-memory list so the game still runs.
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { WIN_WINDOW_MS, WinRow, WinWindow } from '../shared/protocol';

export interface UserRow { username: string; handshake: string; score: number; games: number; points: number }
export interface StreakRow { username: string; dateset: string; games: number; points: number }
export interface TopRow { username: string; score: number }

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
