/** The daily party is 6:30 PM in Los Angeles (John's rule); everybody sees it in their own time. */
const LA = 'America/Los_Angeles';
const parts = (d: Date, tz: string) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map((p) => [p.type, p.value]));
/** the next 6:30 PM in Los Angeles, daylight saving included */
export function nextParty(now = new Date()): Date {
  for (let day = 0; day < 3; day++) {
    const p = parts(new Date(now.getTime() + day * 86_400_000), LA);
    for (const off of [7, 8]) { const t = new Date(Date.UTC(+p.year, +p.month - 1, +p.day, 18 + off, 30)); const q = parts(t, LA); if (q.hour === '18' && q.minute === '30' && t > now) return t; }
  }
  return now;
}
export function partyTime(tz?: string, now = new Date()): string {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(nextParty(now)).replace(/\s/g, ' '); } catch { return '6:30 PM Pacific'; }
}
export const partyLine = (tz?: string, now?: Date) => `Circle Battle Party every day at ${partyTime(tz, now)}`;
