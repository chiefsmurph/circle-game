import type { Speed } from '../../../shared/engine/config';
/** round.mp3 is 32 s, written for the original 30 s rounds. Pitch is kept by the browser when the rate changes. */
export const SONG_SECONDS = 32.05;
export const SONG_RATE: Record<Speed, number> = { slow: 1, medium: 1.25, fast: 1.5 };
/** where to start and how fast to play so the song ends exactly when the round does */
export function roundSong(seconds: number, speed: Speed): { rate: number; from: number } {
  const rate = SONG_RATE[speed]; return { rate, from: Math.max(0, SONG_SECONDS - seconds * rate) };
}
