import { ARENAS, Orient } from '../../../shared/engine/config';
import { HOLD_RATE } from '../../../shared/protocol';

/** Screen geometry for the chosen layout. Wide: 1920x1080 canvas, 1920x900 arena at 92% in the red frame.
 *  Tall (phone upright): 1080x1920 canvas, 1085x1585 arena at 92%, top strip for the HUD, share bars below. */
export interface Geo { orient: Orient; tall: boolean; CW: number; CH: number; ax: number; ay: number; s: number; aw: number; ah: number; bw: number; bh: number; minFont: number }
export const geo: Geo = { orient: 'wide', tall: false, CW: 1920, CH: 1080, ax: 77, ay: 120, s: 0.92, aw: 1920, ah: 900, bw: 1766.4, bh: 828, minFont: 0 };
export function setGeo(o: Orient) {
  const a = ARENAS[o], s = 0.92, bw = a.w * s, bh = a.h * s;
  const tall = o === 'tall';
  Object.assign(geo, { orient: o, tall, CW: tall ? 1080 : 1920, CH: tall ? 1920 : 1080, s, aw: a.w, ah: a.h, bw, bh, minFont: tall ? 38 : 0 });
  geo.ax = tall ? (1080 - bw) / 2 : 77; geo.ay = tall ? 150 : 120;
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** A way of playing: a cursor you move and a grow button. */
export interface Source {
  id: string; label: string; short: string;
  x: number; y: number;
  hold: boolean; pending: boolean; // pending = press+release happened between two ticks
  pressed: boolean; // new press this frame (edge)
  start: boolean; // dedicated "start" button (gamepad Start)
  update(dt: number): void;
  queue?: { x: number; y: number; held?: boolean }[]; // pointer taps waiting to be fed one per tick (several fingers never drop a tap)
  qHeld?: boolean;
}
function base(id: string, label: string, short: string): Source {
  return { id, label, short, x: geo.aw / 2, y: geo.ah / 2, hold: false, pending: false, pressed: false, start: false, update() {} };
}

export class Input {
  sources: Source[] = [];
  mouse = base('mouse', 'MOUSE / TOUCH', 'MOUSE');
  kbA = base('kbA', 'WASD + SPACE', 'WASD');
  kbB = base('kbB', 'ARROWS + ENTER', 'ARROWS');
  pads = new Map<number, Source>();
  keys = new Set<string>();
  keyEdges: string[] = []; // key presses this frame (for menus)
  pointerSeen = false; touch = false; down = new Set<number>(); clicks: { x: number; y: number }[] = [];
  private padPrev = new Map<number, boolean[]>();

  constructor(private canvas: HTMLCanvasElement) {
    const toCanvas = (e: PointerEvent | MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * geo.CW, y: ((e.clientY - r.top) / r.height) * geo.CH };
    };
    const toArena = (p: { x: number; y: number }) => ({ x: clamp((p.x - geo.ax) / geo.s, 0, geo.aw), y: clamp((p.y - geo.ay) / geo.s, 0, geo.ah) });
    const move = (e: PointerEvent) => { const p = toCanvas(e), a = toArena(p); this.mouse.x = a.x; this.mouse.y = a.y; this.pointerSeen = true; this.touch = e.pointerType === 'touch'; this.cx = p.x; this.cy = p.y; };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', (e) => {
      move(e); canvas.setPointerCapture?.(e.pointerId); e.preventDefault();
      this.down.add(e.pointerId);
      this.mouse.hold = true; this.mouse.pending = true; this.mouse.pressed = true;
      this.heldFor = 0; // a new press starts its own rhythm
      const p = toCanvas(e); this.clicks.push(p);
      const q = this.mouse.queue!; if (q.length < 64) q.push(toArena(p));
    });
    const up = (e: PointerEvent) => { this.down.delete(e.pointerId); this.mouse.hold = this.down.size > 0; e.preventDefault(); };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const t of ['touchstart', 'touchmove', 'touchend']) canvas.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    for (const t of ['gesturestart', 'gesturechange', 'gestureend', 'selectstart', 'dragstart']) document.addEventListener(t, (e) => e.preventDefault());
    canvas.style.touchAction = 'none';
    this.mouse.queue = [];

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)) return; // typing in a name or chat box is not a game key
      if (['Space', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code); this.keyEdges.push(e.code);
      if (e.code === 'Space') { this.kbA.hold = true; this.kbA.pending = true; this.kbA.pressed = true; }
      if (e.code === 'Enter') { this.kbB.hold = true; this.kbB.pending = true; this.kbB.pressed = true; }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.kbA.hold = false;
      if (e.code === 'Enter') this.kbB.hold = false;
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.kbA.hold = this.kbB.hold = this.mouse.hold = false; this.down.clear(); });
    this.sources = [this.mouse, this.kbA, this.kbB];
    const k = (s: Source, up: string, dn: string, lf: string, rt: string) => {
      s.update = (dt) => {
        const dx = (this.keys.has(rt) ? 1 : 0) - (this.keys.has(lf) ? 1 : 0), dy = (this.keys.has(dn) ? 1 : 0) - (this.keys.has(up) ? 1 : 0);
        const n = dx && dy ? 0.7071 : 1, sp = 950;
        s.x = clamp(s.x + dx * n * sp * dt, 0, geo.aw); s.y = clamp(s.y + dy * n * sp * dt, 0, geo.ah);
      };
    };
    k(this.kbA, 'KeyW', 'KeyS', 'KeyA', 'KeyD'); k(this.kbB, 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight');
  }
  cx = 960; cy = 540; // raw canvas pointer position (menus)

  /** poll gamepads; call once per tick */
  poll(dt: number) {
    this.kbA.update(dt); this.kbB.update(dt);
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      let s = this.pads.get(gp.index);
      if (!s) {
        s = base('pad' + gp.index, `GAMEPAD ${gp.index + 1}`, 'PAD ' + (gp.index + 1));
        this.pads.set(gp.index, s); this.padPrev.set(gp.index, []);
      }
      const prev = this.padPrev.get(gp.index)!;
      const btn = gp.buttons.map((b) => b.pressed);
      const anyFace = [0, 1, 2, 3, 4, 5, 6, 7].some((i) => btn[i]);
      const wasFace = [0, 1, 2, 3, 4, 5, 6, 7].some((i) => prev[i]);
      s.pressed = anyFace && !wasFace; s.hold = anyFace; if (s.pressed) s.pending = true;
      s.start = !!btn[9] && !prev[9];
      let ax = gp.axes[0] ?? 0, ay = gp.axes[1] ?? 0;
      const m = Math.hypot(ax, ay);
      if (m < 0.18) { ax = ay = 0; } else { const k = (Math.min(1, m) - 0.18) / 0.82; const f = (k * k * 0.6 + k * 0.4) / m; ax *= f; ay *= f; }
      if (btn[14]) ax = -1; if (btn[15]) ax = 1; if (btn[12]) ay = -1; if (btn[13]) ay = 1;
      s.x = clamp(s.x + ax * 1250 * dt, 0, geo.aw); s.y = clamp(s.y + ay * 1250 * dt, 0, geo.ah);
      this.padPrev.set(gp.index, btn);
    }
    for (const [i, s] of this.pads) { const gp = pads[i]; if (!gp || !gp.connected) { this.pads.delete(i); void s; } }
  }
  all(): Source[] { return [...this.sources, ...this.pads.values()]; }
  /** value to feed the engine this tick (latches very short taps) */
  take(s: Source, classic = false): { x: number; y: number; hold: boolean } {
    if (classic && s.queue) { // classic: one tap per tick, press tick then release tick, in the order the fingers landed
      if (s.qHeld) { s.qHeld = false; s.pending = false; return { x: s.x, y: s.y, hold: false }; }
      const t = s.queue.shift();
      if (t) { s.x = t.x; s.y = t.y; s.qHeld = true; s.pending = false; return { x: t.x, y: t.y, hold: true }; }
      s.pending = false; return { x: s.x, y: s.y, hold: false };
    }
    const hold = s.hold || s.pending; s.pending = false; return { x: s.x, y: s.y, hold };
  }
  private heldFor = 0;
  /** hold to shoot: while a finger or button stays down, another circle every 1/HOLD_RATE s where it is now. Call once per tick during play. */
  repeat(dt: number) {
    const m = this.mouse; if (!m.hold) { this.heldFor = 0; return; }
    this.heldFor += dt; if (this.heldFor < 1 / HOLD_RATE) return;
    this.heldFor -= 1 / HOLD_RATE;
    const j = () => (Math.random() - 0.5) * 8; // the exact same spot twice in a row does nothing, so a still finger wobbles a hair
    m.queue!.push({ x: clamp(m.x + j(), 0, geo.aw), y: clamp(m.y + j(), 0, geo.ah), held: true });
  }
  flush() { if (this.mouse.queue) this.mouse.queue.length = 0; this.mouse.qHeld = false; }
  endFrame() { this.keyEdges.length = 0; this.clicks.length = 0; for (const s of this.all()) { s.pressed = false; s.start = false; } }
}
