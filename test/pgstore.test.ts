// The SQL runs against pg-mem (an in-memory Postgres) with the EXISTING highscores table already holding old rows.
import { newDb } from 'pg-mem';
import { describe, expect, it } from 'vitest';
import { PgStore } from '../server/store';

async function setup() {
  const db = newDb(); const { Pool } = db.adapters.createPg();
  const pool = new Pool();
  // exactly the original table + two rows the old game wrote (uuid v1 handshakes)
  await pool.query('CREATE TABLE highscores (scoreId serial primary key, username VARCHAR(20) not null, handshake VARCHAR(40), dateset varchar(40), games INT, points INT, score INT)');
  await pool.query("INSERT INTO highscores (username, handshake, dateset, games, points, score) VALUES ('oldtimer', '6c84fb90-12c4-11e1-840d-7b25c5ee775a', '12-01-2026', 7, 900, 412), ('dikfuk', 'abc', '12-02-2026', 4, 300, 150)");
  const store = new PgStore(pool as never); // init() (the original CREATE TABLE IF NOT EXISTS) is not run: pg-mem cannot parse it
  return { store, pool };
}
describe('PgStore on the existing table', () => {
  it('keeps old rows and the old handshake login working', async () => {
    const { store, pool } = await setup();
    const u = await store.verify('oldtimer', '6c84fb90-12c4-11e1-840d-7b25c5ee775a'); expect(u?.score).toBe(412);
    expect(await store.verify('oldtimer', 'nope')).toBeNull();
    expect((await pool.query('SELECT count(*)::int AS n FROM highscores')).rows[0].n).toBe(2);
  });
  it('creates users (case-insensitive taken check), scores, rotating handshake, streaks, top lists', async () => {
    const { store } = await setup();
    expect(await store.nameTaken('OLDTIMER')).toBe(true);
    const n = await store.createUser('newbie1'); expect(n).toMatchObject({ username: 'newbie1', score: 100 }); expect(n!.handshake).toHaveLength(36);
    expect(await store.createUser('NEWBIE1')).toBeNull();
    const hs = await store.setScore('newbie1', 143.2, true); expect(hs).toHaveLength(36); expect(hs).not.toBe(n!.handshake);
    expect(await store.verify('newbie1', n!.handshake)).toBeNull(); expect((await store.verify('newbie1', hs!))!.score).toBe(143);
    expect(await store.setScore('newbie1', 150, false)).toBeNull(); expect((await store.getUser('newbie1'))!.handshake).toBe(hs);
    await store.submitStreak('newbie1', '12-30-2026', 9, 1000);
    const s = await store.streaks(); expect(s[0]).toMatchObject({ username: 'newbie1', games: 9, points: 1000, dateset: '12-30-2026' }); expect(s[1].username).toBe('oldtimer');
    expect((await store.top())[0]).toMatchObject({ username: 'oldtimer', score: 412 });
  });
  it('treats injection-looking text as plain data', async () => {
    const { store, pool } = await setup();
    expect(await store.verify("x' OR '1'='1", "' OR '1'='1")).toBeNull();
    await store.setScore("oldtimer'; DROP TABLE highscores; --", 5, true);
    expect((await pool.query('SELECT count(*)::int AS n FROM highscores')).rows[0].n).toBe(2);
  });
});

describe('recent winners table (new, additive)', () => {
  const H = 3_600_000;
  it('creates only the new table, records wins, windows use old timestamps, nothing is deleted or altered', async () => {
    const { store, pool } = await setup();
    await store.ensureWins(); // (pg-mem cannot re-run IF NOT EXISTS twice; real Postgres can)
    expect(store.winsOk).toBe(true);
    await store.recordWin('dayguy'); await store.recordWin('dayguy'); await store.recordWin('other');
    await store.recordWin('weekly', new Date(Date.now() - 3 * 24 * H)); await store.recordWin('oldie', new Date(Date.now() - 40 * 24 * H));
    await store.recordWin('hourly', new Date(Date.now() - 0.3 * H));
    const names = async (w: 'hour' | 'day' | 'week' | 'month') => (await store.recentWinners(w)).map((r) => r.username + ':' + r.wins);
    expect(await names('hour')).toEqual(['dayguy:2', 'other:1', 'hourly:1']);
    expect(await names('day')).toEqual(['dayguy:2', 'other:1', 'hourly:1']);
    expect(await names('week')).toEqual(['dayguy:2', 'other:1', 'hourly:1', 'weekly:1']);
    expect(await names('month')).not.toContain('oldie:1');
    expect((await pool.query('SELECT count(*)::int AS n FROM matchwins')).rows[0].n).toBe(6); // the old row is still there
    expect((await pool.query('SELECT count(*)::int AS n FROM highscores')).rows[0].n).toBe(2);
    for (let i = 0; i < 12; i++) await store.recordWin('bulk' + i);
    expect((await store.recentWinners('hour')).length).toBe(10);
    await store.recordWin("x'); DROP TABLE h;--");
    expect((await pool.query('SELECT count(*)::int AS n FROM highscores')).rows[0].n).toBe(2);
  });
  it('if the new table cannot be made, Postgres still works for accounts and the board is empty (one log line)', async () => {
    const { pool } = await setup(); const errs: string[] = []; const orig = console.error; console.error = (...a: unknown[]) => { errs.push(a.join(' ')); };
    const failing = { query: (sql: string, p?: unknown[]) => (/matchwins/.test(sql) ? Promise.reject(Object.assign(new Error('permission denied'), { code: '42501' })) : pool.query(sql, p as never)), on() {} };
    const s = new PgStore(failing as never);
    try {
      await s.ensureWins();
      expect(s.winsOk).toBe(false); expect(errs.length).toBe(1);
      await s.recordWin('somebody'); expect(await s.recentWinners('day')).toEqual([]);
      expect((await s.verify('oldtimer', '6c84fb90-12c4-11e1-840d-7b25c5ee775a'))?.score).toBe(412);
    } finally { console.error = orig; }
  });
  it('keeps how people play: speed over the last 7 games, games and minutes in the last 24 h and 7 days', async () => {
    const { store, pool } = await setup(); await store.ensureRounds(); expect(store.roundsOk).toBe(true);
    const row = (game: string, taps: number, won = false) => ({ username: 'oldtimer', game, seconds: 15, taps, people: 2, computers: 2, won, pct: 30 });
    await store.recordRounds([row('old', 150)]); await pool.query("UPDATE circle_rounds SET played_at = $1", [new Date(Date.now() - 3 * 86_400_000)]);
    for (let i = 0; i < 7; i++) await store.recordRounds([row('g' + i, 45, i === 0), row('g' + i, 45)]);
    const p = await store.profile('oldtimer');
    expect(p.speed).toBeCloseTo(3); expect(p).toMatchObject({ games: 8, games24h: 7, minutes24h: 3.5, games7d: 8, minutes7d: 3.8 }); expect(p.winRate).toBeCloseTo(1 / 15);
    expect((await store.profile('nobody')).speed).toBeNull();
  });
});
