import { expect, test } from 'vitest';
import { listed } from '../server/names';
test('hidden names stay out of the public lists', () => {
  expect(listed([{ username: 'Johnn' }, { username: 'ChiefSmu' }, { username: 'dog' }]).map((r) => r.username)).toEqual(['Johnn', 'dog']);
});
