import { Difficulty } from './bot';
import { Mode, ROUND_SECONDS, Size, Speed } from './config';

/** Everything that can change between games, in one plain object (so an online room can share one set later). */
export interface Settings {
  size: Size; // circle size: small / medium / large
  speed: Speed; // how fast circles fill: slow / medium / fast
  round: number; // seconds: 10 / 15 / 20
  diff: Difficulty; // computer games only
  bots: number; // computer games only (1-3)
  mode: Mode; // 'classic' (tap = full circle) or 'grow' (GROW MODE: hold to grow + Clash)
}
export const DEFAULT_SETTINGS: Settings = { size: 'medium', speed: 'medium', round: ROUND_SECONDS, diff: 'medium', bots: 2, mode: 'classic' };
