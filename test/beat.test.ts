import { expect, it } from 'vitest';
import { beatLink, parseBeat } from '../client/src/app/beat';
it('beat me links: round trip, and nothing odd gets through', () => {
  const u = new URL(beatLink('https://x.y', '/circleclash/', 'Johnn')); expect(u.pathname).toBe('/circleclash/'); expect(parseBeat(u.search)).toBe('Johnn');
  for (const bad of ['', '?by=', '?by=<b>hi', '?by=ab', '?by=waytoolongname', '?by=bitchy', '?by=a%20b%20c']) expect(parseBeat(bad)).toBeNull();
});
