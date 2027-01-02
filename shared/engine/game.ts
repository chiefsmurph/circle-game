import type { Pace } from './stack';
import { ARENAS, balloonEase, balloonTicks, CELL, DT, EMPTY, Mode, Orient, ROUND_TICKS, FILL_SECONDS, Size, sizeRadius, Speed } from './config';

export interface PlayerInput { x: number; y: number; hold: boolean }
export interface Growing { x: number; y: number; r: number }
export interface Placed { owner: number; x: number; y: number; r: number; tick: number; full?: number } // full = final radius (classic balloons)
export type GameEvent =
  | { type: 'start'; p: number; x: number; y: number }
  | { type: 'place'; p: number; x: number; y: number; r: number; auto: boolean }
  | { type: 'pop'; a: number; b: number; x: number; y: number; ra: number; rb: number }
  | { type: 'end' };

export interface GameOptions { players: number; twist?: boolean; roundTicks?: number; mode?: Mode; size?: Size; speed?: Speed; orient?: Orient; pace?: Pace }

export interface Game {
  orient: Orient;
  w: number; h: number; gw: number; gh: number; cells: number; // this board's size in units, grid cells and total cells
  n: number;
  mode: Mode;
  pace: Pace; // how fast everybody's circles come back this round
  maxR: number;
  startR: number;
  growRate: number;
  fillTicks: number; // classic: ticks a circle takes to swell to full size, whatever its size
  lastTap: ({ x: number; y: number } | null)[];
  twist: boolean; // Clash: only in grow mode
  roundTicks: number;
  tick: number;
  over: boolean;
  grid: Uint8Array;
  counts: Int32Array;
  growing: (Growing | null)[];
  prevHold: boolean[];
  locked: boolean[]; // must release before pressing again (after auto-place or pop)
  placed: Placed[];
  top: Int32Array; // which circle (placement number) owns each cell, so newer always covers older while both grow
  seq: number;
  swelling: number[]; // indexes into placed that are still growing (classic)
}

export function createGame(o: GameOptions): Game {
  const mode = o.mode ?? 'classic', maxR = sizeRadius(o.size ?? 'medium');
  const speed = o.speed ?? 'medium', orient = o.orient ?? 'wide', { w, h } = ARENAS[orient], gw = w / CELL, gh = h / CELL;
  return {
    orient, w, h, gw, gh, cells: gw * gh,
    n: o.players, mode, pace: o.pace ?? 'normal', maxR, startR: maxR / 6, growRate: (maxR - maxR / 6) / (0.99 * FILL_SECONDS[speed] / FILL_SECONDS.medium), fillTicks: balloonTicks(speed), lastTap: Array(o.players).fill(null),
    twist: mode === 'grow' && !!o.twist, roundTicks: o.roundTicks ?? ROUND_TICKS, tick: 0, over: false,
    grid: new Uint8Array(gw * gh).fill(EMPTY), counts: new Int32Array(o.players),
    growing: Array(o.players).fill(null), prevHold: Array(o.players).fill(false),
    locked: Array(o.players).fill(false), placed: [], top: new Int32Array(gw * gh), seq: 0, swelling: [],
  };
}

export const timeLeft = (g: Game) => Math.max(0, (g.roundTicks - g.tick) * DT);

/** Paint a circle into the ownership grid; later circles (higher seq) cover earlier ones. */
export function paint(g: Game, owner: number, x: number, y: number, r: number, seq = ++g.seq): void {
  const x0 = Math.max(0, Math.floor((x - r) / CELL)), x1 = Math.min(g.gw - 1, Math.floor((x + r) / CELL));
  const y0 = Math.max(0, Math.floor((y - r) / CELL)), y1 = Math.min(g.gh - 1, Math.floor((y + r) / CELL));
  const r2 = r * r;
  for (let cy = y0; cy <= y1; cy++) {
    const dy = (cy + 0.5) * CELL - y;
    const row = cy * g.gw;
    for (let cx = x0; cx <= x1; cx++) {
      const dx = (cx + 0.5) * CELL - x;
      if (dx * dx + dy * dy <= r2 && g.top[row + cx] <= seq) {
        g.top[row + cx] = seq;
        const old = g.grid[row + cx];
        if (old !== owner) {
          if (old !== EMPTY) g.counts[old]--;
          g.grid[row + cx] = owner;
          g.counts[owner]++;
        }
      }
    }
  }
}

function place(g: Game, p: number, auto: boolean, ev: GameEvent[]): void {
  const c = g.growing[p]!;
  g.growing[p] = null;
  paint(g, p, c.x, c.y, c.r);
  g.placed.push({ owner: p, x: c.x, y: c.y, r: c.r, tick: g.tick });
  ev.push({ type: 'place', p, x: c.x, y: c.y, r: c.r, auto });
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Advance exactly one fixed tick (1/60 s). */
export function step(g: Game, inputs: PlayerInput[]): GameEvent[] {
  const ev: GameEvent[] = [];
  if (g.over) return ev;
  g.tick++;
  if (g.mode === 'classic') {
    // balloons already on the board keep swelling
    const T = g.fillTicks;
    g.swelling = g.swelling.filter((i) => {
      const c = g.placed[i], a = (g.tick - c.tick) / T;
      c.r = a >= 1 ? c.full! : c.full! * balloonEase(a);
      paint(g, c.owner, c.x, c.y, c.r, i + 1);
      return a < 1;
    });
    // CLASSIC: a tap drops one circle that swells to full size by itself. Same exact spot twice in a row does nothing (old game).
    for (let p = 0; p < g.n; p++) {
      const inp = inputs[p]; const hold = !!inp && inp.hold;
      if (hold && !g.prevHold[p]) {
        const x = clamp(inp.x, 0, g.w), y = clamp(inp.y, 0, g.h), lt = g.lastTap[p];
        if (!lt || lt.x !== x || lt.y !== y) {
          g.lastTap[p] = { x, y };
          g.swelling.push(g.placed.length);
          g.placed.push({ owner: p, x, y, r: g.maxR * balloonEase(1 / T), full: g.maxR, tick: g.tick });
          paint(g, p, x, y, g.maxR * balloonEase(1 / T), g.placed.length);
          ev.push({ type: 'place', p, x, y, r: g.maxR, auto: false });
        }
      }
      g.prevHold[p] = hold;
    }
    return finish(g, ev);
  }
  // 1. presses / releases (grow mode)
  for (let p = 0; p < g.n; p++) {
    const inp = inputs[p];
    const hold = !!inp && inp.hold;
    if (!hold) {
      g.locked[p] = false;
      if (g.growing[p]) place(g, p, false, ev);
    } else if (!g.growing[p] && !g.prevHold[p] && !g.locked[p]) {
      g.growing[p] = { x: clamp(inp.x, 0, g.w), y: clamp(inp.y, 0, g.h), r: g.startR };
      ev.push({ type: 'start', p, x: g.growing[p]!.x, y: g.growing[p]!.y });
    }
    g.prevHold[p] = hold;
  }
  // 2. growth, auto place at full size (old: release not needed once full)
  for (let p = 0; p < g.n; p++) {
    const c = g.growing[p];
    if (!c) continue;
    c.r = Math.min(g.maxR, c.r + g.growRate * DT);
    if (c.r >= g.maxR) { place(g, p, true, ev); g.locked[p] = true; }
  }
  // 3. twist: two growing circles that touch both pop
  if (g.twist) {
    for (let a = 0; a < g.n; a++) {
      const ca = g.growing[a];
      if (!ca) continue;
      for (let b = a + 1; b < g.n; b++) {
        const cb = g.growing[b];
        if (!cb) continue;
        const d = Math.hypot(ca.x - cb.x, ca.y - cb.y);
        if (d < ca.r + cb.r) {
          ev.push({ type: 'pop', a, b, x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2, ra: ca.r, rb: cb.r });
          g.growing[a] = null; g.growing[b] = null;
          g.locked[a] = true; g.locked[b] = true;
          break;
        }
      }
    }
  }
  return finish(g, ev);
}

/** time up: in-flight (grow mode) circles are placed at their current size */
function finish(g: Game, ev: GameEvent[]): GameEvent[] {
  if (g.tick >= g.roundTicks) {
    for (let p = 0; p < g.n; p++) if (g.growing[p]) place(g, p, false, ev);
    g.over = true;
    ev.push({ type: 'end' });
  }
  return ev;
}

export const share = (g: Game, p: number) => g.counts[p] / g.cells;

/** Player ids with the highest cell count (more than one means an exact tie). Empty if nobody scored. */
export function leaders(counts: ArrayLike<number>): number[] {
  let best = 0; const out: number[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > best) { best = counts[i]; out.length = 0; out.push(i); }
    else if (counts[i] === best && best > 0) out.push(i);
  }
  return out;
}

/** There is always ONE winner (John 1/1/2027): most board, then fewer circles used, then the newest circle. -1 = nobody scored. */
export function winnerOf(counts: ArrayLike<number>, placed: readonly { owner: number }[]): number {
  const tied = leaders(counts); if (tied.length < 2) return tied[0] ?? -1;
  const used = tied.map((p) => placed.reduce((a, c) => a + (c.owner === p ? 1 : 0), 0)), least = Math.min(...used), left = tied.filter((_, i) => used[i] === least);
  for (let i = placed.length - 1; i >= 0; i--) if (left.includes(placed[i].owner)) return placed[i].owner;
  return left[0];
}
/** Percentages to show, in steps of 0.1. If rounding makes somebody look level with the winner, the winner shows 0.1 more. */
export function shownPct(counts: ArrayLike<number>, cells: number, winner: number): number[] {
  const t = Array.from(counts, (c) => Math.round((c / cells) * 1000));
  if (winner >= 0) t[winner] = Math.max(t[winner], ...t.map((v, i) => (i === winner ? 0 : v + 1)));
  return t.map((v) => v / 10);
}

/** Recount the whole grid from scratch (used by tests to prove the incremental counts are exact). */
export function recount(g: Game): number[] {
  const c = Array(g.n).fill(0);
  for (let i = 0; i < g.grid.length; i++) if (g.grid[i] !== EMPTY) c[g.grid[i]]++;
  return c;
}
