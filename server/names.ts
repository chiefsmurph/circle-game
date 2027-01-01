import { BAD_WORDS, BOT_NAMES, NAME_MAX, NAME_MIN } from '../shared/protocol';

/** Returns an error message (same wording as the original) or null when the name is fine. */
export function nameProblem(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'must be between 3-10 characters long';
  const n = raw;
  if (n.length < NAME_MIN || n.length > NAME_MAX) return 'must be between 3-10 characters long';
  if (n.indexOf(' ') !== -1) return 'must not include spaces';
  if (!/^[A-Za-z0-9]+$/.test(n)) return 'letters and numbers only';
  const l = n.toLowerCase();
  for (const w of BAD_WORDS) if (l.indexOf(w) !== -1) return 'no curse words';
  if (BOT_NAMES.some((b) => b.toLowerCase() === l) || l === 'computer') return 'username already taken';
  return null;
}

/** Chat text: trimmed, control characters out, length capped. Rendering side must still use textContent. */
export function cleanChat(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return t.length ? t : null;
}

export const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** names kept out of every public list (John 1/1/2027); they can still play and keep their scores. CC_HIDDEN_NAMES overrides, comma separated. */
const HIDDEN = new Set((process.env.CC_HIDDEN_NAMES ?? 'chiefsmu').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean));
export const listed = <T extends { username: string }>(rows: T[]): T[] => rows.filter((r) => !HIDDEN.has(r.username.toLowerCase()));
