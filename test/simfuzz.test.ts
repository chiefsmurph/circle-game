import { describe, expect, it } from 'vitest';
import { Sim } from '../client/src/app/sim';
import { ARENAS } from '../shared/engine/config';
import { createGame, step } from '../shared/engine/game';
import { mulberry32 } from '../shared/engine/rng';
import type { RoundStart, TapEvent } from '../shared/protocol';

const rs = (n: number, ticks: number): RoundStart => ({ id: 'x', best: 5, round: 1, goAt: 0, serverNow: 0, roundTicks: ticks, size: 'medium', speed: 'medium', n, active: Array.from({ length: n }, (_, i) => i), names: [], wins: [] });
describe('fuzz: network-like arrival', () => {
  it('matches the server for many seeds', () => {
    let bad = 0; const fails: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const r = mulberry32(seed), N = 2, TICKS = 480, log: TapEvent[] = [], last = [-9, -9];
      for (let t = 1; t <= TICKS; t++) for (let p = 0; p < N; p++) if (t - last[p] >= 2 && r() < 0.1) { last[p] = t; log.push([t, p, Math.round(r() * ARENAS.tall.w), Math.round(r() * ARENAS.tall.h), 0]); }
      const g = createGame({ players: N, mode: 'classic', size: 'medium', roundTicks: TICKS, orient: 'tall' });
      const by = new Map<number, TapEvent[]>(); for (const e of log) (by.get(e[0]) ?? by.set(e[0], []).get(e[0])!).push(e);
      for (let t = 1; t <= TICKS; t++) { const ins = Array.from({ length: N }, () => ({ x: 0, y: 0, hold: false })); for (const e of by.get(t) ?? []) ins[e[1]] = { x: e[2], y: e[3], hold: true }; step(g, ins); }
      const s = new Sim(rs(N, TICKS)); let sent = 0, now = 0;
      const queue: { at: number; evs: TapEvent[] }[] = []; let lastAt = 0;
      for (let tick = 1; tick <= TICKS + 40; tick++) {
        const fresh = log.filter((e) => e[0] === tick); // server flushes each tick
        if (fresh.length) { lastAt = Math.max(lastAt, tick + 4 + Math.floor(r() * 14)); queue.push({ at: lastAt, evs: fresh }); }
        while (queue.length && queue[0].at <= tick) s.add(queue.shift()!.evs);
        s.advance(Math.max(0, tick - 6));
        now = tick;
      }
      for (const q of queue) s.add(q.evs); void sent; void now;
      s.advance(TICKS);
      if (JSON.stringify(Array.from(s.game.counts)) !== JSON.stringify(Array.from(g.counts))) { bad++; fails.push(seed); }
    }
    expect(fails).toEqual([]);
  });
});
