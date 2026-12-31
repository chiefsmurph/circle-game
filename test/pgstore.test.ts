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
