// Rules taken from the old Circle Clash (server.js / main.js):
//  - round 30 s; max circle diameter 110 on a 500 square (22%) -> medium room
//  - growth from diameter/6 up to full over maxSize*9 ms (~1 s)
//  - newer circles cover older; most area wins
// Two board shapes with (almost) the same area, chosen when a game starts. Circle radii are in board units, so they match.
export type Orient = 'wide' | 'tall';
export const ARENAS: Record<Orient, { w: number; h: number }> = { wide: { w: 1920, h: 900 }, tall: { w: 1085, h: 1585 } }; // 1.728M vs 1.720M units
export const ARENA_W = ARENAS.wide.w; // landscape defaults (kept for tools / tests)
export const ARENA_H = ARENAS.wide.h;
export const CELL = 5;
export const GW = ARENA_W / CELL; // 384
export const GH = ARENA_H / CELL; // 180
export const TOTAL_CELLS = GW * GH;
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const ROUND_OPTIONS = [10, 15, 20]; // menu choice; old game was 30 s (John 12/30: 30 felt long, 12/31: shorter)
export const ROUND_SECONDS = 15; // default
export const ROUND_TICKS = ROUND_SECONDS * TICK_RATE;
// Old active rooms (server.js roomSettings): small 60 / medium 110 / large 180 diameter on a 500 board, clickerSpeed 0
// = a tap drops a full-size circle at once. Scaled to this arena (900 high): x1.8.
export const BOARD_SCALE = 900 / 500; // fixed: circle sizes do not depend on the board shape
export type Size = 'small' | 'medium' | 'large';
export const SIZES: Size[] = ['small', 'medium', 'large'];
export const SIZE_DIAMETER: Record<Size, number> = { small: 60, medium: 110, large: 180 };
export const sizeRadius = (s: Size) => (SIZE_DIAMETER[s] / 2) * BOARD_SCALE; // 54 / 99 / 162
export type Mode = 'classic' | 'grow';
// Grow mode only (the old commented-out 'slower/medium/faster' rooms): hold grows from diameter/6, ~1 s to full
export const MAX_R = sizeRadius('medium');
export const START_R = MAX_R / 6;
export const GROW_SECONDS = 0.99;
/** How fast a circle fills, on its own: any size can be slow, medium or fast (John 12/31: small must not always be fast and big always slow). */
export type Speed = 'slow' | 'medium' | 'fast';
export const SPEEDS: Speed[] = ['slow', 'medium', 'fast'];
export const FILL_SECONDS: Record<Speed, number> = { slow: 2.4, medium: 1.2, fast: 0.5 };
export const GROW_RATE = (MAX_R - START_R) / GROW_SECONDS;
// Classic circles swell like balloons, as in the original (it animated each new circle over size x 20 ms, eased, ~2.2 s
// at 110). A bit quicker here because rounds are 20 s, not 30. The area really grows: what you see is what counts.
export const balloonTicks = (s: Speed) => Math.max(1, Math.round(FILL_SECONDS[s] * TICK_RATE));
/** 0..1 -> share of the final radius: starts at once, then slows gently into full size */
export const balloonEase = (a: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, a)), 2.5);
export const MAX_PLAYERS = 8;
export const EMPTY = 255;
export const WINS_NEEDED = 3; // best of 5
export const MAX_ROUNDS = 5;
