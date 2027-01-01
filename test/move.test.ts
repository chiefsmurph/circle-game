import { expect, test } from 'vitest';
import { moveUrl, parseMove } from '../client/src/app/net';
test('the saved name survives the move to circlebattle.com, with the game link', () => {
  const u = new URL(moveUrl('?g=abc', { username: 'Johnn', handshake: 'h#1&x' }));
  expect(u.origin).toBe('https://circlebattle.com'); expect(u.search).toBe('?g=abc'); expect(parseMove(u.hash)).toEqual({ username: 'Johnn', handshake: 'h#1&x' });
  expect(moveUrl('', null)).toBe('https://circlebattle.com/');
});
test('junk after the # is ignored', () => {
  for (const h of ['', '#x', '#me=', '#me=%7B', '#me=' + encodeURIComponent('{"username":"<b>","handshake":"x"}'), '#me=' + encodeURIComponent('{"username":"Johnn"}'), '#me=' + 'a'.repeat(700)]) expect(parseMove(h)).toBeNull();
});
