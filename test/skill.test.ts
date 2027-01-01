import { expect, it } from 'vitest';
import { gameSpread, tapRate, botStep, createBot, HABITS, MAX_SKILL, MIN_SKILL, nextSkill, profileFor, PROFILES, START_SKILL } from '../shared/engine/bot';
import { createGame, step } from '../shared/engine/game';
import { DT } from '../shared/engine/config';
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
    expect(wins / n).toBeGreaterThan(0.35); expect(wins / n).toBeLessThan(0.8); expect(Math.abs(s - human)).toBeLessThan(0.5);
  }
  console.log(out.join('\n'));
}, 60000);
it('the computers follow the person\'s tapping speed inside the round, slow or fast', () => {
  const run = (speed: (sec: number) => number, usual: number) => { // taps per second of person and computers, for each 3 s of a round
    const r = mulberry32(77), g = createGame({ players: 4, orient: 'tall', roundTicks: 900 }), bs = [createBot(0, 0.5, r, g.w, g.h), ...HABITS.map((h, k) => createBot(k + 1, 0.5, r, g.w, g.h, h))]; bs[0]!.near = 1;
    const ticks: number[] = [], me = [0, 0, 0, 0, 0], them = [0, 0, 0, 0, 0];
    while (!g.over) { const k = Math.floor(g.tick / 180), q = tapRate(ticks, g.tick, usual); bs.forEach((b, i) => { b.rate = i ? q : speed(g.tick / 60); });
      const ins = bs.map((b) => botStep(b, g, DT)); ins.forEach((x, i) => { if (x.hold) { if (i) them[k]! += 1 / 9; else { me[k]! += 1 / 3; ticks.push(g.tick + 1); } } }); step(g, ins); }
    return { me, them };
  };
  for (const v of [1, 3, 6]) { const o = run(() => v, 1.5); for (let k = 1; k < 5; k++) { expect(o.them[k]! / v).toBeGreaterThan(0.6); expect(o.them[k]! / v).toBeLessThan(1.5); } }
  const o = run((sec) => (sec < 6 ? 1 : 7), 1); expect(o.them[1]!).toBeLessThan(2); expect(o.them[2]!).toBeGreaterThan(3.5); expect(o.them[3]!).toBeGreaterThan(5); // speeds up mid-round: they are with the person within a couple of seconds
});
it('four on the board: each habit wins its share, and the person still gets close games', () => {
  const out: string[] = [], byHabit = [0, 0, 0];
  for (const [human, speed] of [[-0.4, 1], [0.1, 1.5], [0.5, 3], [1, 5], [-0.4, 8], [0.5, 8]] as [number, number][]) {
    let s = START_SKILL; const wins = [0, 0, 0, 0]; let n = 0;
    for (let i = 0; i < 110; i++) {
      const r = mulberry32(5000 + i * 11 + human * 100), g = createGame({ players: 4, orient: 'tall', roundTicks: 900 });
      const bs = [createBot(0, human, r, g.w, g.h), ...HABITS.map((h, k) => createBot(k + 1, s, r, g.w, g.h, h))];
      const ticks: number[] = []; bs[0]!.near = 1;
      while (!g.over) { const q = tapRate(ticks, g.tick, speed); bs.forEach((b, k) => { b.rate = k ? q : speed; }); const ins = bs.map((b) => botStep(b, g, DT)); if (ins[0]!.hold) ticks.push(g.tick + 1); step(g, ins); }
      const c = [...g.counts].slice(0, 4), best = Math.max(...c); if (i >= 10) { n++; wins[c.indexOf(best)]!++; }
      s = nextSkill(s, c[0]!, Math.max(...c.slice(1)));
    }
    out.push(`person ${human} at ${speed} taps/s: computers at ${s.toFixed(2)}; wins: person ${Math.round(wins[0]! / n * 100)}%, ${HABITS.map((h, k) => `${h} ${Math.round(wins[k + 1]! / n * 100)}%`).join(', ')}`);
    wins.slice(1).forEach((w, k) => { byHabit[k]! += w; });
    expect(wins[0]! / n).toBeGreaterThan(0.3); expect(wins[0]! / n).toBeLessThan(0.8);
  }
  for (const w of byHabit) expect(w).toBeGreaterThan(8); // nobody is a pushover
  console.log(out.join('\n'));
}, 120000);
it('each game draws its own amount of randomness, and the computers stay inside it', () => {
  const r = mulberry32(5), seen: number[] = [];
  for (let i = 0; i < 300; i++) { const sp = gameSpread(r); seen.push(sp); for (let k = 0; k < 3; k++) expect(Math.abs(createBot(k, 0.5, r, 900, 1300, 'even', sp).near - 1)).toBeLessThanOrEqual(sp + 1e-9); }
  expect(Math.min(...seen)).toBeLessThan(0.08); expect(Math.max(...seen)).toBeGreaterThan(0.32);
});
it('each computer drifts on its own as the game goes on, never outside the game\'s limit', () => {
  const r = mulberry32(9), g = createGame({ players: 4, orient: 'tall', roundTicks: 900 }), bs = HABITS.map((h, k) => createBot(k, 0.5, r, g.w, g.h, h, 0.3)), lo = [9, 9, 9], hi = [0, 0, 0]; let apart = 0;
  while (!g.over) { step(g, [...bs.map((b) => { b.rate = 3; return botStep(b, g, DT); }), { x: 0, y: 0, hold: false }]); bs.forEach((b, k) => { lo[k] = Math.min(lo[k]!, b.near); hi[k] = Math.max(hi[k]!, b.near); }); apart = Math.max(apart, Math.abs(bs[0]!.near - bs[1]!.near)); }
  for (let k = 0; k < 3; k++) { expect(lo[k]!).toBeGreaterThanOrEqual(0.7 - 1e-9); expect(hi[k]!).toBeLessThanOrEqual(1.3 + 1e-9); expect(hi[k]! - lo[k]!).toBeGreaterThan(0.1); }
  expect(apart).toBeGreaterThan(0.1);
});
