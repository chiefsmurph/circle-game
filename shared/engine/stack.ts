import { DT } from './config';
/** Limited circles (John 12/31: "is there skill?"). Everybody has a small stack, and it refills faster the more of the board you own. So each circle is
 *  a choice: take land now (more circles later), hit the leader (slows them down), or save up for the end. Fast fingers do not matter.
 *  Simulated 12/31 with four equally good players: a flat refill made "save for the end" win 9 of 10 games; with land paying, every plan wins its share. */
export const STACK = 4, BASE_REFILL = 0.7, LAND_REFILL = 12, MAX_REFILL = 5;
/** the client's picture of the board runs a moment behind, so an honest tap may look early: the server lends this much (and takes it back) */
export const LEND = 0.6;
/** circles per second for somebody who owns `share` (0..1) of the board */
export const refillRate = (share: number) => Math.min(MAX_REFILL, BASE_REFILL + LAND_REFILL * share);
export const refill = (e: number, share: number, dt = DT) => Math.min(STACK, e + refillRate(share) * dt);
