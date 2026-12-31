import { expect, it } from 'vitest';
import { roundSong, SONG_SECONDS } from '../client/src/app/song';
it('the song ends when the round ends, for every speed and round length', () => {
  for (const speed of ['slow', 'medium', 'fast'] as const) for (const sec of [10, 15, 20]) { const s = roundSong(sec, speed); expect(s.from).toBeGreaterThan(0); expect(s.from + sec * s.rate).toBeCloseTo(SONG_SECONDS, 5); }
  expect(roundSong(15, 'fast').rate).toBeGreaterThan(roundSong(15, 'medium').rate);
});
