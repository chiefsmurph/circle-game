import { expect, it } from 'vitest';
import { botStep, createBot, HABITS, MAX_SKILL, nextSkill, profileFor, PROFILES, START_SKILL } from '../shared/engine/bot';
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
  expect(nextSkill(0.5, 900, 100)).toBeGreaterThan(0.5); expect(nextSkill(0.5, 100, 900)).toBeLessThan(0.5); expect(nextSkill(0.5, 0, 0)).toBe(0.5); expect(nextSkill(0, 0, 9)).toBe(0);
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
it('four on the board: each habit wins its share, and the person still gets close games', () => {
  const out: string[] = [], byHabit = [0, 0, 0];
  for (const human of [0.3, 0.7, 1.1]) {
    let s = START_SKILL; const wins = [0, 0, 0, 0]; let n = 0;
    for (let i = 0; i < 60; i++) {
      const r = mulberry32(5000 + i * 11 + human * 100), g = createGame({ players: 4, orient: 'tall', roundTicks: 900 });
      const bs = [createBot(0, human, r, g.w, g.h), ...HABITS.map((h, k) => createBot(k + 1, s, r, g.w, g.h, h))];
      while (!g.over) step(g, bs.map((b) => botStep(b, g, DT)));
      const c = [...g.counts].slice(0, 4), best = Math.max(...c); if (i >= 10) { n++; wins[c.indexOf(best)]!++; }
      s = nextSkill(s, c[0]!, Math.max(...c.slice(1)));
    }
    out.push(`person ${human}: computers at ${s.toFixed(2)}; wins: person ${Math.round(wins[0]! / n * 100)}%, ${HABITS.map((h, k) => `${h} ${Math.round(wins[k + 1]! / n * 100)}%`).join(', ')}`);
    wins.slice(1).forEach((w, k) => { byHabit[k]! += w; });
    expect(wins[0]! / n).toBeGreaterThan(0.3); expect(wins[0]! / n).toBeLessThan(0.8);
  }
  for (const w of byHabit) expect(w).toBeGreaterThan(5); // nobody is a pushover
  console.log(out.join('\n'));
}, 120000);
