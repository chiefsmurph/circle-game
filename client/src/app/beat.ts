import { BAD_WORDS, NAME_MAX, NAME_MIN } from '../../../shared/protocol';
/** "Beat me" links a winner sends: /circleclash/?by=name. No score in it: every game has its own circle size and time, so percentages do not compare.
 *  Anybody can type a link, so only a plain, clean name gets through. */
export function parseBeat(search: string): string | null {
  const by = new URLSearchParams(search).get('by') ?? '';
  return by.length < NAME_MIN || by.length > NAME_MAX || !/^[a-z0-9]+$/i.test(by) || BAD_WORDS.some((w) => by.toLowerCase().includes(w)) ? null : by;
}
export const beatLink = (origin: string, path: string, by: string) => `${origin}${path}?by=${encodeURIComponent(by)}`;
