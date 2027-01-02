import { DT, sizeRadius, type Size } from './config';
/** Limited circles (John 12/31: "is there skill?"). Everybody has a small stack, and it refills faster the more of the board you own. So each circle is
 *  a choice: take land now (more circles later), hit the leader (slows them down), or save up for the end. Fast fingers do not matter.
 *  Simulated 12/31 with four equally good players: a flat refill made "save for the end" win 9 of 10 games; with land paying, every plan wins its share. */
export const STACK = 4, BASE_REFILL = 0.7, LAND_REFILL = 12, MAX_REFILL = 5;
/** the client's picture of the board runs a moment behind, so an honest tap may look early: the server lends this much (and takes it back) */
export const LEND = 0.6;
/** small circles cover so little that everybody waited for the next one (John 1/1/2027, after the first match with a stranger): there the stack refills faster.
 *  The top stays under TAP_REFILL (8 a second), what the server lets one person send. */
export const SIZE_REFILL: Record<Size, { base: number; max: number }> = { small: { base: 2.6, max: 7 }, medium: { base: BASE_REFILL, max: MAX_REFILL }, large: { base: BASE_REFILL, max: MAX_REFILL } };
const sizeOf = (maxR: number): Size => (maxR <= sizeRadius('small') + 1e-6 ? 'small' : maxR >= sizeRadius('large') - 1e-6 ? 'large' : 'medium');
/** circles per second for somebody who owns `share` (0..1) of the board; `maxR` = this round's full circle size */
export const refillRate = (share: number, maxR = sizeRadius('medium')) => { const t = SIZE_REFILL[sizeOf(maxR)]; return Math.min(t.max, t.base + LAND_REFILL * share); };
export const refill = (e: number, share: number, maxR?: number, dt = DT) => Math.min(STACK, e + refillRate(share, maxR) * dt);
