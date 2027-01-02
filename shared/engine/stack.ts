import { DT, sizeRadius, type Size } from './config';
/** Limited circles (John 12/31: "is there skill?"). Everybody has a small stack, and it refills faster the more of the board you own. So each circle is
 *  a choice: take land now (more circles later), hit the leader (slows them down), or save up for the end. Fast fingers do not matter.
 *  Simulated 12/31 with four equally good players: a flat refill made "save for the end" win 9 of 10 games; with land paying, every plan wins its share. */
export const STACK = 6, LAND_REFILL = 12, MAX_REFILL = 5.5;
/** the client's picture of the board runs a moment behind, so an honest tap may look early: the server lends this much (and takes it back) */
export const LEND = 0.6;
/** The base depends on the circle size, so every size feels about the same (small circles cover so little land that everybody waited; John 1/1/2027, after the first
 *  match with a stranger). Six circles instead of four = bigger bursts: simulated 1/1, one good aimer still beats people mashing anywhere 82 to 100% of the time.
 *  Much looser than this and aim stops mattering. */
export const SIZE_BASE: Record<Size, number> = { small: 2.5, medium: 1.65, large: 1.1 };
/** Tuned 1/1/2027 after John's first rounds ("I run out too fast on normal"; rapid at 3x/8 a second could never run dry). Tapping 4 a second on normal now
 *  almost never runs dry; on rapid you run dry only from about 6 a second or from holding your finger down.
 *  every round has a pace, the same for everybody (John: "certain games, they go slower and faster") */
export type Pace = 'normal' | 'rapid' | 'slow';
export const PACES: Pace[] = ['normal', 'rapid', 'slow'];
export const PACE: Record<Pace, { base: number; land: number; max: number; odds: number }> = {
  normal: { base: 1, land: LAND_REFILL, max: MAX_REFILL, odds: 4 }, rapid: { base: 1.55, land: 10, max: 6, odds: 2 }, slow: { base: 0.45, land: 5, max: 2, odds: 1 },
};
/** a random pace: normal twice as often as rapid, rapid twice as often as slow (John 1/1/2027) */
export function randomPace(rng: () => number): Pace { let r = rng() * 7; for (const p of PACES) { r -= PACE[p].odds; if (r < 0) return p; } return 'normal'; }
const sizeOf = (maxR: number): Size => (maxR <= sizeRadius('small') + 1e-6 ? 'small' : maxR >= sizeRadius('large') - 1e-6 ? 'large' : 'medium');
/** circles per second for somebody who owns `share` (0..1) of the board; `maxR` = this round's full circle size */
export const refillRate = (share: number, maxR = sizeRadius('medium'), pace: Pace = 'normal') => { const t = PACE[pace]; return Math.min(t.max, SIZE_BASE[sizeOf(maxR)] * t.base + t.land * share); };
export const refill = (e: number, share: number, maxR?: number, pace?: Pace, dt = DT) => Math.min(STACK, e + refillRate(share, maxR, pace) * dt);
