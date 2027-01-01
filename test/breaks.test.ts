// take a break, recent winners, chat between games (match end lasts longer)
import { afterEach, describe, expect, it } from 'vitest';
import { ARENAS } from '../shared/engine/config';
import { WIN_WINDOW_MS } from '../shared/protocol';
import { DEFAULT_TIMINGS } from '../server/rooms';
import { MemoryStore } from '../server/store';
import { Client, sleep, startServer, until } from './helpers';
import type { GameServer } from '../server/index';

let gs: GameServer; const clients: Client[] = [];
const mk = async (name?: string) => { const c = new Client(gs); clients.push(c); await c.register(name); return c; };
afterEach(async () => { clients.splice(0).forEach((c) => c.close()); await gs?.close(); gs = undefined as never; });
const main = async (n: number) => { const cs: Client[] = []; for (let i = 0; i < n; i++) { const c = await mk(); await c.joinMain(); cs.push(c); } return cs; };
const info = (c: Client, of: Client) => c.state!.players.find((p) => p.seat === of.seat)!;
/** tap hard with `who` until the phase leaves play */
async function tapUntilNotPlay(who: Client[], watch: Client) {
  const ar = ARENAS.tall; let n = 0;
  while (watch.state?.phase === 'play' || watch.state?.phase === 'count') { for (const c of who) c.tap(Math.random() * ar.w, Math.random() * ar.h, ++n); await sleep(100); }
}

describe('timings', () => {
  it('the match end screen lasts 25 s so people can chat', () => { expect(DEFAULT_TIMINGS.matchEndMs).toBe(25000); });
});

describe('take a break', () => {
  it('only a strict boolean, only between games; keeps the seat, is tagged, announced in chat, and I\'M BACK ends it', async () => {
    gs = await startServer({ lobbyMs: 60000 });
    const [a, b, c] = await main(3);
    await until(() => a.state?.players.length === 3 && !a.state.players.some((p) => p.bot), 3000);
    for (const bad of ['true', 1, null, { on: true }, [true], undefined]) a.s.emit('break', bad);
    await sleep(150); expect(info(b, a).onBreak).toBeFalsy();
    a.s.emit('break', true);
    await until(() => info(b, a).onBreak === true, 2000, 'on break');
    expect(info(b, a).watching).toBe(false);
    expect(info(b, a)).toBeTruthy(); // seat kept
    expect(b.chats.some((m) => m.username === 'CB' && m.msg.includes(`${a.name} is taking a break`))).toBe(true);
    a.s.emit('break', false);
    await until(() => !info(b, a).onBreak, 2000, 'back');
    expect(b.chats.some((m) => m.msg.includes(`${a.name} is back`))).toBe(true);
    void c;
  });

  it('is refused in the middle of a round', async () => {
    gs = await startServer();
    const a = await mk(), b = await mk(); const r = await a.create(); await b.joinCode(r.code);
    await a.waitPhase('play'); a.s.emit('break', true); await sleep(200);
    expect(info(b, a).onBreak).toBeFalsy();
  });

  it('a person on break is not put into the next rounds; I\'M BACK puts them in', async () => {
    gs = await startServer({ lobbyMs: 400 });
    const [a, b, c] = await main(3);
    c.s.emit('break', true); await until(() => info(a, c).onBreak === true, 2000);
    await a.waitPhase('play', 6000);
    expect(a.start!.active).toContain(a.seat); expect(a.start!.active).toContain(b.seat); expect(a.start!.active).not.toContain(c.seat); // (two active humans: a computer fills in)
    expect(info(a, c).watching).toBe(false);
    await tapUntilNotPlay([a], a);
    c.s.emit('break', false); await until(() => !info(a, c).onBreak, 2000);
    await until(() => a.start && a.start.round >= 2 && a.start.active.includes(c.seat), 20000, 'c in a later round');
  });

  it('rounds never start with no active connected human; computers alone never play', async () => {
    gs = await startServer({ lobbyMs: 500 });
    const [a] = await main(1);
    await until(() => a.state?.players.length === 4, 3000, 'computers');
    a.s.emit('break', true); await until(() => info(a, a).onBreak === true, 2000);
    await sleep(1300);
    expect(a.state!.phase).toBe('lobby'); expect(a.start).toBeNull();
    a.s.emit('break', false); await a.waitPhase('play', 6000);
  });

  it('people on break do not count for the computer rule, but do for room emptiness', async () => {
    gs = await startServer({ lobbyMs: 60000 });
    const [a, b, c] = await main(3); const bots = () => a.state!.players.filter((p) => p.bot).length;
    await until(() => a.state?.players.length === 4 && bots() === 1, 4000, 'one computer with three people');
    c.s.emit('break', true);
    await until(() => bots() === 2, 4000, 'a second computer with two active humans');
    c.s.emit('break', false);
    await until(() => bots() === 1, 3000, 'computer leaves again');
    // everyone on a break: the room is not empty (settings are kept), it only resets when they leave
    gs.rooms.byCode.get('main-1')!.settings.size = 'large';
    a.s.emit('break', true); b.s.emit('break', true); c.s.emit('break', true);
    await until(() => info(a, c).onBreak && info(a, b).onBreak, 2000);
    expect(gs.rooms.byCode.get('main-1')!.settings.size).toBe('large');
    expect(gs.rooms.byCode.get('main-1')!.isEmpty()).toBe(false);
    for (const x of [a, b, c]) x.s.emit('leaveRoom');
    await until(() => gs.rooms.byCode.get('main-1')!.isEmpty(), 2000);
    await until(() => gs.rooms.byCode.get('main-1')!.settings.size === 'medium', 2000, 'reset');
  });

  it('the match winner who goes on break loses the pick', async () => {
    gs = await startServer({ matchEndMs: 5000 });
    const a = await mk(), b = await mk(), c = await mk(); for (const x of [a, b, c]) await x.joinMain();
    while (!a.matchEnds.length) { await tapUntilNotPlay([a], a); await sleep(150); if (a.ends.length > 6) break; }
    await a.waitPhase('matchEnd', 8000);
    expect(b.state!.picker).toBe(a.seat);
    a.s.emit('break', true);
    await until(() => b.state!.picker === -1 && info(b, a).onBreak === true, 2000, 'pick lost');
    await b.waitPhase('lobby', 9000); // after the match end the room goes to the lobby; no round without a second active player... c and b are active, so a round follows
  }, 30000);

  it('reconnecting during a break keeps the break', async () => {
    gs = await startServer({ lobbyMs: 60000 });
    const [a, b] = await main(2); void b;
    a.s.emit('break', true); await until(() => info(b, a).onBreak === true, 2000);
    const a2 = new Client(gs); clients.push(a2); await a2.login(a.name, a.handshake);
    expect((await a2.emit('resume', { token: a.token })).ok).toBe(true);
    await until(() => a2.state?.you === a.seat, 2000);
    expect(info(a2, a2).onBreak).toBe(true);
    expect(info(b, a).onBreak).toBe(true);
  });

  it('after the break limit a full main room takes the seat back; a room with space leaves them', async () => {
    gs = await startServer({ lobbyMs: 60000, breakMs: 400 });
    const cs = await main(6); const [a] = cs;
    a.s.emit('break', true); await until(() => info(cs[1], a).onBreak === true, 2000);
    await until(() => a.kicked > 0, 3000, 'released');
    await until(() => cs[1].state!.players.length === 5, 2000);
    // not full: leave them
    const b = cs[1]; b.s.emit('break', true); await until(() => info(cs[2], b).onBreak === true, 2000);
    await sleep(900);
    expect(b.kicked).toBe(0); expect(info(cs[2], b).onBreak).toBe(true);
    // when the room later fills and somebody wants in, the stale break gives the place
    const extra = await mk(); expect((await extra.joinMain()).code).toBe('main-1');
    const again = await mk(); expect((await again.joinMain()).code).toBe('main-1');
    await until(() => b.kicked > 0, 2000, 'b released for the newcomer');
  });
});

describe('recent winners', () => {
  it('rolling windows count the matches won inside them, top 10, ties by the most recent win', async () => {
    gs = await startServer({ winnersCacheMs: 0 });
    const st = gs.store as MemoryStore, H = 3_600_000, ago = (ms: number) => new Date(Date.now() - ms);
    await st.recordWin('olddude', ago(40 * 24 * H)); await st.recordWin('olddude', ago(35 * 24 * H));
    await st.recordWin('weekly', ago(3 * 24 * H)); await st.recordWin('weekly', ago(2 * 24 * H));
    await st.recordWin('dayguy', ago(5 * H)); await st.recordWin('dayguy', ago(2 * H)); await st.recordWin('dayguy', ago(H * 0.5));
    await st.recordWin('hourly', ago(10 * 60_000)); await st.recordWin('hourly', ago(20 * 60_000));
    await st.recordWin('hourly2', ago(30 * 60_000)); await st.recordWin('hourly2', ago(5 * 60_000));
    const names = async (w: 'hour' | 'day' | 'week' | 'month') => (await st.recentWinners(w)).map((r) => r.username + ':' + r.wins);
    expect(await names('hour')).toEqual(['hourly2:2', 'hourly:2', 'dayguy:1']); // tie on 2: hourly2 won most recently
    expect(await names('day')).toEqual(['dayguy:3', 'hourly2:2', 'hourly:2']);
    expect(await names('week')).toEqual(['dayguy:3', 'hourly2:2', 'hourly:2', 'weekly:2']);
    expect(await names('month')).not.toContain('olddude:2'); expect(WIN_WINDOW_MS.month).toBe(30 * 86_400_000);
    for (let i = 0; i < 12; i++) await st.recordWin('bulk' + i);
    expect((await st.recentWinners('hour')).length).toBe(10);
  });

  it('records a win when a human wins a main-room match, not in a private game; the socket event answers and validates', async () => {
    gs = await startServer({ winnersCacheMs: 0 });
    // private game: nothing recorded
    const p1 = await mk(), p2 = await mk(); const r = await p1.create(); await p2.joinCode(r.code);
    while (!p1.matchEnds.length) { await tapUntilNotPlay([p1], p1); await sleep(100); }
    expect(await gs.store.recentWinners('hour')).toEqual([]);
    p1.s.emit('leaveRoom'); p2.s.emit('leaveRoom');
    const a = await mk(), b = await mk(), c = await mk(); for (const x of [a, b, c]) await x.joinMain(); // three people: no computer, only a plays
    while (!a.matchEnds.length) { await tapUntilNotPlay([a], a); await sleep(100); if (a.ends.length > 12) break; }
    await until(() => a.matchEnds.length > 0, 8000);
    expect(a.matchEnds[0].winners).toEqual([a.seat]);
    await until(async () => (await gs.store.recentWinners('hour')).length > 0, 3000, 'win recorded');
    expect((gs.store as MemoryStore).wins[0].beaten).toBe(2); // two people beaten
    a.s.emit('recentWinners', { window: 'hour' });
    const got = await until(() => (a.got.recentWinners as any[] | undefined)?.[0], 3000, 'board');
    expect(got.window).toBe('hour'); expect(got.rows).toEqual([{ username: a.name, wins: 1 }]);
    const before = (a.got.recentWinners ?? []).length;
    for (const bad of ['hour', 'year', { window: 'decade' }, { window: 5 }, { window: '__proto__' }, null, 3]) a.s.emit('recentWinners', bad);
    await sleep(200); expect((a.got.recentWinners ?? []).length).toBe(before);
    a.s.emit('recentWinners', { window: 'day' }); await until(() => (a.got.recentWinners ?? []).length === before + 1, 2000);
  }, 40000);

  it('the answer is cached for a few seconds and the socket cannot hammer the database', async () => {
    gs = await startServer({ winnersCacheMs: 400 });
    const st = gs.store as MemoryStore; let calls = 0; const orig = st.recentWinners.bind(st); st.recentWinners = async (w) => { calls++; return orig(w); };
    const a = await mk();
    await st.recordWin('first');
    a.s.emit('recentWinners', { window: 'day' }); await until(() => a.got.recentWinners?.length === 1, 2000);
    await st.recordWin('second'); // not visible until the cache runs out
    a.s.emit('recentWinners', { window: 'day' }); await until(() => a.got.recentWinners?.length === 2, 2000);
    expect(calls).toBe(1); expect((a.got.recentWinners![1] as any).rows).toHaveLength(1);
    await sleep(500);
    a.s.emit('recentWinners', { window: 'day' }); await until(() => a.got.recentWinners?.length === 3, 2000);
    expect(calls).toBe(2); expect((a.got.recentWinners![2] as any).rows).toHaveLength(2);
    // a flood of requests: far fewer answers than asks
    const n0 = a.got.recentWinners!.length;
    for (let i = 0; i < 40; i++) a.s.emit('recentWinners', { window: 'week' });
    await sleep(500); expect(a.got.recentWinners!.length - n0).toBeLessThan(10);
  });
});

describe('GET /online', () => {
  it('returns playing and guests (people not on the owner list), never names', async () => {
    gs = await startServer({ lobbyMs: 60000 });
    const a = await mk('JohnN'), b = await mk('kingjohn'), c = await mk('somebody'); for (const x of [a, b, c]) await x.joinMain();
    await until(() => c.state?.players.length === 3, 2000);
    const r = await (await fetch(`http://127.0.0.1:${gs.port}/circleclash/online`)).json();
    expect(r).toEqual({ playing: 3, guests: 1 });
  });
});
