// Circle Battle server: express (static files) + socket.io (the game). Start with `node server.js`.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { Server, Socket } from 'socket.io';
import { BANNERS, CHAT_MAX, WIN_WINDOWS, WinWindow } from '../shared/protocol';
import { ARENAS } from '../shared/engine/config';
import { playAlert, type Send } from './alert';
import { cleanChat, isFiniteNum, listed, nameProblem } from './names';
import { Conn, DEFAULT_TIMINGS, Rooms, Timings } from './rooms';
import { MemoryStore, openStore, Store } from './store';
import { statsPage } from './statspage';

export interface ServerOptions {
  port?: number; host?: string;
  store?: Store;
  timings?: Partial<Timings>;
  socketPath?: string;
  staticDir?: string | null; // built client (dist/client)
  classicDir?: string | null; // John's original public/ folder, served at /classic/
  basePath?: string; // sub-path the site lives under
  statsKey?: string; // John's private numbers page at /stats/<key>
  alert?: Send | null; // emails John when somebody starts playing
  ownerNames?: string[]; // not counted as guests in GET /online (default: env CC_OWNER_NAMES or Johnn,KingJohn,KingJsDawg,dog,chiefsmu)
}
/** the secret part of John's numbers page, /stats/<key>; no key = no page */
const KEY_OK = /^[a-z0-9]{16,64}$/;
export interface GameServer { port: number; io: Server; rooms: Rooms; store: Store; http: http.Server; close(): Promise<void> }

/** simple token bucket */
class Bucket {
  t = Date.now();
  constructor(public tokens: number, public cap: number, public perSec: number) {}
  take(): boolean { const now = Date.now(); this.tokens = Math.min(this.cap, this.tokens + ((now - this.t) / 1000) * this.perSec); this.t = now; if (this.tokens < 1) return false; this.tokens -= 1; return true; }
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);

export async function createGameServer(opts: ServerOptions = {}): Promise<GameServer> {
  const base = opts.basePath ?? '/circleclash';
  const socketPath = opts.socketPath ?? base + '/socket.io';
  const store = opts.store ?? new MemoryStore();
  await store.init();
  const timings: Timings = { ...DEFAULT_TIMINGS, ...opts.timings };

  const app = express();
  app.disable('x-powered-by');
  const srv = http.createServer(app);
  const io = new Server(srv, {
    path: socketPath, maxHttpBufferSize: 8 * 1024, pingInterval: 10_000, pingTimeout: 8_000, serveClient: false,
    connectTimeout: 10_000,
  });
  const rooms = new Rooms({ io, store, timings });

  // ---------- http: static files only. No admin routes, no database dumps. ----------
  const staticDir = opts.staticDir ?? null;
  const classicDir = opts.classicDir ?? null;
  const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self' ws: wss:; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
  const router = express.Router();
  router.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });
  if (classicDir && fs.existsSync(classicDir)) router.use('/classic', express.static(classicDir, { index: 'index.html' }));
  if (staticDir && fs.existsSync(staticDir)) {
    router.use((req, res, next) => { if (!req.path.startsWith('/classic')) res.setHeader('Content-Security-Policy', csp); next(); });
    router.use(express.static(staticDir, { index: 'index.html', setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); else if (/\/assets\//.test(p)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  }
  const owners = new Set((opts.ownerNames ?? (process.env.CC_OWNER_NAMES ?? 'Johnn,KingJohn,KingJsDawg,dog,chiefsmu').split(',')).map((n) => n.trim().toLowerCase()).filter(Boolean));
  const startedPlaying = playAlert('Circle Battle', 'https://circlebattle.com/', opts.alert ?? null, owners);
  // games in the last 24 hours, for the title screen: asked of the database at most once a minute
  let day = 0, dayAt = -Infinity;
  const games24h = async () => {
    if (Date.now() - dayAt > 60_000) { dayAt = Date.now(); try { day = (await store.playStats()).windows.day.games; } catch (e) { console.error('could not count games:', (e as Error).message); } }
    return day;
  };
  router.get('/online', async (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ playing: rooms.mainHumans(), guests: rooms.mainGuests(owners), games24h: await games24h() }); });
  if (opts.statsKey && KEY_OK.test(opts.statsKey)) router.get('/stats/' + opts.statsKey, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex'); res.setHeader('Referrer-Policy', 'no-referrer');
    try { res.type('html').send(statsPage(await store.playStats(), rooms.mainHumans())); } catch { res.status(503).type('text').send('numbers are not available right now'); }
  });
  router.get('/healthz', (_req, res) => { res.type('text').send('ok'); });
  app.use(base, router);
  app.use('/', router);

  // ---------- sockets ----------
  let nextId = 1;
  let nameLock: Promise<unknown> = Promise.resolve(); // one account creation at a time (no unique key in the table)
  const sendScores = async (s: Socket) => { try { s.emit('highScores', { scoreArr: listed(await store.streaks()) }); } catch { /* ignore */ } };

  io.on('connection', (socket) => {
    const conn: Conn = { socket, id: String(nextId++), username: null, score: 0, room: null, seat: -1, token: null };
    const general = new Bucket(60, 60, 40); // every message of any kind
    let strikes = 0, lastStrike = Date.now();
    const nameBucket = new Bucket(3, 3, 0.5);
    const breakBucket = new Bucket(3, 3, 0.3), winBucket = new Bucket(4, 4, 0.5);

    socket.use((_ev, next) => {
      if (general.take()) return next();
      const now = Date.now(); if (now - lastStrike > 10_000) { strikes = 0; } lastStrike = now;
      if (++strikes > 300) socket.disconnect(true); // sustained flood
      next(new Error('slow down'));
    });
    socket.on('error', () => {});
    void sendScores(socket);

    socket.on('sync', (cb: unknown) => { if (typeof cb === 'function') cb(Date.now()); });

    // --- accounts: the original handshake login, unchanged on the wire ---
    socket.on('usernameSubmit', (data: unknown) => {
      const username = data && typeof data === 'object' ? str((data as { username?: unknown }).username, 40) : null;
      const reply = (res: 'good' | 'bad', msg: string, extra: object = {}) => socket.emit('username-feedback', { res, msg, ...extra });
      if (conn.username) return;
      if (!nameBucket.take()) return reply('bad', 'slow down');
      const problem = username === null ? 'must be between 3-10 characters long' : nameProblem(username);
      if (problem || username === null) return reply('bad', problem ?? 'bad name');
      nameLock = nameLock.then(async () => {
        try {
          const row = await store.createUser(username);
          if (!row) return reply('bad', 'username already taken');
          conn.username = row.username; conn.score = row.score;
          reply('good', 'congratulations, you are good to go', { score: row.score, handshake: row.handshake, username: row.username });
        } catch (e) { console.error('create user failed:', (e as Error).message); reply('bad', 'try again in a moment'); }
      });
    });
    socket.on('verifyLogin', async (data: unknown) => {
      const d = data && typeof data === 'object' ? (data as { username?: unknown; handshake?: unknown }) : {};
      const u = str(d.username, 40), h = str(d.handshake, 64);
      if (!u || !h || !nameBucket.take()) return socket.emit('login-feedback', { res: false });
      try {
        const row = await store.verify(u, h);
        if (!row) return socket.emit('login-feedback', { res: false });
        conn.username = row.username; conn.score = row.score;
        socket.emit('login-feedback', { res: true, score: row.score, username: row.username, handshake: row.handshake });
      } catch { socket.emit('login-feedback', { res: false }); }
    });

    // --- joining ---
    const leave = () => { if (conn.room) { const r = conn.room, s = conn.seat; r.leaveSeat(s); } };
    const joined = (r: ReturnType<Rooms['mainRoom']> | null, ack: unknown) => {
      const done = (o: object) => { if (typeof ack === 'function') ack(o); };
      if (!r) return done({ ok: false, error: 'no such game' });
      const res = r.join(conn);
      if (res.ok && conn.username) startedPlaying(conn.username);
      done(res.ok ? { ok: true, code: r.code, kind: r.kind } : { ok: false, error: res.error });
    };
    socket.on('play', (data: unknown, ack: unknown) => {
      const done = (o: object) => { if (typeof ack === 'function') ack(o); };
      if (!conn.username) return done({ ok: false, error: 'pick a name first' });
      const d = data && typeof data === 'object' ? (data as { mode?: unknown; code?: unknown }) : {};
      const code = d.mode === 'code' ? str(d.code, 16) : null;
      const target = d.mode === 'main' ? 'main' : d.mode === 'create' ? 'create' : d.mode === 'code' ? 'code' : null;
      if (!target) return done({ ok: false, error: 'bad request' });
      if (conn.room) { if (target === 'main' && conn.room.kind === 'main') return done({ ok: true, code: conn.room.code, kind: 'main' }); leave(); }
      if (target === 'main') return joined(rooms.mainRoom(), ack);
      if (target === 'create') return joined(rooms.createPrivate(), ack);
      return joined(code && /^[a-z0-9]{3,16}$/.test(code) ? rooms.privateRoom(code) : null, ack);
    });
    socket.on('resume', (data: unknown, ack: unknown) => {
      const done = (o: object) => { if (typeof ack === 'function') ack(o); };
      const t = data && typeof data === 'object' ? str((data as { token?: unknown }).token, 64) : null;
      const hit = t ? rooms.find(t) : null;
      if (!hit || !conn.username) return done({ ok: false });
      const s = hit.room.seats[hit.seat];
      if (!s || s.username !== conn.username) return done({ ok: false });
      if (conn.room && conn.room !== hit.room) leave();
      done({ ok: hit.room.resume(conn, hit.seat), code: hit.room.code });
    });
    socket.on('leaveRoom', () => leave());

    // --- the only thing a client may send into a game: taps ---
    socket.on('tap', (d: unknown) => {
      if (!conn.room || !d || typeof d !== 'object') return;
      const { x, y, n } = d as { x?: unknown; y?: unknown; n?: unknown };
      if (!isFiniteNum(x) || !isFiniteNum(y)) return;
      const seq = isFiniteNum(n) ? Math.max(0, Math.min(0x7fffffff, Math.floor(n))) : 0;
      conn.room.tap(conn.seat, Math.min(ARENAS.tall.w, Math.max(0, x)), Math.min(ARENAS.tall.h, Math.max(0, y)), seq);
    });
    socket.on('settings', (d: unknown) => { if (conn.room) conn.room.setSettings(conn.seat, d); });
    socket.on('addBot', () => { const r = conn.room; if (r && r.kind === 'private' && conn.seat === r.hostSeat && r.canChangeSettings() && r.bots().length < 3) r.addBot(); });
    socket.on('removeBot', () => {
      const r = conn.room; if (!r || r.kind !== 'private' || conn.seat !== r.hostSeat || !r.canChangeSettings()) return;
      const b = r.bots()[0]; if (b) { r.removeSeat(b.seat, true); r.broadcastState(); }
    });
    socket.on('chat', (d: unknown) => {
      if (!conn.room || !d || typeof d !== 'object') return;
      const m = cleanChat((d as { msg?: unknown }).msg, CHAT_MAX); if (m) conn.room.chat(conn.seat, m);
    });
    socket.on('break', (d: unknown) => {
      if (typeof d !== 'boolean' || !conn.room || conn.seat < 0 || !breakBucket.take()) return;
      conn.room.setBreak(conn.seat, d);
    });
    socket.on('recentWinners', async (d: unknown) => {
      const w = d && typeof d === 'object' ? (d as { window?: unknown }).window : null;
      if (typeof w !== 'string' || !(WIN_WINDOWS as readonly string[]).includes(w) || !winBucket.take()) return;
      try { socket.emit('recentWinners', { window: w, rows: listed(await rooms.recentWinners(w as WinWindow)) }); } catch { /* ignore */ }
    });
    socket.on('requestTopPlayers', async () => { try { socket.emit('sentTopPlayers', { topPlayers: listed(await store.top()), force: true }); } catch { /* ignore */ } });
    socket.on('requestHighScores', () => { void sendScores(socket); });
    socket.on('banner', () => socket.emit('banner', { text: BANNERS[Math.floor(Math.random() * BANNERS.length)] }));

    socket.on('disconnect', () => { if (conn.room) conn.room.disconnected(conn); });
  });

  await new Promise<void>((res) => srv.listen(opts.port ?? 5000, opts.host, res));
  const port = (srv.address() as { port: number }).port;
  return {
    port, io, rooms, store, http: srv,
    async close() { rooms.stop(); await new Promise<void>((r) => { io.close(() => r()); }); srv.closeAllConnections?.(); await store.close(); },
  };
}

