// John's private numbers page: counts only, never names.
import { PlayStats, PlayWindow } from './store';

const LABEL: Record<PlayWindow, string> = { day: '24 hours', week: '7 days', month: '30 days', year: '1 year' };
const when = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
const short = (day: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(day + 'T12:00:00Z'));

function chart(days: PlayStats['days']): string {
  const W = 600, H = 190, base = 160, top = Math.max(4, ...days.map((d) => d.games)), step = W / days.length, h = (n: number) => (n / top) * (base - 22);
  const bars = days.map((d, i) => {
    const x = (i * step + 2).toFixed(1), w = (step - 4).toFixed(1);
    const bar = (n: number, cls: string) => (n ? `<rect class="${cls}" x="${x}" y="${(base - h(n)).toFixed(1)}" width="${w}" height="${h(n).toFixed(1)}"/>` : '');
    return `<g><title>${short(d.day)}: ${d.games} games, ${d.withPeople} with 2 or more people</title>${bar(d.games, 'a')}${bar(d.withPeople, 'b')}${d.games ? `<text text-anchor="middle" x="${(i * step + step / 2).toFixed(1)}" y="${(base - h(d.games) - 5).toFixed(1)}">${d.games}</text>` : ''}</g>`;
  }).join('');
  const ticks = [0, 10, 20, 29].map((i) => `<text class="d" x="${i === 0 ? 0 : i === 29 ? W : (i * step + step / 2).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === 29 ? 'end' : 'middle'}">${short(days[i].day)}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Games per day, last 30 days"><line x1="0" x2="${W}" y1="${base}" y2="${base}"/>${bars}${ticks}</svg>`;
}

export function statsPage(s: PlayStats, playing: number): string {
  const rows = (Object.keys(LABEL) as PlayWindow[]).map((k) => `<tr><th>${LABEL[k]}</th><td>${s.windows[k].games}</td><td class="hi">${s.windows[k].withPeople}</td><td>${s.windows[k].players}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Circle Battle numbers</title>
<style>body{margin:0;background:#640001;color:#fff;font:17px/1.45 'Courier New',monospace;overscroll-behavior:none}main{max-width:640px;margin:auto;padding:24px 16px}h1{font-size:26px;margin:0 0 4px}h2{font-size:17px;margin:30px 0 6px}p{margin:6px 0;color:#e8cfcf;font-size:15px}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{padding:11px 4px;border-bottom:1px solid rgba(255,255,255,.22);text-align:right;font-variant-numeric:tabular-nums}th:first-child{text-align:left}thead th{font-size:13px;color:#e8cfcf;vertical-align:bottom}td{font-size:22px;font-weight:700}.hi{color:#ffe81a}svg{width:100%;height:auto;display:block}line{stroke:rgba(255,255,255,.4)}.a{fill:#d98a8a}.b{fill:#ffe81a}text{fill:#fff;font-size:12px}.d{fill:#e8cfcf;font-size:13px}.k{display:inline-block;width:12px;height:12px;margin:0 6px 0 0}</style></head>
<body><main><h1>Circle Battle numbers</h1><p>${playing} playing right now</p>
<table><thead><tr><th></th><th>games</th><th>2+ people</th><th>players</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Games per day, last 30 days</h2>${chart(s.days)}
<p><span class="k" style="background:#d98a8a"></span>all games &nbsp; <span class="k" style="background:#ffe81a"></span>2 or more people</p>
<p>${s.since ? `Counting since ${when(s.since)} Pacific.` : 'No games counted yet.'} Computers are not players. Online games only: same-screen games are not counted.</p></main></body></html>`;
}
