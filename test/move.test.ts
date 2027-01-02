import { expect, test } from 'vitest';
import { carry, HUB, keepName, moveUrl, parseMove } from '../client/src/app/net';
test('the saved name survives the move to circlebattle.com, with the game link', () => {
  const u = new URL(moveUrl('?g=abc', { username: 'Johnn', handshake: 'h#1&x' }));
  expect(u.origin).toBe('https://circlebattle.com'); expect(u.search).toBe('?g=abc'); expect(parseMove(u.hash)).toEqual({ username: 'Johnn', handshake: 'h#1&x' });
  expect(moveUrl('', null)).toBe('https://circlebattle.com/');
});
test('junk after the # is ignored', () => {
  for (const h of ['', '#x', '#me=', '#me=%7B', '#me=' + encodeURIComponent('{"username":"<b>","handshake":"x"}'), '#me=' + encodeURIComponent('{"username":"Johnn"}'), '#me=' + 'a'.repeat(700)]) expect(parseMove(h)).toBeNull();
});
test('a name that comes along never replaces a different one', () => {
  const a = { username: 'Johnn', handshake: 'new' };
  expect(keepName(null, a)).toBe(true); expect(keepName({ username: 'Johnn', handshake: 'old' }, a)).toBe(true); expect(keepName({ username: 'Maria', handshake: 'x' }, a)).toBe(false); expect(keepName(null, null)).toBe(false);
  expect(new URL(carry(HUB, a)).origin).toBe('https://sixthirtygames.com');
});
