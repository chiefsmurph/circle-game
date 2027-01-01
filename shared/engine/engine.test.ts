import { describe, expect, it } from 'vitest';
import { createBot, botStep, Difficulty } from './bot';
import { ARENA_H, ARENA_W, CELL, DT, GROW_SECONDS, MAX_R, ROUND_TICKS, sizeRadius, START_R, TOTAL_CELLS } from './config';
import { createGame, Game, leaders, shownPct, winnerOf, paint, PlayerInput, recount, step } from './game';
import { matchOver, matchWinner, newMatch, recordRound } from './match';
import { mulberry32 } from './rng';

const idle = (n: number): PlayerInput[] => Array.from({ length: n }, () => ({ x: 0, y: 0, hold: false }));
function click(g: Game, p: number, x: number, y: number, seconds: number) {
  const inp = idle(g.n);
  const ticks = Math.round(seconds / DT);
  for (let i = 0; i < ticks; i++) { inp[p] = { x, y, hold: true }; step(g, inp); }
  inp[p] = { x, y, hold: false }; step(g, inp);
}
const disc = (r: number) => { let c = 0; const R = r / CELL; for (let i = -R - 1; i <= R + 1; i++) for (let j = -R - 1; j <= R + 1; j++) if (Math.hypot(i, j) <= R) c++; return c; };

describe('scoring', () => {
  it('counts match a full recount and the circle area', () => {
    const g = createGame({ players: 2, twist: false });
    paint(g, 0, 500.5, 400.5, 100);
    expect(g.counts[0]).toBeGreaterThan(disc(100) * 0.97);
    expect(g.counts[0]).toBeLessThan(disc(100) * 1.03);
    expect(g.counts[0] * CELL * CELL).toBeGreaterThan(Math.PI * 100 * 100 * 0.97);
    expect(g.counts[0] * CELL * CELL).toBeLessThan(Math.PI * 100 * 100 * 1.03);
    expect(Array.from(g.counts)).toEqual(recount(g));
  });
  it('clips at the arena edge', () => {
    const g = createGame({ players: 1, twist: false });
    paint(g, 0, 0, 0, 100);
    expect(g.counts[0]).toBeLessThan(disc(100) / 3);
    expect(g.counts[0]).toBeGreaterThan(disc(100) / 5);
  });
  it('random painting keeps counts exact', () => {
    const g = createGame({ players: 5, twist: false }); const r = mulberry32(3);
    for (let i = 0; i < 300; i++) paint(g, Math.floor(r() * 5), r() * ARENA_W, r() * ARENA_H, 10 + r() * 90);
    expect(Array.from(g.counts)).toEqual(recount(g));
    expect(g.counts.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(TOTAL_CELLS);
  });
});

describe('covering', () => {
  it('newer circle takes the overlap from the older one', () => {
    const g = createGame({ players: 2, twist: false });
    paint(g, 0, 400, 400, 100); const before = g.counts[0];
    paint(g, 1, 400, 400, 100);
    expect(g.counts[0]).toBe(0);
    expect(g.counts[1]).toBe(before);
  });
  it('partial cover splits area and total is conserved', () => {
    const g = createGame({ players: 2, twist: false });
    paint(g, 0, 400, 400, 100); const a = g.counts[0];
    paint(g, 1, 500, 400, 100);
    expect(g.counts[0]).toBeLessThan(a);
    expect(g.counts[0] + g.counts[1]).toBeLessThan(a * 2);
    expect(g.counts[0] + g.counts[1]).toBeGreaterThan(a);
    expect(Array.from(g.counts)).toEqual(recount(g));
  });
  it('a smaller later circle inside a bigger one carves a hole', () => {
    const g = createGame({ players: 2, twist: false });
    paint(g, 0, 400, 400, 100); const a = g.counts[0];
    paint(g, 1, 400, 400, 40);
    expect(g.counts[0] + g.counts[1]).toBe(a);
  });
});

describe('ties and winners', () => {
  it('leaders reports exact ties and ignores empty', () => {
    expect(leaders([5, 5, 2])).toEqual([0, 1]);
    expect(leaders([0, 0])).toEqual([]);
    expect(leaders([1, 9, 3])).toEqual([1]);
  });
  it('an exact tie still has one winner: fewer circles, then the newest circle', () => {
    const o = (...p: number[]) => p.map((owner) => ({ owner }));
    expect(winnerOf([50, 50, 9], o(0, 1, 0, 2))).toBe(1); expect(winnerOf([50, 50], o(1, 0, 0, 1))).toBe(1); expect(winnerOf([50, 50], o(1, 0))).toBe(0);
    expect(winnerOf([9, 50, 2], o(0, 1, 1, 1))).toBe(1); expect(winnerOf([0, 0], [])).toBe(-1); expect(winnerOf([5, 5], [])).toBe(0);
  });
  it('the winner always shows at least 0.1 more, and nobody else changes', () => {
    expect(shownPct([2274, 1840, 2266, 1890], 10_000, 0)).toEqual([22.8, 18.4, 22.7, 18.9]);
    expect(shownPct([500, 500], 1000, 1)).toEqual([50, 50.1]); expect(shownPct([300, 100], 1000, 0)).toEqual([30, 10]); expect(shownPct([0, 0], 1000, -1)).toEqual([0, 0]);
  });
  it('match: wins, then total area, then whoever won a round last; nobody scored = no winner', () => {
    const m = newMatch(3);
    recordRound(m, [10, 9, 4]); recordRound(m, [3, 9, 8]); recordRound(m, [9, 2, 1]); recordRound(m, [0, 9, 1]);
    expect(m.wins).toEqual([2, 2, 0]); expect(matchWinner(m)).toBe(1); expect(matchOver(m)).toBe(false); // totals 22 vs 29
    const e = newMatch(2); recordRound(e, [5, 3]); recordRound(e, [3, 5]); expect(matchWinner(e)).toBe(1);
    const z = newMatch(2); expect(recordRound(z, [0, 0])).toBe(-1); expect(matchWinner(z)).toBe(-1);
  });
  it('match ends at 3 wins or after 5 rounds', () => {
    const m = newMatch(2);
    recordRound(m, [5, 1]); recordRound(m, [5, 1]); expect(matchOver(m)).toBe(false);
    recordRound(m, [5, 1]); expect(matchOver(m)).toBe(true);
    const m2 = newMatch(3);
    for (let i = 0; i < 5; i++) recordRound(m2, [i % 3 === 0 ? 9 : 1, i % 3 === 1 ? 9 : 1, i % 3 === 2 ? 9 : 1]);
    expect(matchOver(m2)).toBe(true);
  });
  it('exact tie in a game: identical circles cannot both own the same cells (later wins)', () => {
    const g = createGame({ players: 2, twist: false });
    paint(g, 0, 300, 300, 80); paint(g, 1, 1300.0, 300, 80);
    expect(g.counts[0]).toBe(g.counts[1]);
    expect(leaders(g.counts)).toEqual([0, 1]);
  });
});


describe('classic mode (default)', () => {
  const tap = (g: Game, p: number, x: number, y: number) => {
    const inp = idle(g.n); inp[p] = { x, y, hold: true }; const ev = step(g, inp); inp[p] = { x, y, hold: false }; step(g, inp); return ev;
  };
  const settle = (g: Game) => { for (let i = 0; i < g.fillTicks + 1; i++) step(g, idle(g.n)); };
  it('is the default; one tap makes a circle that swells to full size by itself, like the original', () => {
    const g = createGame({ players: 2 });
    expect(g.mode).toBe('classic');
    const ev = tap(g, 0, 600, 400);
    expect(ev[0]).toMatchObject({ type: 'place', p: 0, x: 600, y: 400, r: sizeRadius('medium') });
    const early = g.counts[0]; let last = g.placed[0].r;
    expect(early).toBeLessThan(disc(sizeRadius('medium')) * 0.1);
    for (let i = 0; i < g.fillTicks + 1; i++) { step(g, idle(2)); expect(g.placed[0].r).toBeGreaterThanOrEqual(last); last = g.placed[0].r; }
    expect(g.placed[0].r).toBe(sizeRadius('medium'));
    expect(g.counts[0]).toBeGreaterThan(disc(sizeRadius('medium')) * 0.97);
  });
  it('a newer circle stays on top while both are still swelling', () => {
    const g = createGame({ players: 2 });
    tap(g, 0, 600, 400); for (let i = 0; i < 20; i++) step(g, idle(2)); tap(g, 1, 600, 400); settle(g); settle(g);
    expect(g.counts[0]).toBe(0); expect(g.counts[1]).toBeGreaterThan(disc(sizeRadius('medium')) * 0.97);
    expect(Array.from(g.counts)).toEqual(recount(g));
  });
  it('when time runs out a circle keeps the size it had reached (as in the original)', () => {
    const g = createGame({ players: 1, roundTicks: 30 });
    tap(g, 0, 600, 400); while (!g.over) step(g, idle(1));
    expect(g.placed[0].r).toBeLessThan(sizeRadius('medium')); expect(g.counts[0]).toBeGreaterThan(disc(g.placed[0].r) * 0.9);
  });
  it('tap leaves nothing in the grow-mode state', () => {
    const g = createGame({ players: 2 }); tap(g, 0, 600, 400);
    expect(g.growing.every((x) => x === null)).toBe(true);
  });
  it('holding does not grow or repeat; one circle per press', () => {
    const g = createGame({ players: 1 });
    for (let i = 0; i < 120; i++) step(g, [{ x: 500, y: 300, hold: true }]);
    expect(g.placed.length).toBe(1);
    expect(g.placed[0].r).toBe(sizeRadius('medium'));
  });
  it('same exact spot twice in a row does nothing; a different spot then the first works again', () => {
    const g = createGame({ players: 1 });
    tap(g, 0, 300, 300); tap(g, 0, 300, 300); expect(g.placed.length).toBe(1);
    tap(g, 0, 301, 300); expect(g.placed.length).toBe(2);
    tap(g, 0, 300, 300); expect(g.placed.length).toBe(3);
  });
  it('sizes: small / medium / large = 60 / 110 / 180 on a 500 board, scaled', () => {
    expect(sizeRadius('small') * 2).toBeCloseTo(60 * 1.8, 6);
    expect(sizeRadius('medium') * 2).toBeCloseTo(110 * 1.8, 6);
    expect(sizeRadius('large') * 2).toBeCloseTo(180 * 1.8, 6);
    for (const size of ['small', 'medium', 'large'] as const) { const g = createGame({ players: 1, size }); tap(g, 0, 900, 450); settle(g); expect(g.placed[0].r).toBe(sizeRadius(size)); }
  });
  it('ten quick taps at different spots give ten full-size circles; newest covers older', () => {
    const g = createGame({ players: 2 });
    for (let i = 0; i < 10; i++) tap(g, 0, 100 + i * 150, 450);
    settle(g);
    expect(g.placed.filter((c) => c.owner === 0).length).toBe(10);
    expect(g.placed.every((c) => c.r === sizeRadius('medium'))).toBe(true);
    tap(g, 1, 100, 450); settle(g); // right on top of the first one
    expect(g.counts[1]).toBeGreaterThan(0);
    expect(Array.from(g.counts)).toEqual(recount(g));
    expect(g.counts[0] + g.counts[1]).toBeLessThan(11 * disc(sizeRadius('medium')) * 1.03);
  });
  it('no clash popping in classic even with twist requested; round ends exactly at the tick', () => {
    const g = createGame({ players: 2, twist: true });
    expect(g.twist).toBe(false);
    const ev = step(g, [{ x: 800, y: 400, hold: true }, { x: 810, y: 400, hold: true }]);
    expect(ev.filter((e) => e.type === 'pop').length).toBe(0); settle(g); expect(g.counts[0] + g.counts[1]).toBeGreaterThan(0);
    for (let i = 0; i < ROUND_TICKS; i++) step(g, idle(2));
    expect(g.over).toBe(true); expect(g.tick).toBe(ROUND_TICKS);
  });
  it('tie in classic is exact', () => {
    const g = createGame({ players: 2 });
    step(g, [{ x: 300, y: 300, hold: true }, { x: 1300, y: 300, hold: true }]); settle(g);
    expect(leaders(g.counts)).toEqual([0, 1]);
  });
});
describe('grow mode timing', () => {
  it('round is exactly 30 s of ticks and in-flight circles are placed', () => {
    const g = createGame({ players: 1, mode: 'grow', twist: false });
    let ended = 0;
    const inp = [{ x: 500, y: 400, hold: true }];
    // hold a circle across the end of the round
    for (let i = 0; i < ROUND_TICKS - 20; i++) step(g, [{ x: 500, y: 400, hold: false }]);
    for (let i = 0; i < 20; i++) for (const e of step(g, inp)) if (e.type === 'end') ended++;
    expect(g.tick).toBe(ROUND_TICKS);
    expect(ended).toBe(1);
    expect(g.over).toBe(true);
    expect(g.counts[0]).toBeGreaterThan(0);
    step(g, inp); expect(g.tick).toBe(ROUND_TICKS);
  });
  it('speed is its own setting: every size fills in the same time, and fast beats slow', () => {
    const ticks = (size: 'small' | 'medium' | 'large', speed: 'slow' | 'medium' | 'fast') => {
      const g = createGame({ players: 1, size, speed }); step(g, [{ x: 900, y: 450, hold: true }]);
      let n = 1; while (g.placed[0].r < sizeRadius(size) && n < 900) { step(g, [{ x: 0, y: 0, hold: false }]); n++; } return n;
    };
    for (const sp of ['slow', 'medium', 'fast'] as const) expect(new Set([ticks('small', sp), ticks('medium', sp), ticks('large', sp)]).size).toBe(1);
    expect(ticks('large', 'fast')).toBeLessThan(ticks('small', 'medium')); expect(ticks('small', 'medium')).toBeLessThan(ticks('small', 'slow'));
  });
  it('default round is 15 s; 10 and 20 work', () => {
    expect(ROUND_TICKS).toBe(900);
    for (const sec of [10, 15, 20]) { const g = createGame({ players: 1, mode: 'grow', twist: false, roundTicks: sec * 60 }); for (let i = 0; i < sec * 60 - 1; i++) step(g, idle(1)); expect(g.over).toBe(false); step(g, idle(1)); expect(g.over).toBe(true); }
  });
  it('a held circle reaches full size in about 0.99 s then places itself', () => {
    const g = createGame({ players: 1, mode: 'grow', twist: false });
    let placedAt = -1, r = 0;
    for (let i = 1; i < 200; i++) {
      const ev = step(g, [{ x: 800, y: 400, hold: true }]);
      const p = ev.find((e) => e.type === 'place');
      if (p && p.type === 'place') { placedAt = i * DT; r = p.r; break; }
    }
    expect(r).toBe(MAX_R);
    expect(Math.abs(placedAt - GROW_SECONDS)).toBeLessThan(0.03);
  });
  it('release places at the current size; holding after auto-place needs a re-press', () => {
    const g = createGame({ players: 1, mode: 'grow', twist: false });
    click(g, 0, 600, 400, 0.5);
    const c = g.placed[0];
    expect(c.r).toBeGreaterThan(START_R + 20); expect(c.r).toBeLessThan(MAX_R);
    for (let i = 0; i < 150; i++) step(g, [{ x: 900, y: 300, hold: true }]);
    expect(g.placed.length).toBe(2); // one auto-place, no second circle while still held
  });
  it('a one-tick tap still places a minimum circle', () => {
    const g = createGame({ players: 1, mode: 'grow', twist: false });
    click(g, 0, 100, 100, DT);
    expect(g.placed.length).toBe(1);
  });
});

describe('grow mode twist (clash pop)', () => {
  it('two growing circles that touch both pop and score nothing', () => {
    const g = createGame({ players: 2, mode: 'grow', twist: true });
    const evs: string[] = [];
    for (let i = 0; i < 90; i++) for (const e of step(g, [{ x: 800, y: 400, hold: true }, { x: 960, y: 400, hold: true }])) evs.push(e.type);
    expect(evs.filter((t) => t === 'pop').length).toBe(1);
    expect(g.counts[0] + g.counts[1]).toBe(0);
  });
  it('distant circles do not pop; with twist off nothing pops', () => {
    const g = createGame({ players: 2, mode: 'grow', twist: true });
    for (let i = 0; i < 90; i++) step(g, [{ x: 300, y: 400, hold: true }, { x: 1500, y: 400, hold: true }]);
    expect(g.counts[0]).toBeGreaterThan(0); expect(g.counts[1]).toBeGreaterThan(0);
    const h = createGame({ players: 2, mode: 'grow', twist: false });
    for (let i = 0; i < 90; i++) step(h, [{ x: 800, y: 400, hold: true }, { x: 900, y: 400, hold: true }]);
    expect(h.counts[0] + h.counts[1]).toBeGreaterThan(0);
  });
  it('releasing before touching dodges the pop', () => {
    const g = createGame({ players: 2, mode: 'grow', twist: true });
    for (let i = 0; i < 20; i++) step(g, [{ x: 800, y: 400, hold: true }, { x: 1300, y: 400, hold: false }]);
    // p0 is at ~ r 45; p1 starts 500 away and stays far -> no pop
    const ev = step(g, [{ x: 800, y: 400, hold: false }, { x: 1300, y: 400, hold: true }]);
    expect(ev.some((e) => e.type === 'pop')).toBe(false);
  });
});

describe('bots', () => {
  for (const [d, mode] of [['easy', 'classic'], ['medium', 'classic'], ['hard', 'classic'], ['medium', 'grow']] as [Difficulty, 'classic' | 'grow'][]) {
    it(`${d} ${mode} bots only give legal input and place circles inside the arena`, () => {
      const g = createGame({ players: 3, mode, twist: true }); const rng = mulberry32(11);
      const bots = [0, 1, 2].map((i) => createBot(i, d, rng));
      let pops = 0;
      for (let t = 0; t < ROUND_TICKS; t++) {
        const inputs = bots.map((b) => botStep(b, g, DT));
        for (const i of inputs) { expect(i.x).toBeGreaterThanOrEqual(0); expect(i.x).toBeLessThanOrEqual(ARENA_W); expect(i.y).toBeGreaterThanOrEqual(0); expect(i.y).toBeLessThanOrEqual(ARENA_H); expect(Number.isFinite(i.x + i.y)).toBe(true); }
        for (const e of step(g, inputs)) if (e.type === 'pop') pops++;
      }
      expect(g.placed.length).toBeGreaterThan(mode === 'classic' && d === 'easy' ? 15 : 8);
      for (const c of g.placed) { expect(c.r).toBeGreaterThanOrEqual(mode === 'classic' ? 0 : g.startR - 1e-9); expect(c.r).toBeLessThanOrEqual(MAX_R + 1e-9); expect(c.x).toBeGreaterThanOrEqual(0); expect(c.x).toBeLessThanOrEqual(ARENA_W); }
      expect(Array.from(g.counts)).toEqual(recount(g));
      if (mode === 'classic') expect(pops).toBe(0); else expect(pops).toBeLessThan(g.placed.length);
    });
  }
  it('bots are deterministic for a seed and have a reaction delay', () => {
    const run = (seed: number) => { const g = createGame({ players: 2, mode: 'grow', twist: true }); const r = mulberry32(seed); const b = [createBot(0, 'hard', r), createBot(1, 'hard', r)]; for (let t = 0; t < 600; t++) step(g, b.map((x) => botStep(x, g, DT))); return Array.from(g.counts); };
    expect(run(5)).toEqual(run(5));
    const g = createGame({ players: 1, mode: 'grow', twist: false }); const b = createBot(0, 'hard', mulberry32(1));
    let firstHold = -1; for (let t = 0; t < 120 && firstHold < 0; t++) { if (botStep(b, g, DT).hold) firstHold = t * DT; }
    expect(firstHold).toBeGreaterThan(0.12);
  });
});

describe('tall board (phone)', () => {
  it('has nearly the same area as the wide board and the same circle radius', () => {
    const w = createGame({ players: 2 }), t = createGame({ players: 2, orient: 'tall' });
    expect(t.h).toBeGreaterThan(t.w);
    expect(Math.abs(t.w * t.h / (w.w * w.h) - 1)).toBeLessThan(0.01);
    expect(t.cells).toBe(t.gw * t.gh); expect(t.grid.length).toBe(t.cells); expect(t.maxR).toBe(w.maxR);
  });
  it('scores exactly: incremental counts equal a full recount, edge clipping, clamped taps', () => {
    const g = createGame({ players: 3, orient: 'tall' }); const r = mulberry32(5);
    for (let i = 0; i < 300; i++) paint(g, Math.floor(r() * 3), r() * g.w, r() * g.h, 10 + r() * 90);
    expect(Array.from(g.counts)).toEqual(recount(g));
    expect(g.counts.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(g.cells);
    const h = createGame({ players: 1, orient: 'tall' }); paint(h, 0, g.w, g.h, 100); // corner
    expect(h.counts[0]).toBeLessThan(disc(100) * 0.3);
    const s = createGame({ players: 1, orient: 'tall' }); step(s, [{ x: 99999, y: 99999, hold: true }]);
    expect(s.placed[0].x).toBe(s.w); expect(s.placed[0].y).toBe(s.h);
  });
  it('a full circle takes the same share anywhere; bots stay on the tall board', () => {
    const g = createGame({ players: 1, orient: 'tall' }); paint(g, 0, 500, 800, g.maxR);
    expect(g.counts[0] * 25).toBeGreaterThan(Math.PI * g.maxR ** 2 * 0.97);
    const h = createGame({ players: 2, orient: 'tall' }); const b = createBot(0, 'hard', mulberry32(2), h.w, h.h);
    for (let i = 0; i < 1500; i++) { const o = botStep(b, h, DT); expect(o.x).toBeLessThanOrEqual(h.w); expect(o.y).toBeLessThanOrEqual(h.h); step(h, [o, { x: 0, y: 0, hold: false }]); }
    expect(h.placed.some((c) => c.y > 1000)).toBe(true); // uses the full height
    expect(Array.from(h.counts)).toEqual(recount(h));
  });
});
