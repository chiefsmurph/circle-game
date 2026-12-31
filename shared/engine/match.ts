import { MAX_ROUNDS, WINS_NEEDED } from './config';
import { leaders } from './game';

export interface Match { n: number; wins: number[]; totals: number[]; rounds: number }
export const newMatch = (n: number): Match => ({ n, wins: Array(n).fill(0), totals: Array(n).fill(0), rounds: 0 });

/** Record a finished round. Tied leaders each get the point. Returns the round's winners. */
export function recordRound(m: Match, counts: ArrayLike<number>): number[] {
  const w = leaders(counts);
  for (const p of w) m.wins[p]++;
  for (let i = 0; i < m.n; i++) m.totals[i] += counts[i];
  m.rounds++;
  return w;
}

export const matchOver = (m: Match) => m.rounds >= MAX_ROUNDS || m.wins.some((w) => w >= WINS_NEEDED);

/** Winners: most round wins, then most total area. Several ids = true tie. */
export function matchWinners(m: Match): number[] {
  const bw = Math.max(...m.wins);
  const c = m.wins.map((w, i) => (w === bw ? i : -1)).filter((i) => i >= 0);
  const bt = Math.max(...c.map((i) => m.totals[i]));
  return c.filter((i) => m.totals[i] === bt);
}
