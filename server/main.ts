// Entry point bundled into dist/server.cjs (run by `node server.js`).
import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { createGameServer } from './index';
import { hubSend } from './alert';
import { openStore } from './store';

void (async () => {
  let cfg: ConstructorParameters<typeof Pool>[0] | null = null;
  if (process.env.DATABASE_URL) cfg = { connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined };
  else {
    try { const p = path.join(process.cwd(), 'config.js'); if (fs.existsSync(p)) cfg = require(p).pgConfig ?? null; } catch { cfg = null; } // gitignored; see config.example.js
  }
  const store = await openStore(cfg);
  // test knobs only (the browser tests shorten rounds); never set in production
  const n = (k: string) => (process.env[k] ? Number(process.env[k]) : undefined);
  const timings = { roundSecondsOverride: n('CC_ROUND_SECONDS'), lobbyMs: n('CC_LOBBY_MS'), revealMs: n('CC_REVEAL_MS'), matchEndMs: n('CC_MATCHEND_MS'), gameEndMs: n('CC_MATCHEND_MS'), gameRevealMs: n('CC_REVEAL_MS') };
  for (const k of Object.keys(timings) as (keyof typeof timings)[]) if (timings[k] === undefined) delete timings[k];
  let statsKey = process.env.CC_STATS_KEY; try { statsKey ??= fs.readFileSync(path.join(process.cwd(), 'stats-key.txt'), 'utf8').trim(); } catch { /* no key file: no numbers page */ }
  const gs = await createGameServer({ alert: hubSend(), statsKey, port: Number(process.env.PORT) || 5000, store, timings, staticDir: path.join(process.cwd(), 'dist', 'client'), classicDir: path.join(process.cwd(), 'public') });
  console.log(`circle-clash listening on ${gs.port} (store: ${store.kind})`);
  const bye = () => { void gs.close().finally(() => process.exit(0)); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
})();
