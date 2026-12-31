import { describe, expect, it } from 'vitest';
import { Sim } from '../client/src/app/sim';
import { ARENAS, TICK_RATE } from '../shared/engine/config';
import { Client, sleep, startServer, until } from './helpers';
import type { RoundEnd, RoundStart, TapEvent } from '../shared/protocol';

// A real server, two real socket clients; one of them sees everything 120 +- 40 ms late and replays with Sim, like the browser does.
describe('replay under network delay (real server)', () => {
  it('the delayed client ends every round with exactly the server counts', async () => {
    const gs = await startServer({ roundSecondsOverride: 4, countMs: 200, lobbyMs: 200, revealMs: 300, matchEndMs: 600 });
    const a = new Client(gs), b = new Client(gs); await a.register(); await b.register();
    const { code } = await a.create(); await b.joinCode(code);
    // a second listener on b's socket with artificial delay
    let rs: RoundStart | null = null, sim: Sim | null = null; let last = 0; const diffs: number[] = []; let rounds = 0;
    const later = (fn: () => void) => { const at = Math.max(last, Date.now() + 120 + (Math.random() * 2 - 1) * 40); last = at; setTimeout(fn, at - Date.now()); };
    b.s.on('roundStart', (r: RoundStart) => later(() => { rs = r; sim = new Sim(r); }));
    b.s.on('taps', (e: TapEvent[]) => later(() => { sim?.add(e); }));
    b.s.on('roundEnd', (re: RoundEnd) => later(() => { if (!sim || !rs) return; sim.advance(rs.roundTicks); diffs.push(re.counts.slice(0, rs.n).reduce((acc, c, i) => acc + Math.abs(c - sim!.game.counts[i]), 0)); rounds++; }));
    // frame loop: the sim runs ~7 ticks behind the server clock
    const frame = setInterval(() => { if (sim && rs) sim.advance(Math.max(0, Math.floor((Date.now() - rs.goAt) / (1000 / TICK_RATE)) - 8)); }, 16);
    const ar = ARENAS.tall; let n = 0;
    while (rounds < 4 && a.matchEnds.length === 0) {
      for (const c of [a, b]) c.tap(Math.random() * ar.w, Math.random() * ar.h, ++n);
      await sleep(110);
    }
    await sleep(600); clearInterval(frame);
    expect(rounds).toBeGreaterThanOrEqual(3);
    expect(diffs).toEqual(diffs.map(() => 0));
    a.close(); b.close(); await gs.close();
  });
});
