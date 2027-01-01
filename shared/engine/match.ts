import { MAX_ROUNDS, WINS_NEEDED } from './config';
import { winnerOf } from './game';

export interface Match { n: number; wins: number[]; totals: number[]; rounds: number; won: number[] }
export const newMatch = (n: number): Match => ({ n, wins: Array(n).fill(0), totals: Array(n).fill(0), rounds: 0, won: [] });

/** Record a finished round: one winner, or nobody if nobody scored (-1). */
export function recordRound(m: Match, counts: ArrayLike<number>, placed: readonly { owner: number }[] = []): number {
  const w = winnerOf(counts, placed);
  if (w >= 0) { m.wins[w]++; m.won.push(w); }
  for (let i = 0; i < m.n; i++) m.totals[i] += counts[i];
  m.rounds++;
  return w;
}

export const matchOver = (m: Match) => m.rounds >= MAX_ROUNDS || m.wins.some((w) => w >= WINS_NEEDED);

/** One winner: most round wins, then most total area, then whoever won a round last. -1 = nobody scored all match. */
export function matchWinner(m: Pick<Match, 'wins' | 'totals' | 'won'>, who: number[] = m.wins.map((_, i) => i)): number {
  const bw = Math.max(...who.map((i) => m.wins[i])), c = who.filter((i) => m.wins[i] === bw), bt = Math.max(...c.map((i) => m.totals[i])), left = c.filter((i) => m.totals[i] === bt);
  return left.length === 1 ? left[0] : [...m.won].reverse().find((i) => left.includes(i)) ?? -1;
}
