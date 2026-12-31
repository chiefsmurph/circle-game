// Users + high scores. Postgres when a database is configured (the EXISTING `highscores` table, no destructive changes),
// otherwise an in-memory list so the game still runs.
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';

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
