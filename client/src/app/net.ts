// Connection, clock sync and the saved account (same cookie the original game used, so existing names keep working).
import { io, Socket } from 'socket.io-client';

export interface Account { username: string; handshake: string; score?: number }

const COOKIE = 'userStatus'; // original cookie name + shape: JSON {username, handshake}
export function readCookie(name: string): string | null {
  try { const m = document.cookie.split('; ').find((c) => c.startsWith(name + '=')); return m ? decodeURIComponent(m.slice(name.length + 1)) : null; } catch { return null; }
}
function writeCookie(name: string, val: string) {
  try { document.cookie = `${name}=${encodeURIComponent(val)}; max-age=31536000; path=/; SameSite=Lax`; } catch { /* blocked */ }
}
export function loadAccount(): Account | null {
  try {
    const raw = readCookie(COOKIE) ?? localStorage.getItem('cc.user');
    if (!raw) return null;
    const a = JSON.parse(raw) as Account;
    return typeof a.username === 'string' && typeof a.handshake === 'string' ? a : null;
  } catch { return null; }
}
export function saveAccount(a: Account) {
  const j = JSON.stringify({ username: a.username, handshake: a.handshake });
  writeCookie(COOKIE, j); writeCookie('pastusername', a.username);
  try { localStorage.setItem('cc.user', j); localStorage.setItem('cc.name', a.username); } catch { /* private mode */ }
}
export function forgetHandshake() {
  try { document.cookie = `${COOKIE}=; max-age=0; path=/`; localStorage.removeItem('cc.user'); } catch { /* ignore */ }
}
export function rememberedName(): string {
  try { return localStorage.getItem('cc.name') ?? readCookie('pastusername') ?? ''; } catch { return ''; }
}
/** Circle Battle lives on circlebattle.com, Tap Four and the front page on sixthirtygames.com (1/1/2027). A browser saves the name per site, so
 *  links between them pass it along after the # (never sent to a server), and only ever to these two sites. */
export const HOME = 'https://circlebattle.com/', HUB = 'https://sixthirtygames.com/', OLD_HOST = 'chiefsmurph.com';
export const carry = (url: string, a: Account | null) => url + (a ? '#me=' + encodeURIComponent(JSON.stringify({ username: a.username, handshake: a.handshake })) : '');
export const moveUrl = (search: string, a: Account | null) => carry(HOME + search, a);
export function parseMove(hash: string): Account | null {
  if (!hash.startsWith('#me=') || hash.length > 600) return null;
  try {
    const a = JSON.parse(decodeURIComponent(hash.slice(4))) as Account;
    return typeof a?.username === 'string' && /^[A-Za-z0-9]{3,10}$/.test(a.username) && typeof a.handshake === 'string' && a.handshake.length > 0 && a.handshake.length <= 200 ? { username: a.username, handshake: a.handshake } : null;
  } catch { return null; }
}
/** a name that came along is kept unless this browser already plays under another one */
export const keepName = (have: Account | null, came: Account | null) => !!came && (!have || have.username === came.username);
export function settleAddress(): boolean {
  try {
    if (location.hostname === OLD_HOST && window.top === window) { location.replace(moveUrl(location.search, loadAccount())); return true; }
    if (location.hash.startsWith('#me=')) { const a = parseMove(location.hash); history.replaceState(null, '', location.pathname + location.search); if (a && keepName(loadAccount(), a)) saveAccount(a); }
    const q = new URLSearchParams(location.search), to = q.get('to');
    if (to === 'tapfour') { const g = q.get('g'); location.replace(carry(HUB + 'tapfour/' + (g ? '?g=' + encodeURIComponent(g) : ''), loadAccount())); return true; } // old links, and Tap Four asking for the name saved here
  } catch { /* stay where we are */ }
  return false;
}
export const saveToken = (t: string | null) => { try { if (t) sessionStorage.setItem('cc.token', t); else sessionStorage.removeItem('cc.token'); } catch { /* ignore */ } };
export const loadToken = () => { try { return sessionStorage.getItem('cc.token'); } catch { return null; } };

export const SOCKET_PATH = '/circleclash/socket.io';

class Net {
  socket!: Socket;
  offset = 0; rtt = 999; samples: { rtt: number; off: number }[] = [];
  connected = false;
  onConnect: (() => void)[] = []; onDisconnect: (() => void)[] = [];
  start() {
    const q = new URLSearchParams(location.search);
    this.socket = io({ path: q.get('sp') ?? SOCKET_PATH, transports: ['websocket', 'polling'], reconnectionDelay: 400, reconnectionDelayMax: 2500, timeout: 8000 });
    this.socket.on('connect', () => { this.connected = true; this.sync(6); this.onConnect.forEach((f) => f()); });
    this.socket.on('disconnect', () => { this.connected = false; this.onDisconnect.forEach((f) => f()); });
    setInterval(() => { if (this.connected) this.sync(2); }, 12000);
  }
  serverNow() { return Date.now() + this.offset; }
  /** NTP-style: keep the sample with the smallest round trip */
  sync(n: number) {
    for (let i = 0; i < n; i++) setTimeout(() => {
      const t0 = Date.now();
      this.socket.timeout(4000).emit('sync', (err: unknown, srv: number) => {
        if (err || typeof srv !== 'number') return;
        const t1 = Date.now(), rtt = t1 - t0;
        this.samples.push({ rtt, off: srv + rtt / 2 - t1 }); if (this.samples.length > 12) this.samples.shift();
        const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)); this.offset = best.off; this.rtt = best.rtt;
      });
    }, i * 120);
  }
  emit(ev: string, data?: unknown) { this.socket.emit(ev, data); }
  call<T = any>(ev: string, data?: unknown, ms = 5000): Promise<T | null> {
    return new Promise((res) => { this.socket.timeout(ms).emit(ev, data, (err: unknown, r: T) => res(err ? null : r)); });
  }
}
export const net = new Net();
