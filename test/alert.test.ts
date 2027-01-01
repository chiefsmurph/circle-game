import { expect, test, vi } from 'vitest';
import { GAP, playAlert } from '../server/alert';
test('first player: an email right away; later ones are gathered for half an hour; John never counts; nobody twice', async () => {
  vi.useFakeTimers(); const sent: string[] = [];
  const a = playAlert('Circle Battle', 'https://x/', async (s) => { sent.push(s); }, new Set(['johnn']));
  a('Johnn'); expect(sent).toEqual([]);
  a('Maria'); expect(sent).toEqual(['Maria started playing Circle Battle']);
  a('Maria'); a('Tim'); a('Ana'); a('Bo'); expect(sent.length).toBe(1);
  vi.advanceTimersByTime(GAP + 10); expect(sent[1]).toBe('3 people started playing Circle Battle'); expect(sent.length).toBe(2);
  vi.useRealTimers();
});
test('no email address set up: nothing happens', () => { expect(() => playAlert('x', 'y', null, new Set())('Maria')).not.toThrow(); });
