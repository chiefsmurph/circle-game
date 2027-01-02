/** Emails John when somebody starts playing (1/1/2027). One email per new person, right away, no waiting
 *  (John: "notified whenever someone new comes"); the same name not again for two hours. John's own names never count. Off unless NOTIFY_URL and NOTIFY_TOKEN are known. */
import fs from 'node:fs';
export type Send = (subject: string, body: string) => Promise<unknown>;
export const AGAIN = 2 * 60 * 60_000;

export function hubSend(file = process.env.GAME_ALERT_ENV ?? '/etc/shop-visit-alert.env'): Send | null {
  const env: Record<string, string | undefined> = { NOTIFY_URL: process.env.NOTIFY_URL, NOTIFY_TOKEN: process.env.NOTIFY_TOKEN };
  try { for (const l of fs.readFileSync(file, 'utf8').split('\n')) { const m = l.match(/^(NOTIFY_URL|NOTIFY_TOKEN)=["']?([^"'\s]+)/); if (m) env[m[1]] ??= m[2]; } } catch { /* no file: no emails */ }
  const { NOTIFY_URL: url, NOTIFY_TOKEN: token } = env; if (!url || !token) return null;
  return (subject, body) => fetch(url + '/email', { method: 'POST', headers: { 'x-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ subject, body }), signal: AbortSignal.timeout(20_000) }).then((r) => { if (!r.ok) throw new Error('email hub said ' + r.status); });
}

export function playAlert(game: string, link: string, send: Send | null, owners: Set<string>, now: () => number = Date.now) {
  const told = new Map<string, number>();
  return (name: string) => {
    const k = name.toLowerCase(), t = now();
    if (!send || owners.has(k) || t - (told.get(k) ?? -Infinity) < AGAIN) return;
    if (told.size > 2000) told.clear();
    told.set(k, t);
    void send(`${name} started playing ${game}`, `${name}\n\nJoin in: ${link}`).catch((e: Error) => console.error('play alert failed:', e.message));
  };
}
