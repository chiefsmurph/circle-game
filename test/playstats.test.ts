import { afterEach, describe, expect, it } from 'vitest';
import { newDb } from 'pg-mem';
import { MemoryStore, PgStore, playStatsOf } from '../server/store';
import { createGameServer, GameServer } from '../server/index';

const H = 3_600_000, D = 24 * H, now = Date.parse('2027-03-10T20:00:00Z');
const row = (game: string, username: string, people: number, ago: number) => ({ game, username, people, at: now - ago });
const round = (game: string, username: string, people: number) => ({ username, game, seconds: 15, taps: 30, people, computers: 4 - people, won: false, pct: 25 });
let gs: GameServer | null = null;
afterEach(async () => { await gs?.close(); gs = null; });

describe('games played', () => {
  it('counts a game once however many rounds or people, in each window', () => {
    const s = playStatsOf([row('a', 'ann', 2, H), row('a', 'bob', 2, H), row('a', 'ann', 2, H + 20_000), row('b', 'ann', 1, 3 * D), row('c', 'cat', 2, 20 * D), row('d', 'dan', 1, 200 * D), row('e', 'eve', 1, 400 * D)], now);
    expect(s.windows.day).toEqual({ games: 1, withPeople: 1, players: 2 }); expect(s.windows.week).toEqual({ games: 2, withPeople: 1, players: 2 });
    expect(s.windows.month).toEqual({ games: 3, withPeople: 2, players: 3 }); expect(s.windows.year).toEqual({ games: 4, withPeople: 2, players: 4 });
  });
  it('30 days in Los Angeles, across the clock change, a game on the day it started', () => {
    const t = Date.parse('2027-03-15T06:30:00Z'); // 11:30 PM on the 14th in Los Angeles, the day clocks changed
    const s = playStatsOf([{ game: 'x', username: 'ann', people: 1, at: t - 60_000 }, { game: 'x', username: 'ann', people: 2, at: t }], t);
    expect(s.days).toHaveLength(30); expect(new Set(s.days.map((d) => d.day)).size).toBe(30); expect(s.days[29]).toEqual({ day: '2027-03-14', games: 1, withPeople: 1 });
  });
  it('nothing played yet', () => { const s = playStatsOf([], now); expect(s.since).toBeNull(); expect(s.windows.year.games).toBe(0); });
  it('same numbers from Postgres', async () => {
    const { Pool } = newDb().adapters.createPg(), pool = new Pool(), st = new PgStore(pool as never);
    expect((await st.playStats()).windows.day.games).toBe(0);
    await pool.query('CREATE TABLE circle_rounds (id serial primary key, username VARCHAR(20) not null, played_at timestamptz not null default now(), game VARCHAR(16) not null, seconds INT not null, taps INT not null, people INT not null, computers INT not null, won BOOLEAN not null, pct REAL not null)'); st.roundsOk = true;
    await st.recordRounds([round('g1', 'ann', 2), round('g1', 'bob', 2), round('g2', 'ann', 1)]);
    expect((await st.playStats()).windows.day).toEqual({ games: 2, withPeople: 1, players: 2 });
  });
});
describe('the numbers page', () => {
  const key = 'abcdef0123456789abcdef', open = async (statsKey?: string) => { const store = new MemoryStore(); await store.recordRounds([round('g1', 'secretann', 2), round('g1', 'secretbob', 2)]); gs = await createGameServer({ port: 0, host: '127.0.0.1', store, staticDir: null, classicDir: null, statsKey }); return (p: string) => fetch(`http://127.0.0.1:${gs!.port}/circleclash/${p}`); };
  it('needs the key, shows counts, never names', async () => {
    const get = await open(key), r = await get('stats/' + key), html = await r.text();
    expect(r.status).toBe(200); expect(r.headers.get('x-robots-tag')).toBe('noindex'); expect(html).toContain('24 hours'); expect(html).not.toMatch(/secret/);
    expect((await get('stats/' + key.replace('a', 'b'))).status).toBe(404); expect((await get('stats')).status).toBe(404);
    expect((await (await get('online')).json()).games24h).toBe(1);
  });
  it('no key or a weak key = no page', async () => { const get = await open('short'); expect((await get('stats/short')).status).toBe(404); });
});
