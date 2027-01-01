import { describe, expect, it } from 'vitest';
import { Sim } from '../client/src/app/sim';
import { ARENAS } from '../shared/engine/config';
import { createGame, step } from '../shared/engine/game';
import { mulberry32 } from '../shared/engine/rng';
import type { RoundStart, TapEvent } from '../shared/protocol';

const rs = (n: number, ticks: number): RoundStart => ({ id: 'x', best: 5, round: 1, goAt: 0, serverNow: 0, roundTicks: ticks, size: 'medium', speed: 'medium', n, active: Array.from({ length: n }, (_, i) => i), names: [], wins: [] });

function makeLog(n: number, ticks: number, seed: number): TapEvent[] {
  const r = mulberry32(seed), log: TapEvent[] = [], last = Array(n).fill(-9);
  for (let t = 1; t <= ticks; t++) for (let p = 0; p < n; p++) if (t - last[p] >= 2 && r() < 0.06) { last[p] = t; log.push([t, p, Math.round(r() * ARENAS.tall.w), Math.round(r() * ARENAS.tall.h), 0]); }
  return log;
}
function reference(n: number, ticks: number, log: TapEvent[]) {
  const g = createGame({ players: n, mode: 'classic', size: 'medium', roundTicks: ticks, orient: 'tall' });
  const by = new Map<number, TapEvent[]>(); for (const e of log) (by.get(e[0]) ?? by.set(e[0], []).get(e[0])!).push(e);
  for (let t = 1; t <= ticks; t++) { const ins = Array.from({ length: n }, () => ({ x: 0, y: 0, hold: false })); for (const e of by.get(t) ?? []) ins[e[1]] = { x: e[2], y: e[3], hold: true }; step(g, ins); }
  return Array.from(g.counts);
}

describe('client replay (Sim)', () => {
  it('in-order delivery reproduces the server board exactly', () => {
    const log = makeLog(4, 600, 1), ref = reference(4, 600, log), s = new Sim(rs(4, 600));
    s.add(log); s.advance(600); expect(Array.from(s.game.counts)).toEqual(ref);
  });
  it('late, out-of-order and repeated packets are rewound and still give the same board', () => {
    for (const seed of [2, 3, 4, 5]) {
      const log = makeLog(6, 900, seed), ref = reference(6, 900, log), s = new Sim(rs(6, 900)), r = mulberry32(seed * 7);
      let sent = 0, shown = 0;
      while (shown < 900) {
        shown = Math.min(900, shown + 1 + Math.floor(r() * 40));
        // packets arrive up to ~20 ticks late, in shuffled batches, some twice
        const upTo = Math.min(log.length, log.findIndex((e) => e[0] > shown - 20) < 0 ? log.length : log.findIndex((e) => e[0] > shown - 20));
        const batch = log.slice(sent, Math.max(sent, upTo)).sort(() => r() - 0.5); sent = Math.max(sent, upTo);
        s.add(batch); if (batch.length && r() < 0.3) s.add(batch);
        s.advance(shown);
      }
      s.add(log); s.advance(900);
      expect(Array.from(s.game.counts)).toEqual(ref);
      expect(s.rebuilds).toBeGreaterThan(0);
    }
  });
});
