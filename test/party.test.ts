import { expect, it } from 'vitest';
import { nextParty, partyLine, partyTime } from '../client/src/app/party';
it('6:30 PM Los Angeles, shown in the player\'s own time, winter and summer', () => {
  const w = new Date('2026-12-31T23:00:00Z'), s = new Date('2027-07-01T12:00:00Z');
  for (const n of [w, s]) { expect(partyTime('America/Los_Angeles', n)).toBe('6:30 PM'); expect(partyTime('America/Chicago', n)).toBe('8:30 PM'); expect(partyTime('America/New_York', n)).toBe('9:30 PM'); }
  expect(partyTime('Europe/London', w)).toBe('2:30 AM'); expect(partyLine('America/New_York', w)).toBe('Circle Battle Party every day at 9:30 PM');
  expect(nextParty(w).toISOString()).toBe('2027-01-01T02:30:00.000Z'); expect(nextParty(new Date('2027-01-01T02:31:00Z')).toISOString()).toBe('2027-01-02T02:30:00.000Z');
});
