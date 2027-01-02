import { expect, test } from 'vitest';
import { playAlert } from '../server/alert';
test('an email for every new player right away; John never counts; nobody twice in two hours', () => {
  const sent: string[] = []; let t = 0;
  const a = playAlert('Circle Battle', 'https://x/', async (s) => { sent.push(s); }, new Set(['johnn']), () => t);
  a('Johnn'); expect(sent).toEqual([]);
  a('Maria'); a('Maria'); a('Tim'); expect(sent).toEqual(['Maria started playing Circle Battle', 'Tim started playing Circle Battle']);
  t = 2 * 60 * 60_000 + 1; a('Maria'); expect(sent.length).toBe(3);
});
test('no email address set up: nothing happens', () => { expect(() => playAlert('x', 'y', null, new Set())('Maria')).not.toThrow(); });
