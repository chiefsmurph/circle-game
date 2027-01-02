import { expect, it } from 'vitest';
import { START_USE, gameSpread, nextUse, Bot, Habit, botStep, createBot, HABITS, MAX_SKILL, MIN_SKILL, nextSkill, profileFor, PROFILES, START_SKILL } from '../shared/engine/bot';
import { MAX_REFILL, randomPace, type Pace, refillRate, STACK } from '../shared/engine/stack';
import { createGame, step } from '../shared/engine/game';
import { DT, sizeRadius } from '../shared/engine/config';
import { mulberry32 } from '../shared/engine/rng';
/** one round: a stand-in person who plays at a fixed level against the computer at `bot`; returns both counts */
function round(human: number, bot: number, seed: number) {
  const r = mulberry32(seed), g = createGame({ players: 2, orient: 'tall', roundTicks: 900 }), bs = [createBot(0, human, r, g.w, g.h), createBot(1, bot, r, g.w, g.h)];
  while (!g.over) step(g, bs.map((b) => botStep(b, g, DT))); return [g.counts[0], g.counts[1]];
}
it('levels are smooth and match the old easy / medium / hard', () => {
  expect(profileFor(0)).toEqual(PROFILES.easy); expect(profileFor(0.5)).toEqual(PROFILES.medium); expect(profileFor(1)).toEqual(PROFILES.hard);
  expect(profileFor(0.75).tap[0]).toBeLessThan(PROFILES.medium.tap[0]); expect(profileFor(9)).toEqual(profileFor(MAX_SKILL));
  expect(nextSkill(0.5, 900, 100)).toBeGreaterThan(0.5); expect(nextSkill(0.5, 100, 900)).toBeLessThan(0.5); expect(nextSkill(0.5, 0, 0)).toBe(0.5); expect(nextSkill(MIN_SKILL, 0, 9)).toBe(MIN_SKILL);
});
it('the computer settles near the person: weak, average and strong players all get close games', () => {
  const out: string[] = [];
  for (const human of [0.1, 0.5, 1, 1.4]) {
    let s = START_SKILL, wins = 0, gap = 0, n = 0;
    for (let i = 0; i < 46; i++) { const [h, b] = round(human, s, 1000 + i * 7 + human * 100); if (i >= 6) { n++; wins += h > b ? 1 : 0; gap += Math.abs(h - b) / (h + b); } s = nextSkill(s, h, b); }
    out.push(`person ${human}: computer ends at ${s.toFixed(2)}, person wins ${Math.round(wins / n * 100)}%, average gap ${Math.round(gap / n * 100)}%`);
    expect(wins / n).toBeGreaterThan(0.35); expect(wins / n).toBeLessThan(0.8); expect(Math.abs(s - human)).toBeLessThan(0.6);
  }
  console.log(out.join('\n'));
}, 60000);
/** a full round with limited circles. Seat 0 = the person, who taps at most `tps` a second */
const people = (b: Bot, see: number) => { b.spread = 0; b.near = 1; b.use = see; };
function play(seed: number, me: { level: number; habit: Habit; tps?: number }, others: { level: number; habit: Habit; spread?: number }[]) {
  const r = mulberry32(seed), g = createGame({ players: 1 + others.length, orient: 'tall', roundTicks: 900 }), fired = [0, ...others.map(() => 0)];
  const bs = [createBot(0, me.level, r, g.w, g.h, me.habit), ...others.map((o, k) => createBot(k + 1, o.level, r, g.w, g.h, o.habit, o.spread ?? 0.15))]; people(bs[0]!, 1); let use = START_USE;
  while (!g.over) { use = nextUse(use, bs[0]!.stack >= STACK); bs.forEach((b, k) => { if (k) b.use = use; }); const ins = bs.map((b) => botStep(b, g, DT)); if (ins[0]!.hold && me.tps) bs[0]!.gap = 1 / me.tps; ins.forEach((x, k) => { if (x.hold) fired[k]!++; }); step(g, ins); }
  const c = [...g.counts].slice(0, bs.length); return { c, win: c.indexOf(Math.max(...c)), fired, pct: c.map((x) => x / g.cells) };
}
it('limited circles: land pays, and nobody gets more than the rules allow', () => {
  expect(refillRate(0)).toBeCloseTo(1.65); expect(refillRate(0.2)).toBeCloseTo(4.05); expect(refillRate(0.9)).toBe(MAX_REFILL);
  for (let i = 0; i < 20; i++) { const o = play(i, { level: 1, habit: 'closer' }, HABITS.map((habit) => ({ level: 1, habit }))); for (const f of o.fired) { expect(f).toBeLessThanOrEqual(STACK + MAX_REFILL * 15); expect(f).toBeGreaterThan(14); } }
});
it('there is more than one way to win: equally good players, different plans', () => {
  const plans: Habit[] = ['settler', 'hunter', 'closer', 'even'], wins: Record<string, number> = {}; const N = 160;
  for (let i = 0; i < N; i++) { const seat = plans.map((_, k) => plans[(k + i) % 4]!); const o = play(300 + i, { level: 1, habit: seat[0]! }, seat.slice(1).map((habit) => ({ level: 1, habit, spread: 0 }))); wins[seat[o.win]!] = (wins[seat[o.win]!] ?? 0) + 1; }
  console.log('equal players, share of wins by plan:', plans.map((p) => `${p} ${Math.round((wins[p] ?? 0) / N * 100)}%`).join(', '));
  for (const p of plans) { expect((wins[p] ?? 0) / N).toBeGreaterThan(0.1); expect((wins[p] ?? 0) / N).toBeLessThan(0.5); }
});
it('skill shows: aiming and timing beat tapping anywhere', () => {
  const rate = (level: number, habit: Habit, tps?: number) => { let w = 0, p = 0; for (let i = 0; i < 100; i++) { const o = play(900 + i, { level, habit, tps }, HABITS.map((h) => ({ level: 0.25, habit: h }))); w += o.win === 0 ? 1 : 0; p += o.pct[0]!; } return { win: w / 100, pct: p / 100 }; };
  const good = rate(1.2, 'hunter'), random = rate(-0.5, 'settler');
  console.log(`against medium computers: a good player wins ${Math.round(good.win * 100)}% (${Math.round(good.pct * 100)}% of the board), somebody tapping anywhere ${Math.round(random.win * 100)}% (${Math.round(random.pct * 100)}%)`);
  expect(good.win).toBeGreaterThan(random.win * 2.5);
});
it('four on the board: the computers settle near the person, who wins about half', () => {
  const out: string[] = [], byHabit = [0, 0, 0];
  for (const [level, tps] of [[-0.5, 1], [0.1, 1.5], [0.5, 3], [1, 8]] as [number, number][]) {
    let s = START_SKILL, n = 0; const w = [0, 0, 0, 0];
    for (let i = 0; i < 110; i++) { const o = play(5000 + i * 11 + level * 100, { level, habit: 'even', tps }, HABITS.map((habit) => ({ level: s, habit }))); if (i >= 10) { n++; w[o.win]!++; } s = nextSkill(s, o.c[0]!, Math.max(...o.c.slice(1))); }
    out.push(`person ${level}, up to ${tps} taps/s: computers at ${s.toFixed(2)}; wins: person ${Math.round(w[0]! / n * 100)}%, ${HABITS.map((h, k) => `${h} ${Math.round(w[k + 1]! / n * 100)}%`).join(', ')}`); w.slice(1).forEach((x, k) => { byHabit[k]! += x; });
    expect.soft(w[0]! / n).toBeGreaterThan(0.3); expect.soft(w[0]! / n).toBeLessThan(0.8);
  }
  console.log(out.join('\n')); for (const x of byHabit) expect(x).toBeGreaterThan(8);
}, 120000);
it('the computers follow how much the person taps, inside the round', () => {
  let u = 0.3; for (let t = 0; t < 180; t++) u = nextUse(u, false); expect(u).toBeGreaterThan(0.85); // starts using it all: within 3 s
  for (let t = 0; t < 180; t++) u = nextUse(u, true); expect(u).toBeLessThan(0.15);
});
it('each game draws its own amount of randomness, and the computers drift inside it', () => {
  const r = mulberry32(5), seen: number[] = []; for (let i = 0; i < 300; i++) seen.push(gameSpread(r)); expect(Math.min(...seen)).toBeLessThan(0.08); expect(Math.max(...seen)).toBeGreaterThan(0.32);
  const g = createGame({ players: 4, orient: 'tall', roundTicks: 900 }), b = createBot(0, 0.5, r, g.w, g.h, 'even', 0.3); let lo = 9, hi = 0;
  while (!g.over) { b.use = 0.8; step(g, [botStep(b, g, DT), ...[1, 2, 3].map(() => ({ x: 0, y: 0, hold: false }))]); lo = Math.min(lo, b.near); hi = Math.max(hi, b.near); }
  expect(lo).toBeGreaterThanOrEqual(0.7 - 1e-9); expect(hi).toBeLessThanOrEqual(1.3 + 1e-9); expect(hi - lo).toBeGreaterThan(0.1);
});
it('small circles: less waiting, still fair, still about skill', () => {
  const S = sizeRadius('small'); expect(refillRate(0.1, S)).toBeCloseTo(3.7); expect(refillRate(1, S)).toBe(MAX_REFILL);
  expect(refillRate(0.2, sizeRadius('medium'))).toBe(refillRate(0.2)); expect(refillRate(0.2, sizeRadius('large'))).toBeCloseTo(3.5);
  const game = (seed: number, lv: number[], hb: Habit[]) => { const r = mulberry32(seed), g = createGame({ players: 4, orient: 'tall', roundTicks: 900, size: 'small' }), bs = lv.map((l, k) => createBot(k, l, r, g.w, g.h, hb[k]!, 0)); bs.forEach((b) => people(b, 1)); while (!g.over) step(g, bs.map((b) => botStep(b, g, DT))); const c = [...g.counts].slice(0, 4); return c.indexOf(Math.max(...c)); };
  const plans: Habit[] = ['settler', 'hunter', 'closer', 'even'], wins: Record<string, number> = {}; let good = 0, random = 0;
  for (let i = 0; i < 80; i++) { const hb = plans.map((_, k) => plans[(k + i) % 4]!), w = hb[game(300 + i, [1, 1, 1, 1], hb)]!; wins[w] = (wins[w] ?? 0) + 1; if (game(900 + i, [1.2, 0.25, 0.25, 0.25], ['hunter', 'settler', 'hunter', 'closer']) === 0) good++; if (game(900 + i, [-0.5, 0.25, 0.25, 0.25], ['settler', 'settler', 'hunter', 'closer']) === 0) random++; }
  for (const p of plans) { expect((wins[p] ?? 0) / 80).toBeGreaterThan(0.06); expect((wins[p] ?? 0) / 80).toBeLessThan(0.55); } expect(good).toBeGreaterThan(random * 2.5);
}, 60000);
it('pace: normal twice as often as rapid, rapid twice as often as slow; rapid refills faster, slow slower', () => {
  const r = mulberry32(3), n: Record<Pace, number> = { normal: 0, rapid: 0, slow: 0 }; for (let i = 0; i < 20000; i++) n[randomPace(r)]++;
  expect(n.normal / n.rapid).toBeGreaterThan(1.85); expect(n.normal / n.rapid).toBeLessThan(2.15); expect(n.rapid / n.slow).toBeGreaterThan(1.85); expect(n.rapid / n.slow).toBeLessThan(2.15);
  for (const size of ['small', 'medium', 'large'] as const) for (const share of [0, 0.2, 0.5]) { const R = sizeRadius(size); expect(refillRate(share, R, 'rapid')).toBeGreaterThan(refillRate(share, R) * (share ? 1.05 : 1.5)); expect(refillRate(share, R, 'slow')).toBeLessThan(refillRate(share, R) * 0.6); expect(refillRate(share, R, 'rapid')).toBeLessThanOrEqual(6); }
});
