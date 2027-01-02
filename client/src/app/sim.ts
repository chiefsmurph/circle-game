import { createGame, Game, GameEvent, step } from '../../../shared/engine/game';
import type { RoundStart, TapEvent } from '../../../shared/protocol';

const SNAP_EVERY = 30; // ticks between saved copies of the board (a late packet rewinds only to the copy before it)

export function cloneGame(g: Game): Game {
  return {
    ...g, lastTap: g.lastTap.map((t) => (t ? { ...t } : null)), grid: g.grid.slice(), counts: g.counts.slice(), growing: g.growing.map((c) => (c ? { ...c } : null)),
    prevHold: g.prevHold.slice(), locked: g.locked.slice(), placed: g.placed.map((p) => ({ ...p })), top: g.top.slice(), swelling: g.swelling.slice(),
  };
}

/** the board as the server saw it: shared engine + the server's tick-stamped taps */
export class Sim {
  game: Game; byTick = new Map<number, TapEvent[]>(); dirtyFrom = Infinity; rebuilds = 0; snaps: Game[] = [];
  constructor(public rs: RoundStart) { this.game = this.fresh(); }
  private fresh() { return createGame({ players: this.rs.n, mode: 'classic', size: this.rs.size, speed: this.rs.speed, roundTicks: this.rs.roundTicks, orient: 'tall', pace: this.rs.pace }); }
  get dirty() { return this.dirtyFrom !== Infinity; }
  add(evs: TapEvent[]) {
    for (const e of evs) {
      const a = this.byTick.get(e[0]); if (a) { if (a.some((x) => x[1] === e[1])) continue; a.push(e); } else this.byTick.set(e[0], [e]);
      if (e[0] <= this.game.tick) this.dirtyFrom = Math.min(this.dirtyFrom, e[0]);
    }
  }
  private inputs(t: number) {
    const ins = Array.from({ length: this.rs.n }, () => ({ x: 0, y: 0, hold: false }));
    const a = this.byTick.get(t); if (a) for (const e of a) if (e[1] < ins.length) ins[e[1]] = { x: e[2], y: e[3], hold: true };
    return ins;
  }
  private stepOne(onEv?: (e: GameEvent[]) => void) {
    const ev = step(this.game, this.inputs(this.game.tick + 1));
    if (onEv && ev.length) onEv(ev);
    if (this.game.tick % SNAP_EVERY === 0) this.snaps[this.game.tick / SNAP_EVERY] = cloneGame(this.game);
  }
  advance(to: number, onEv?: (e: GameEvent[]) => void) {
    if (this.dirty) { // a packet for a tick we already drew: go back to the last saved board before it and replay (rare; the display runs a little behind the server on purpose)
      const t = this.game.tick; let k = Math.floor((this.dirtyFrom - 1) / SNAP_EVERY);
      while (k > 0 && !this.snaps[k]) k--;
      this.snaps.length = k + 1; this.game = k > 0 && this.snaps[k] ? cloneGame(this.snaps[k]) : this.fresh(); this.dirtyFrom = Infinity; this.rebuilds++;
      while (this.game.tick < t) this.stepOne();
    }
    to = Math.min(to, this.rs.roundTicks);
    while (this.game.tick < to && !this.game.over) this.stepOne(onEv);
  }
}
