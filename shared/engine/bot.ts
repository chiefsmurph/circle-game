import { ARENA_H, ARENA_W, CELL, DT, EMPTY } from './config';
import { Game, PlayerInput } from './game';
import { refillRate, STACK } from './stack';
import { Rng } from './rng';

export type Difficulty = 'easy' | 'medium' | 'hard';

interface Profile {
  react: [number, number]; tap: [number, number]; speed: number; sigma: number; candidates: number;
  mistake: number; minFrac: number; fullChance: number; avoid: number; dodge: number; holdJitter: number;
}
export const PROFILES: Record<Difficulty, Profile> = {
  easy:   { react: [0.55, 1.2],  tap: [1.0, 2.1],  speed: 650,  sigma: 40, candidates: 3,  mistake: 0.3,  minFrac: 0.35, fullChance: 0.35, avoid: 0,    dodge: 0,    holdJitter: 0.18 },
  medium: { react: [0.28, 0.65], tap: [0.6, 1.2],  speed: 1100, sigma: 16, candidates: 9,  mistake: 0.1,  minFrac: 0.6,  fullChance: 0.7,  avoid: 0.35, dodge: 0.5,  holdJitter: 0.08 },
  hard:   { react: [0.12, 0.34], tap: [0.38, 0.72], speed: 1900, sigma: 6,  candidates: 26, mistake: 0.03, minFrac: 0.8,  fullChance: 0.9,  avoid: 0.7,  dodge: 1,    holdJitter: 0.04 },
};

/** Smooth difficulty (John 12/31: the computer matches the person). 0 = easy, 0.5 = medium, 1 = hard, 1.5 = expert (only for people who beat hard). */
const EXPERT: Profile = { react: [0.1, 0.25], tap: [0.18, 0.38], speed: 2200, sigma: 4, candidates: 30, mistake: 0.02, minFrac: 0.85, fullChance: 0.95, avoid: 0.8, dodge: 1, holdJitter: 0.03 };
/** below easy: taps anywhere, for somebody brand new */
const BEGINNER: Profile = { ...PROFILES.easy, tap: [1.6, 2.8], sigma: 60, candidates: 1, mistake: 1 };
/** -0.5 taps anywhere; down to -1 it is also slower */
const RANDOM = -0.5;
export const MIN_SKILL = -1, MAX_SKILL = 1.5, START_SKILL = 0.1;
export function profileFor(skill: number): Profile {
  const L = [BEGINNER, PROFILES.easy, PROFILES.medium, PROFILES.hard, EXPERT], x = (Math.min(MAX_SKILL, Math.max(RANDOM, skill)) - RANDOM) * 2, i = Math.min(3, Math.floor(x)), f = x - i, a = L[i], b = L[i + 1];
  const m = (p: number, q: number) => p + (q - p) * f, m2 = (p: [number, number], q: [number, number]): [number, number] => [m(p[0], q[0]), m(p[1], q[1])];
  return { react: m2(a.react, b.react), tap: m2(a.tap, b.tap), speed: m(a.speed, b.speed), sigma: m(a.sigma, b.sigma), candidates: Math.round(m(a.candidates, b.candidates)), mistake: m(a.mistake, b.mistake), minFrac: m(a.minFrac, b.minFrac), fullChance: m(a.fullChance, b.fullChance), avoid: m(a.avoid, b.avoid), dodge: m(a.dodge, b.dodge), holdJitter: m(a.holdJitter, b.holdJitter) };
}
/** new skill after a round: aims for close games that the person wins a little more often than not */
export function nextSkill(skill: number, human: number, bot: number): number {
  if (human + bot <= 0) return skill;
  const margin = (human - bot) / (human + bot); return Math.min(MAX_SKILL, Math.max(MIN_SKILL, skill + Math.min(0.25, Math.max(-0.25, (margin - 0.02) * 0.9))));
}

/** Habits, so there is a board to read (John + his dad, 12/31): hunter goes after whoever is winning, settler takes open space, closer saves it for the end. */
export type Habit = 'even' | 'hunter' | 'settler' | 'closer';
export const HABITS: Habit[] = ['hunter', 'settler', 'closer'];
const TASTE: Record<Habit, { lead: number; rival: number; empty: number }> = { even: { lead: 1.1, rival: 1, empty: 1 }, hunter: { lead: 2, rival: 0.9, empty: 0.7 }, settler: { lead: 0.9, rival: 0.8, empty: 1.35 }, closer: { lead: 1.4, rival: 1.1, empty: 0.9 } };
/** What each habit does with its stack (share of it kept for the end, and how full it lets the stack get before spending). Balanced in test/skill.test.ts */
export const SPEND: Record<Habit, { keep: number; burstAt: number }> = { even: { keep: 1, burstAt: 1 }, settler: { keep: 0, burstAt: 1 }, hunter: { keep: 1.5, burstAt: 3 }, closer: { keep: 2.9, burstAt: 3.8 } };

/** How much of their stack the people use (1 = never let it sit full). The computers keep to the same pace, so a brand-new person who taps
 *  once a second is not buried (John 12/31). `usual` = last round; it follows what happens now within a second or two. */
export const START_USE = 0.8, MIN_USE = 0.25;
export const nextUse = (use: number, full: boolean, dt = DT) => use + ((full ? 0 : 1) - use) * dt / 1.5;
/** how far above or below the people the computers may go; drawn once per game, so some games are tight and some are wild (John 12/31) */
export const MIN_SPREAD = 0.05, MAX_SPREAD = 0.35;
export const gameSpread = (rng: Rng) => MIN_SPREAD + (MAX_SPREAD - MIN_SPREAD) * rng();

export interface Bot {
  id: number; diff: Difficulty; profile: Profile; habit: Habit; rng: Rng;
  w: number; h: number; // board size this bot plays on
  x: number; y: number;
  state: 'wait' | 'move' | 'hold';
  /** limited circles: `use` = how much of their stack the people use (set by the server every tick; undefined = offline, no stack); `near` = this computer's bit above or below it, drifting toward `goal` inside mid +- spread; `stack` = circles it has; `gap` = time to its next one in a burst */
  use?: number; stack: number; gap: number; spending: boolean; smart: number; near: number; spread: number; mid: number; goal: number;
  timer: number; tx: number; ty: number; holdFor: number; held: number; dodging: boolean;
}

export function createBot(id: number, level: Difficulty | number, rng: Rng, w = ARENA_W, h = ARENA_H, habit: Habit = 'even', spread = 0.15): Bot {
  const diff: Difficulty = typeof level === 'number' ? (level < 0.25 ? 'easy' : level < 0.75 ? 'medium' : 'hard') : level;
  const low = typeof level === 'number' && level < 0 ? Math.max(level, MIN_SKILL) * 0.6 : 0; // a touch slower than a brand-new person
  return { id, diff, habit, profile: typeof level === 'number' ? profileFor(level) : PROFILES[level], rng, w, h, x: w * (0.2 + 0.6 * rng()), y: h * (0.2 + 0.6 * rng()), state: 'wait', timer: 0.4 + rng() * 0.6, tx: 0, ty: 0, holdFor: 0, held: 0, dodging: false, near: 1 + low + (2 * rng() - 1) * spread, spread, mid: 1 + low, goal: 1 + low + (2 * rng() - 1) * spread, stack: STACK, gap: 0.3 + 0.7 * rng(), spending: true, smart: typeof level === 'number' ? Math.min(1, Math.max(0, level + 0.5)) : 1 };
}

const holdTimeFor = (g: Game, r: number) => Math.max(0, (r - g.startR) / g.growRate);

/** Expected value of a circle: cells it would take (rivals count more, the leader's most). */
function gain(g: Game, me: number, x: number, y: number, r: number, leader: number, wLead = 1.3, wRival = 1.12, wEmpty = 1): number {
  const x0 = Math.max(0, Math.floor((x - r) / CELL)), x1 = Math.min(g.gw - 1, Math.floor((x + r) / CELL));
  const y0 = Math.max(0, Math.floor((y - r) / CELL)), y1 = Math.min(g.gh - 1, Math.floor((y + r) / CELL));
  const r2 = r * r; let s = 0;
  for (let cy = y0; cy <= y1; cy += 2) {
    const dy = (cy + 0.5) * CELL - y;
    for (let cx = x0; cx <= x1; cx += 2) {
      const dx = (cx + 0.5) * CELL - x;
      if (dx * dx + dy * dy > r2) continue;
      const o = g.grid[cy * g.gw + cx];
      if (o === me) continue;
      s += o === EMPTY ? wEmpty : o === leader ? wLead : wRival;
    }
  }
  return s;
}

function gauss(rng: Rng) { return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng()); }

/** pick the spot for a classic tap */
function pickSpot(b: Bot, g: Game): void {
  const P = b.profile, rng = b.rng;
  let leader = -1, best = -1;
  for (let i = 0; i < g.n; i++) if (i !== b.id && g.counts[i] > best) { best = g.counts[i]; leader = i; }
  const n = rng() < P.mistake ? 1 : P.candidates;
  let bx = b.w / 2, by = b.h / 2, bs = -1;
  for (let k = 0; k < n; k++) {
    const x = rng() * b.w, y = rng() * b.h;
    let s = gain(g, b.id, x, y, g.maxR, leader, TASTE[b.habit].lead, TASTE[b.habit].rival, TASTE[b.habit].empty); // open space is worth as much as a rival's, so bots spread out
    for (const i of g.swelling) { const c = g.placed[i]; if (c.owner === b.id && Math.hypot(c.x - x, c.y - y) < g.maxR * 1.3) s *= 0.3; } // don't tap where my own balloon is still filling
    if (s > bs) { bs = s; bx = x; by = y; }
  }
  b.x = Math.min(b.w, Math.max(0, bx + gauss(rng) * P.sigma));
  b.y = Math.min(b.h, Math.max(0, by + gauss(rng) * P.sigma));
  if (g.lastTap[b.id] && g.lastTap[b.id]!.x === b.x && g.lastTap[b.id]!.y === b.y) b.x += 1;
}

function choose(b: Bot, g: Game): void {
  const P = b.profile, rng = b.rng;
  let leader = -1, best = -1;
  for (let i = 0; i < g.n; i++) if (i !== b.id && g.counts[i] > best) { best = g.counts[i]; leader = i; }
  const full = rng() < P.fullChance;
  const r = full ? g.maxR : g.maxR * (P.minFrac + (1 - P.minFrac) * rng());
  const others = g.growing.map((c, i) => (i !== b.id ? c : null)).filter(Boolean) as { x: number; y: number; r: number }[];
  let bx = b.w / 2, by = b.h / 2, bs = -1;
  const n = rng() < P.mistake ? 1 : P.candidates; // a "mistake" = go with a random spot
  for (let k = 0; k < n; k++) {
    const x = rng() * b.w, y = rng() * b.h;
    let s = gain(g, b.id, x, y, r, leader);
    if (g.twist && P.avoid > 0) {
      for (const o of others) if (Math.hypot(x - o.x, y - o.y) < P.avoid * (r + g.maxR)) s *= 0.15;
    }
    if (s > bs) { bs = s; bx = x; by = y; }
  }
  b.tx = Math.min(b.w, Math.max(0, bx + gauss(rng) * P.sigma));
  b.ty = Math.min(b.h, Math.max(0, by + gauss(rng) * P.sigma));
  b.holdFor = Math.max(0.02, holdTimeFor(g, r) * (1 + gauss(rng) * P.holdJitter));
  b.held = 0;
  b.state = 'move';
}

/** One human-like control step (dt seconds). Returns the same input a mouse/pad would. */
export function botStep(b: Bot, g: Game, dt: number): PlayerInput {
  const P = b.profile;
  let hold = false;
  if (g.mode === 'classic') {
    if (b.use !== undefined) {
      if (b.spread > 0) { if (b.rng() < dt / 1.5) b.goal = b.mid + (2 * b.rng() - 1) * b.spread; b.near += (b.goal - b.near) * Math.min(1, dt * 2.5); }
      b.stack = Math.min(STACK, b.stack + refillRate(g.counts[b.id]! / g.cells, g.maxR, g.pace) * Math.min(1, Math.max(MIN_USE, b.use) * b.near) * dt); // never more than a person can have
      b.gap -= dt; b.state = 'wait';
      // the end: late enough that nobody covers it, early enough that the circles still grow
      const left = (g.roundTicks - g.tick) * dt, end = left < g.fillTicks * dt + 0.9, H = SPEND[b.habit], keep = end ? 0 : H.keep * b.smart, at = end ? 1 : Math.max(keep + 1, H.burstAt * b.smart);
      if (b.stack >= at) b.spending = true; else if (b.stack < keep + 1) b.spending = false;
      if (b.spending && b.stack >= 1 && b.gap <= 0) { pickSpot(b, g); hold = true; b.stack -= 1; b.gap = (0.14 + 0.3 * b.rng()) * (2 - b.smart); }
      return { x: b.x, y: b.y, hold };
    }
    // human tap rate: think, then tap (one tick down, then up). No cursor travel is shown.
    if (b.state === 'hold') { b.state = 'wait'; b.timer = P.tap[0] + (P.tap[1] - P.tap[0]) * b.rng(); }
    else { b.timer -= dt; if (b.timer <= 0) { pickSpot(b, g); b.state = 'hold'; hold = true; } }
    return { x: b.x, y: b.y, hold };
  }
  if (b.state === 'wait') {
    b.timer -= dt;
    if (b.timer <= 0) choose(b, g);
  } else if (b.state === 'move') {
    const dx = b.tx - b.x, dy = b.ty - b.y, d = Math.hypot(dx, dy);
    const stepLen = P.speed * dt * Math.min(1, 0.25 + d / 120);
    if (d <= Math.max(4, stepLen)) { b.x = b.tx; b.y = b.ty; b.state = 'hold'; hold = true; }
    else { b.x += (dx / d) * stepLen; b.y += (dy / d) * stepLen; }
  } else {
    hold = true;
    b.held += dt;
    let release = b.held >= b.holdFor;
    // dodge: let go before touching another growing circle (twist)
    const me = g.growing[b.id];
    if (!release && g.twist && me && P.dodge > 0) {
      for (let i = 0; i < g.n; i++) {
        const o = g.growing[i];
        if (i === b.id || !o) continue;
        const gap = Math.hypot(me.x - o.x, me.y - o.y) - me.r - o.r;
        if (gap < 14 && b.rng() < P.dodge) { release = true; break; }
      }
    }
    if (!me && b.held > 0.05) release = true; // popped or auto-placed
    if (release) {
      hold = false; b.state = 'wait';
      b.timer = P.react[0] + (P.react[1] - P.react[0]) * b.rng();
    }
  }
  return { x: b.x, y: b.y, hold };
}
