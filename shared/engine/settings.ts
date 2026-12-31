import { Difficulty } from './bot';
import { Mode, ROUND_SECONDS, Size } from './config';

/** Everything that can change between games, in one plain object (so an online room can share one set later). */
export interface Settings {
  size: Size; // circle size: small / medium / large
  round: number; // seconds: 15 / 20 / 30
  diff: Difficulty; // computer games only
  bots: number; // computer games only (1-3)
  mode: Mode; // 'classic' (tap = full circle) or 'grow' (GROW MODE: hold to grow + Clash)
}
export const DEFAULT_SETTINGS: Settings = { size: 'medium', round: ROUND_SECONDS, diff: 'medium', bots: 2, mode: 'classic' };
