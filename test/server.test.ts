import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ARENAS } from '../shared/engine/config';
import { bruteCount, Client, sleep, startServer, until } from './helpers';
import type { GameServer } from '../server/index';

let gs: GameServer; const clients: Client[] = [];
const mk = async (name?: string) => { const c = new Client(gs); clients.push(c); await c.register(name); return c; };
beforeEach(async () => { gs = await startServer(); });
afterEach(async () => { clients.splice(0).forEach((c) => c.close()); await gs.close(); });

/** both players tap at random spots (distinct points) for the whole round */
async function tapRound(cs: Client[], rate = 8) {
  const ar = ARENAS.tall; let n = 0;
  await until(() => cs.every((c) => c.state?.phase === 'play'), 8000, 'play');
  while (cs[0].state?.phase === 'play') {
    for (const c of cs) c.tap(Math.random() * ar.w, Math.random() * ar.h, ++n);
    await sleep(1000 / rate);
  }
}

describe('accounts', () => {
  it('creates a name, rejects bad words / short / taken / spaces / symbols, and the handshake login still works', async () => {
    const t = async (name: string) => { const a = new Client(gs); clients.push(a); await a.connected(); return new Promise<any>((res) => { a.s.once('username-feedback', res); a.s.emit('usernameSubmit', { username: name }); }); };
    expect((await t('ab')).msg).toMatch(/3-10/);
    expect((await t('abcdefghijk')).msg).toMatch(/3-10/);
    expect((await t('has space')).msg).toMatch(/spaces/);
    expect((await t('sh!t<b>')).msg).toMatch(/letters and numbers/);
    expect((await t('bigcock1')).msg).toMatch(/curse/);
    expect((await t('manik')).msg).toMatch(/taken/); // bot names are reserved
    const ok = await t('Zed123'); expect(ok.res).toBe('good'); expect(ok.score).toBe(100);
    const b = new Client(gs); clients.push(b); await b.connected();
    const dup = await new Promise<any>((res) => { b.s.once('username-feedback', res); b.s.emit('usernameSubmit', { username: 'zed123' }); });
    expect(dup.msg).toMatch(/taken/);
    const c = new Client(gs); clients.push(c);
    expect((await c.login('Zed123', ok.handshake)).res).toBe(true);
    const d = new Client(gs); clients.push(d);
    expect((await d.login('Zed123', 'wrong')).res).toBe(false);
  });
  it('cannot play without a name', async () => {
    const a = new Client(gs); clients.push(a); await a.connected();
    expect((await a.create()).ok).toBe(false);
  });
});

describe('a full match between two phones', () => {
  it('plays to the end; server counts equal an independent recount; scores follow the old rules', async () => {
    const a = await mk(), b = await mk();
    const r = await a.create(); expect(r.ok).toBe(true); expect(r.code).toMatch(/^[a-z0-9]{7}$/);
    expect((await b.joinCode(r.code)).ok).toBe(true);
    let rounds = 0;
    while (!a.matchEnds.length && rounds < 6) {
      await tapRound([a, b]); rounds++;
      await until(() => a.ends.length >= rounds && b.ends.length >= rounds, 5000, 'roundEnd');
      const end = a.ends[rounds - 1], start = a.start!;
      const brute = bruteCount(start, a.taps);
      expect(Array.from({ length: start.n }, (_, i) => end.counts[i])).toEqual(brute);
      expect(b.ends[rounds - 1]).toEqual(end); // both see the same server result
      expect(end.pct.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(100.5);
      const best = Math.max(...brute); expect(end.winners).toHaveLength(1); expect(brute[end.winners[0]]).toBe(best); // always one winner, and the screen says so
      brute.forEach((_, i) => { if (i !== end.winners[0]) expect(end.pct[end.winners[0]]).toBeGreaterThan(end.pct[i]); });
      await a.waitPhase('count', 4000).catch(() => {});
    }
    await until(() => a.matchEnds.length > 0, 5000, 'matchEnd');
    const m = a.matchEnds[0];
    expect(m.winners.length).toBeGreaterThan(0);
    const wins = m.wins; expect(Math.max(...wins) >= 3 || a.ends.length === 5).toBe(true);
    expect(b.matchEnds[0]).toEqual(m);
    // scores: winner went up, loser down (unless tie), straight from the old formula
    const last = a.ends[a.ends.length - 1];
    expect(a.updates.length).toBeGreaterThan(0);
    const ua = await gs.store.getUser(a.name), ub = await gs.store.getUser(b.name);
    expect(ua!.score + ub!.score).not.toBe(200); // someone's score moved
    expect(last.winBy).toBeGreaterThanOrEqual(0);
  });

  it('applies the original multipliers exactly', async () => {
    const a = await mk(), b = await mk();
    const r = await a.create(); await b.joinCode(r.code);
    // a taps a lot, b never
    await until(() => a.state?.phase === 'play', 8000);
    const ar = ARENAS.tall; let n = 0;
    while (a.state?.phase === 'play') { a.tap(Math.random() * ar.w, Math.random() * ar.h, ++n); await sleep(120); }
    const e = await until(() => a.ends[0], 5000, 'end');
    expect(e.winners).toEqual([a.seat]);
    const up = Math.ceil(100 * (1 + (e.winByPerc * 2 / 2) / 100)), down = Math.ceil(100 * (1 - (e.winByPerc / 3) / 100));
    await until(async () => (await gs.store.getUser(a.name))!.score !== 100, 3000, 'score');
    expect((await gs.store.getUser(a.name))!.score).toBe(up);
    expect((await gs.store.getUser(b.name))!.score).toBe(down);
    const st = gs.rooms.streakOf(a.name); expect(st.cur.games).toBe(1); expect(st.cur.points).toBe(e.winBy);
    await until(async () => (await gs.store.getUser(a.name))!.games === 1, 3000, 'streak saved');
    expect((await gs.store.streaks())[0].username).toBe(a.name);
  });
});

describe('rooms', () => {
  it('six players share one private room, the seventh is turned away; all get distinct seats', async () => {
    const host = await mk(); const code = (await host.create()).code;
    const others = []; for (let i = 0; i < 5; i++) { const c = await mk(); expect((await c.joinCode(code)).ok).toBe(true); others.push(c); }
    const seventh = await mk(); const r = await seventh.joinCode(code); expect(r.ok).toBe(false); expect(r.error).toMatch(/full/);
    const all = [host, ...others]; await until(() => all.every((c) => c.state?.players.length === 6), 3000);
    expect(new Set(all.map((c) => c.seat)).size).toBe(6);
    // play a round with six, everyone taps; the recount still agrees
    await tapRound(all, 6);
    await until(() => host.ends.length >= 1, 5000);
    expect(Array.from({ length: 6 }, (_, i) => host.ends[0].counts[i])).toEqual(bruteCount(host.start!, host.taps));
    expect(host.start!.active.length).toBe(6);
  });

  it('everyone lands in ONE main room; a second opens only when it is full', async () => {
    const cs: Client[] = []; const codes = new Set<string>();
    for (let i = 0; i < 6; i++) { const c = await mk(); const r = await c.joinMain(); codes.add(r.code); cs.push(c); }
    expect([...codes]).toEqual(['main-1']);
    const c7 = await mk(); const r7 = await c7.joinMain(); expect(r7.code).toBe('main-2');
    const c8 = await mk(); expect((await c8.joinMain()).code).toBe('main-2');
    expect(c7.state!.settings).toEqual({ size: 'medium', speed: 'medium', round: 15, best: 1, pace: 'random' });
  });

  it('main room: computers fill the board to four, one steps out per person, none from four people up, all gone when it empties', async () => {
    const a = await mk(); await a.joinMain(); const bots = () => a.state!.players.filter((p) => p.bot);
    const mix = (people: number, comps: number) => until(() => a.state?.players.length === people + comps && bots().length === comps, 5000, `${people} people + ${comps} computers`);
    await mix(1, 3); expect(bots().map((p) => p.name)).toContain('COMPUTER'); expect(new Set(bots().map((p) => p.name)).size).toBe(3);
    const room = gs.rooms.byCode.get('main-1')!; expect(new Set(room.bots().map((s) => s.bot!.habit)).size).toBe(3);
    const b = await mk(); await b.joinMain(); await mix(2, 2);
    expect(a.state!.players.every((p) => p.wins === 0)).toBe(true);
    const on = async () => (await (await fetch(`http://127.0.0.1:${gs.port}/circleclash/online`)).json()).playing;
    expect(await on()).toBe(2); // people only, not the computers
    const c = await mk(); await c.joinMain(); await mix(3, 1);
    const d = await mk(); await d.joinMain(); await mix(4, 0);
    d.s.emit('leaveRoom'); await mix(3, 1); c.s.emit('leaveRoom'); await mix(2, 2);
    a.s.emit('leaveRoom'); b.s.emit('leaveRoom'); await until(() => room.present().length === 0, 3000, 'empty room has no computers');
  });

  it('private rooms have no bots unless the host adds one', async () => {
    const a = await mk(); const { code } = await a.create(); await sleep(600);
    expect(a.state!.players.length).toBe(1);
    a.s.emit('addBot'); await until(() => a.state!.players.length === 2, 2000);
    expect(a.state!.players[1].bot).toBe(true);
    const b = await mk(); await b.joinCode(code); b.s.emit('addBot'); await sleep(200);
    expect(a.state!.players.length).toBe(3); // b is not the host: its addBot is ignored... host sees b joined only
  });

  it('private games are isolated: other rooms never see taps, chat or state, and codes cannot be guessed', async () => {
    const a1 = await mk(), a2 = await mk(), b1 = await mk(), b2 = await mk();
    const ra = await a1.create(), rb = await b1.create();
    expect(ra.code).not.toBe(rb.code);
    await a2.joinCode(ra.code); await b2.joinCode(rb.code);
    expect((await (await mk()).joinCode('nope123')).ok).toBe(false);
    expect((await (await mk()).joinCode('main-1')).ok).toBe(false); // main is not joinable by code
    a1.s.emit('chat', { msg: 'secret-A' });
    await until(() => a2.chats.some((m) => m.msg === 'secret-A'), 2000);
    await sleep(200);
    expect(b1.chats.some((m) => m.msg === 'secret-A')).toBe(false);
    await until(() => a1.state?.phase === 'play' && b1.state?.phase === 'play', 8000);
    a1.tap(500, 500, 1); await sleep(150);
    expect(a2.taps.length).toBeGreaterThan(0);
    expect(b1.taps.filter((t) => t[0] > 0 && t[2] === 500 && t[3] === 500).length).toBe(0);
    expect(b1.state!.code).toBe(rb.code);
  });

  it('settings: host picks between games only; non-hosts cannot, and nobody can in the main room before a match is won', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(1); await b.joinCode(code);
    b.s.emit('settings', { size: 'large', speed: 'fast', round: 20 }); await sleep(100);
    expect(a.state!.settings).toEqual({ size: 'medium', speed: 'medium', round: 15, best: 1, pace: 'random' });
    a.s.emit('settings', { size: 'large', speed: 'fast', round: 20 }); await until(() => a.state!.settings.size === 'large' && a.state!.settings.round === 20, 2000);
    a.s.emit('settings', { size: 'huge', speed: 'warp', round: 7 }); await sleep(100);
    expect(a.state!.settings).toEqual({ size: 'large', speed: 'fast', round: 20, best: 1, pace: 'random' });
    await a.waitPhase('play'); a.s.emit('settings', { size: 'small', speed: 'slow', round: 10 }); await sleep(100);
    expect(a.state!.settings.size).toBe('large'); // not during a match
    const m1 = await mk(), m2 = await mk(); await m1.joinMain(); await m2.joinMain();
    m1.s.emit('settings', { size: 'small', speed: 'slow', round: 10 }); await sleep(100);
    expect(m1.state!.settings).toEqual({ size: 'medium', speed: 'medium', round: 15, best: 1, pace: 'random' });
  });

  it('pace: random unless the host picks one, and every player is told the same', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(1); await b.joinCode(code);
    b.s.emit('settings', { pace: 'rapid' }); a.s.emit('settings', { pace: 'warp' }); await sleep(100); expect(a.state!.settings.pace).toBe('random');
    a.s.emit('settings', { pace: 'rapid' }); await until(() => b.state!.settings.pace === 'rapid', 2000);
    await until(() => !!a.start && !!b.start, 8000, 'round starts'); expect(a.start!.pace).toBe('rapid'); expect(b.start!.pace).toBe('rapid');
  });

  it('main room: the human who wins the match picks the next game, only then, and an empty room goes back to medium', async () => {
    const a = await mk(), b = await mk(), c = await mk(); for (const x of [a, b, c]) await x.joinMain(); // three humans: no computer
    let stop = false; void (async () => { let n = 0; while (!stop) { if (a.state?.phase === 'play') a.tap(60 + Math.random() * 960, 60 + Math.random() * 1460, ++n); await sleep(90); } })();
    await until(() => a.state?.phase === 'matchEnd', 20000, 'match end'); stop = true;
    expect(a.state!.picker).toBe(a.seat);
    b.s.emit('settings', { size: 'large' }); await sleep(60); expect(a.state!.settings.size).toBe('medium'); // not the winner
    a.s.emit('settings', { size: 'large', speed: 'fast', round: 10 });
    await until(() => b.state!.settings.speed === 'fast', 400, 'picked'); expect(b.state!.settings).toEqual({ size: 'large', speed: 'fast', round: 10, best: 1, pace: 'random' });
    await until(() => b.start?.round === 1 && b.start.size === 'large' && b.start.speed === 'fast', 6000, 'next game uses them');
    a.s.emit('settings', { size: 'small' }); await sleep(60); expect(b.state!.settings.size).toBe('large'); expect(b.state!.picker).toBe(-1);
    for (const x of [a, b, c]) x.s.emit('leaveRoom'); await sleep(200);
    const d = await mk(); await d.joinMain(); await until(() => d.state, 2000); expect(d.state!.settings).toEqual({ size: 'medium', speed: 'medium', round: 15, best: 1, pace: 'random' });
  }, 40000);

  it('big room: every round is its own game; when nobody picks, the next one is a surprise; the big room can never be best of 5', async () => {
    const a = await mk(), b = await mk(), c = await mk(), d = await mk(); for (const x of [a, b, c, d]) await x.joinMain(); // four people: no computer, nobody taps
    const seen: string[] = [];
    for (let i = 1; i <= 5; i++) { await until(() => a.matchEnds.length >= i, 9000, 'game ' + i); expect(a.ends.length).toBe(i); expect(a.ends[i - 1]!.matchOver).toBe(true); expect(a.matchEnds[i - 1]!.best).toBe(1); seen.push(JSON.stringify(a.state!.settings)); }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
    a.s.emit('settings', { best: 5 }); await sleep(80); expect(a.state!.settings.best).toBe(1);
  }, 40000);

  it('watching: joining mid-round you watch, then play the next round', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    await a.waitPhase('play');
    const c = await mk(); await c.joinCode(code);
    await until(() => c.state?.players.find((p) => p.seat === c.seat)?.watching, 2000, 'watching');
    expect(c.start!.active).not.toContain(c.seat);
    c.tap(100, 100, 1); await sleep(100); expect(c.taps.filter((t) => t[1] === c.seat).length).toBe(0);
    await until(() => c.start?.active.includes(c.seat) && c.state?.phase !== 'reveal', 8000, 'plays next round');
  });
});

describe('leaving and reconnecting', () => {
  it('a player who reconnects within the grace period gets the same seat (and the live picture back)', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    await a.waitPhase('play'); const seat = b.seat, token = b.token; b.tap(300, 300, 1); await sleep(100);
    b.s.close();
    await until(() => a.state!.players.find((p) => p.seat === seat)?.connected === false, 2000, 'marked away');
    const b2 = new Client(gs); clients.push(b2); expect((await b2.login(b.name, b.handshake)).res).toBe(true);
    const r = await b2.emit<{ ok: boolean }>('resume', { token }); expect(r.ok).toBe(true);
    await until(() => b2.state?.you === seat, 2000);
    expect(b2.taps.some((t) => t[1] === seat && t[2] === 300)).toBe(true);
    await until(() => a.state!.players.find((p) => p.seat === seat)?.connected === true, 2000);
  });
  it('after the grace period the seat is gone; with only one left the game stops', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    await a.waitPhase('play'); b.s.close();
    await until(() => a.aborted > 0, 4000, 'abort when only one is left');
    await until(() => a.state!.players.length === 1, 3000, 'seat released');
    expect(a.state!.phase).toBe('lobby');
  });
  it('with three players, one leaving mid-round does not stop the game', async () => {
    const a = await mk(), b = await mk(), c = await mk(); const { code } = await a.create(); await b.joinCode(code); await c.joinCode(code);
    await a.waitPhase('play'); c.s.emit('leaveRoom');
    await until(() => a.ends.length === 1, 4000, 'round still finishes');
    expect(a.aborted).toBe(0);
    expect(a.ends[0].active.length).toBe(3);
    await until(() => a.state!.players.length === 2, 3000);
  });
  it('the host role moves on when the host leaves', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    a.s.emit('leaveRoom'); await until(() => b.state!.players.length === 1 && b.state!.players[0].host, 2000);
  });
});

describe('hostile clients', () => {
  async function inPlay() { const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code); await a.waitPhase('play'); return { a, b }; }

  it('malformed input of every kind is ignored and the server keeps working', async () => {
    const { a, b } = await inPlay();
    const junk: unknown[] = [null, undefined, 5, 'x', [], [1, 2], {}, { x: 'a', y: 1 }, { x: NaN, y: 1 }, { x: Infinity, y: 2 }, { x: {}, y: [] }, { x: 1 }, true, () => 1];
    for (const j of junk) { try { a.s.emit('tap', j as never); a.s.emit('chat', j as never); a.s.emit('settings', j as never); a.s.emit('play', j as never); a.s.emit('resume', j as never); a.s.emit('usernameSubmit', j as never); a.s.emit('verifyLogin', j as never); } catch { /* client side serialization */ } }
    a.s.emit('nonsense', { a: 1 }); a.s.emit('addCircle', { x: 1, y: 1, rad: 5, col: 'red' }); a.s.emit('finishedCalc', { pixelData: { '255,0,0': 99999999 } }); a.s.emit('submitHS', { username: a.name, games: 999, pts: 999999 });
    await sleep(300);
    const x = await mk(); expect((await x.create()).ok).toBe(true); // server alive
    await until(() => a.ends.length === 1, 5000);
    const brute = bruteCount(a.start!, a.taps); expect(Array.from({ length: a.start!.n }, (_, i) => a.ends[0].counts[i])).toEqual(brute);
    const row = await gs.store.getUser(a.name); expect(row!.games).toBe(0); // a browser can no longer submit streaks
    expect(b.ends.length).toBe(1);
  });

  it('coordinates are clamped to the board and rounded; the browser cannot place circles for others', async () => {
    const { a, b } = await inPlay();
    a.s.emit('tap', { x: -5e9, y: 1e12, n: 1 }); await sleep(120);
    a.s.emit('tap', { x: 12.6, y: 7.4, n: 2, seat: b.seat, owner: b.seat, tick: 1 }); await sleep(120);
    const mine = a.taps.filter((t) => t[1] === a.seat);
    expect(mine[0].slice(2, 4)).toEqual([0, ARENAS.tall.h]);
    expect(mine[1].slice(2, 4)).toEqual([13, 7]);
    expect(a.taps.filter((t) => t[1] === b.seat).length).toBe(0);
  });

  it('limited circles: a spammer gets no more than the stack and the refill allow; somebody who picks their taps never loses one', async () => {
    const { a, b } = await inPlay();
    for (let i = 0; i < 250; i++) a.s.emit('tap', { x: (i * 7) % 1000, y: (i * 13) % 1500, n: i + 1 });
    for (let i = 0; i < 4; i++) { b.tap(50 + i * 70, 100 + i * 40, i + 1); await sleep(143); } // the whole stack, quickly
    await until(() => b.ends.length === 1, 5000);
    const spam = b.taps.filter((t) => t[1] === a.seat).length, human = b.taps.filter((t) => t[1] === b.seat).length, sec = b.start!.roundTicks / 60;
    expect(spam).toBeGreaterThan(0); expect(spam).toBeLessThanOrEqual(4 + 5 * sec + 1); expect(human).toBe(4);
    expect((await (await mk()).create()).ok).toBe(true); // and the server did not fall over
  });

  it('a sustained flood (thousands of messages) gets the connection dropped, other players are unaffected', async () => {
    const { a, b } = await inPlay();
    for (let i = 0; i < 5000; i++) a.s.emit('tap', { x: (i * 7) % 1000, y: (i * 13) % 1500, n: i + 1 });
    await until(() => !a.s.connected, 4000, 'spammer dropped');
    expect(b.s.connected).toBe(true);
    expect((await (await mk()).create()).ok).toBe(true);
  });

  it('taps before GO or after the round are ignored; oversized packets drop the connection, not the server', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    await a.waitPhase('count'); a.tap(200, 200, 1); await sleep(50);
    await a.waitPhase('play'); await until(() => a.ends.length === 1, 5000);
    a.tap(250, 250, 2); await sleep(150);
    expect(a.taps.filter((t) => t[2] === 200 || t[2] === 250).length).toBe(0);
    const big = 'x'.repeat(20000);
    a.s.emit('chat', { msg: big }); await sleep(300);
    expect(a.s.connected).toBe(false);
    expect((await (await mk()).create()).ok).toBe(true);
  });

  it('chat: capped length, control characters removed, rate limited, never needs HTML', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    a.s.emit('chat', { msg: '<img src=x onerror=alert(1)>' + 'y'.repeat(500) });
    await until(() => b.chats.some((m) => m.username === a.name), 2000);
    const m = b.chats.find((x) => x.username === a.name)!; expect(m.msg.length).toBeLessThanOrEqual(200); expect(m.msg.startsWith('<img')).toBe(true); // raw text: the client uses textContent
    for (let i = 0; i < 20; i++) a.s.emit('chat', { msg: 'spam' + i }); await sleep(400);
    expect(b.chats.filter((x) => x.msg.startsWith('spam')).length).toBeLessThanOrEqual(4);
  });

  it('the same account opening a second tab takes over its seat instead of taking a second one', async () => {
    const a = await mk(), b = await mk(); const { code } = await a.create(); await b.joinCode(code);
    const a2 = new Client(gs); clients.push(a2); await a2.login(a.name, a.handshake);
    expect((await a2.joinCode(code)).ok).toBe(true);
    await until(() => a.kicked > 0, 2000); expect(a2.seat).toBe(0); await sleep(100); expect(b.state!.players.length).toBe(2);
  });
});
