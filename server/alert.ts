/** Emails John when somebody starts playing (1/1/2027). First person: right away. After that at most one email per half hour, with everybody
 *  new since the last one. John's own names never count. Off unless NOTIFY_URL and NOTIFY_TOKEN are known. */
import fs from 'node:fs';
export type Send = (subject: string, body: string) => Promise<unknown>;
export const GAP = 30 * 60_000, AGAIN = 2 * 60 * 60_000;

export function hubSend(file = process.env.GAME_ALERT_ENV ?? '/etc/shop-visit-alert.env'): Send | null {
  const env: Record<string, string | undefined> = { NOTIFY_URL: process.env.NOTIFY_URL, NOTIFY_TOKEN: process.env.NOTIFY_TOKEN };
  try { for (const l of fs.readFileSync(file, 'utf8').split('\n')) { const m = l.match(/^(NOTIFY_URL|NOTIFY_TOKEN)=["']?([^"'\s]+)/); if (m) env[m[1]] ??= m[2]; } } catch { /* no file: no emails */ }
  const { NOTIFY_URL: url, NOTIFY_TOKEN: token } = env; if (!url || !token) return null;
  return (subject, body) => fetch(url + '/email', { method: 'POST', headers: { 'x-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ subject, body }), signal: AbortSignal.timeout(20_000) }).then((r) => { if (!r.ok) throw new Error('email hub said ' + r.status); });
}

export function playAlert(game: string, link: string, send: Send | null, owners: Set<string>, now: () => number = Date.now) {
  const told = new Map<string, number>(); let waiting: string[] = [], last = -Infinity, timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null; if (!send || !waiting.length) return;
    const names = waiting; waiting = []; last = now();
    const who = names.length > 2 ? `${names.length} people` : names.join(' and ');
    void send(`${who} started playing ${game}`, `${names.join(', ')}\n\nJoin in: ${link}`).catch((e: Error) => console.error('play alert failed:', e.message));
  };
  return (name: string) => {
    const k = name.toLowerCase(), t = now();
    if (!send || owners.has(k) || t - (told.get(k) ?? -Infinity) < AGAIN) return;
    if (told.size > 2000) told.clear();
    told.set(k, t); waiting.push(name);
    if (t - last >= GAP) flush(); else if (!timer) { timer = setTimeout(flush, last + GAP - t); timer.unref?.(); }
  };
}
