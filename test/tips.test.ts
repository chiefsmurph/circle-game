import { expect, it } from 'vitest';
import { leaderToCover } from '../client/src/app/tips';
it('cover tip: names the leader only when somebody else is clearly ahead of me', () => {
  expect(leaderToCover([10, 60, 30], [0, 1, 2], 0, 1000)).toBe(1);
  expect(leaderToCover([70, 60, 30], [0, 1, 2], 0, 1000)).toBe(-1); // I lead
  expect(leaderToCover([55, 60, 30], [0, 1, 2], 0, 1000)).toBe(-1); // too close to call
  expect(leaderToCover([10, 99, 60], [0, 2], 0, 1000)).toBe(2); // seat 1 is not playing
});
