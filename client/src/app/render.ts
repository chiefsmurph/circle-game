import { Game } from '../../../shared/engine/game';
import { Fx } from './fx';
import { geo } from './input';
import { COLORS, drawSymbol, LOGO } from './palette';

export const FONT = '"Courier Prime","Courier New",Courier,monospace';
export const YELLOW = '#ffff00';

export interface Cursor { i: number; x: number; y: number; hold: boolean; bot: boolean; kind: 'cross' | 'dot' }
export interface Images { asfalt: HTMLImageElement; frame: HTMLImageElement }

export class Renderer {
  ctx: CanvasRenderingContext2D;
  terr = document.createElement('canvas'); tctx: CanvasRenderingContext2D;
  bg = document.createElement('canvas'); board = document.createElement('canvas');
  painted = 0;
  imgs: Images;
  constructor(public canvas: HTMLCanvasElement, imgs: Images) {
    this.imgs = imgs;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.tctx = this.terr.getContext('2d')!;
    this.setLayout();
  }
  /** (re)build everything that depends on the board shape: canvas size, frame, board texture, saved circles. Only between games. */
  setLayout() {
    const { canvas, imgs } = this, { CW, CH, aw, ah, bw: BOARD_W, bh: BOARD_H } = geo;
    canvas.width = CW; canvas.height = CH;
    this.terr.width = aw; this.terr.height = ah;
    this.bg.width = CW; this.bg.height = CH; this.board.width = BOARD_W; this.board.height = BOARD_H;
    // frame: deep red woven pattern over the original page colour (rgb(100,0,0.5))
    const f = this.bg.getContext('2d')!;
    f.fillStyle = 'rgb(100,0,1)'; f.fillRect(0, 0, CW, CH);
    f.fillStyle = f.createPattern(imgs.frame, 'repeat')!; f.fillRect(0, 0, CW, CH);
    // board: black with the speckled texture
    const b = this.board.getContext('2d')!;
    b.fillStyle = '#000'; b.fillRect(0, 0, BOARD_W, BOARD_H);
    const tw = imgs.asfalt.width * 1.4, th = imgs.asfalt.height * 1.4;
    for (let y = 0; y < BOARD_H; y += th) for (let x = 0; x < BOARD_W; x += tw) b.drawImage(imgs.asfalt, x, y, tw, th);
    this.clearTerr();
  }
  clearTerr() { this.tctx.clearRect(0, 0, geo.aw, geo.ah); this.painted = 0; }
  private paintCircle(c: { owner: number; x: number; y: number; r: number }) {
    const t = this.tctx; // flat, solid, opaque; resting circles never glow
    t.beginPath(); t.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    t.fillStyle = COLORS[c.owner]; t.fill(); t.lineWidth = 2; t.strokeStyle = 'rgba(0,0,0,0.28)'; t.stroke();
    drawSymbol(t, c.owner, c.x, c.y, Math.min(14, c.r * 0.17), 'rgba(255,255,255,0.55)', 3);
  }
  /** Paint finished circles onto the saved territory canvas once (never redrawn). Classic circles are
   *  drawn live while they swell, then saved once they stop (or when time is up, at the size they reached). */
  sync(g: Game) {
    if (g.placed.length < this.painted) this.clearTerr();
    const delay = g.mode === 'classic' && !g.over ? g.fillTicks : 0;
    while (this.painted < g.placed.length && g.tick - g.placed[this.painted].tick >= delay) this.paintCircle(g.placed[this.painted++]);
  }
  begin(sx = 0, sy = 0) {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.bg, 0, 0);
    c.translate(sx, sy);
  }
  drawBoard() {
    const c = this.ctx, { ax: ARENA_X, ay: ARENA_Y, bw: BOARD_W, bh: BOARD_H } = geo; c.save();
    c.shadowColor = 'rgba(0,0,0,0.65)'; c.shadowBlur = 36; c.fillStyle = '#000'; c.fillRect(ARENA_X, ARENA_Y, BOARD_W, BOARD_H);
    c.restore(); c.drawImage(this.board, ARENA_X, ARENA_Y);
    c.strokeStyle = '#000'; c.lineWidth = 6; c.strokeRect(ARENA_X - 3, ARENA_Y - 3, BOARD_W + 6, BOARD_H + 6);
  }
  dimBoard(a: number) { this.ctx.fillStyle = `rgba(0,0,0,${a})`; this.ctx.fillRect(geo.ax, geo.ay, geo.bw, geo.bh); }

  drawArena(g: Game, fx: Fx, cursors: Cursor[], time: number, showTerr = true) {
    const c = this.ctx;
    this.drawBoard();
    c.save(); c.beginPath(); c.rect(geo.ax, geo.ay, geo.bw, geo.bh); c.clip();
    c.translate(geo.ax, geo.ay); c.scale(geo.s, geo.s);
    if (showTerr) c.drawImage(this.terr, 0, 0);
    // classic: circles still swelling like balloons, oldest first so newer ones stay on top
    for (let i = this.painted; i < g.placed.length; i++) {
      const pc = g.placed[i]; if (pc.r < 1) continue;
      c.beginPath(); c.arc(pc.x, pc.y, pc.r, 0, 7); c.fillStyle = COLORS[pc.owner]; c.fill();
      c.lineWidth = 2; c.strokeStyle = 'rgba(0,0,0,0.28)'; c.stroke();
      drawSymbol(c, pc.owner, pc.x, pc.y, Math.min(14, pc.r * 0.17), 'rgba(255,255,255,0.55)', 3);
    }
    // grow mode: circle being held
    for (let p = 0; p < g.n; p++) {
      const gr = g.growing[p]; if (!gr) continue;
      const col = COLORS[p];
      c.save();
      c.setLineDash([10, 14]); c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 2; c.beginPath(); c.arc(gr.x, gr.y, g.maxR, 0, 7); c.stroke(); c.setLineDash([]);
      c.beginPath(); c.arc(gr.x, gr.y, gr.r, 0, 7); c.globalAlpha = 0.85; c.fillStyle = col; c.fill(); c.globalAlpha = 1;
      c.shadowColor = col; c.shadowBlur = 24; c.strokeStyle = '#fff'; c.lineWidth = 4; c.stroke();
      c.restore();
    }
    c.save(); c.globalCompositeOperation = 'lighter';
    for (const r of fx.rings) { c.globalAlpha = Math.max(0, r.life / r.max) * 0.8; c.strokeStyle = r.color; c.lineWidth = r.w * (r.life / r.max + 0.2); c.beginPath(); c.arc(r.x, r.y, Math.max(1, r.r), 0, 7); c.stroke(); }
    for (const p of fx.particles) { c.globalAlpha = Math.max(0, p.life / p.max); c.fillStyle = p.color; c.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size); }
    c.restore();
    for (const cu of cursors) this.cursor(cu, time);
    for (const f of fx.floaters) { c.globalAlpha = Math.min(1, f.life / f.max * 1.5); this.text(f.text, f.x, f.y, 44, f.color, 'center', 18); c.globalAlpha = 1; }
    c.restore();
  }
  cursor(cu: Cursor, time: number) {
    const c = this.ctx, col = COLORS[cu.i];
    c.save(); c.translate(cu.x, cu.y); c.globalAlpha = cu.bot ? 0.7 : 1;
    if (cu.kind === 'dot') { // mouse / touch: a plain pointer in the player's colour
      c.beginPath(); c.arc(0, 0, 9, 0, 7); c.fillStyle = col; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke(); c.restore(); return;
    }
    const rr = cu.hold ? 13 : 17 + Math.sin(time * 6 + cu.i) * 1.5;
    c.strokeStyle = '#000'; c.lineWidth = 7; c.beginPath(); c.arc(0, 0, rr, 0, 7); c.stroke();
    c.strokeStyle = col; c.lineWidth = 4; c.beginPath(); c.arc(0, 0, rr, 0, 7); c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.beginPath(); for (const [a, b] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) { c.moveTo(a * (rr + 3), b * (rr + 3)); c.lineTo(a * (rr + 11), b * (rr + 11)); } c.stroke();
    drawSymbol(c, cu.i, 0, 0, 6, '#fff', 3);
    c.restore();
  }

  // ---------- text and pills ----------
  text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center', glow = 0, weight = 700) {
    size = Math.max(size, geo.minFont); // phone: never below ~12 CSS px
    const c = this.ctx; c.font = `${weight} ${size}px ${FONT}`; c.textAlign = align; c.textBaseline = 'middle';
    c.save(); c.fillStyle = color;
    if (glow) { c.shadowColor = color; c.shadowBlur = glow; c.globalAlpha *= 0.7; c.fillText(s, x, y); c.shadowBlur = 0; c.globalAlpha /= 0.7; }
    c.fillText(s, x, y); c.restore();
  }
  rrect(x: number, y: number, w: number, h: number, r: number) { const c = this.ctx; c.beginPath(); c.roundRect(x, y, w, h, r); }
  /** white pill, black typewriter text; selected / hovered = yellow (as in the original) */
  pill(x: number, y: number, w: number, h: number, label: string, selected: boolean, hot: boolean, size = 36, sub = '') {
    const c = this.ctx; c.save();
    this.rrect(x, y, w, h, h / 2); c.fillStyle = selected || hot ? YELLOW : '#fff'; c.fill();
    c.lineWidth = 2; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.stroke(); c.restore();
    this.text(label, x + w / 2, y + h / 2 - (sub ? size * 0.28 : 0), size, '#000', 'center');
    if (sub) this.text(sub, x + w / 2, y + h / 2 + size * 0.62, Math.max(16, size * 0.42), '#333', 'center', 0, 400);
  }
  /** the original logo: three flat circles (blue, green, orange on top) with CIRCLE above and BATTLE below in white typewriter */
  logo(cx: number, cy: number, k = 1) {
    const c = this.ctx; c.save(); c.translate(cx, cy); c.scale(k, k);
    const disc = (x: number, y: number, r: number, col: string) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = col; c.fill(); };
    disc(-95, -25, 125, LOGO.blue); disc(55, 55, 135, LOGO.green); disc(55, -60, 75, LOGO.orange);
    this.text('CIRCLE', 0, -135, 118, '#fff', 'center', 0, 700);
    this.text('BATTLE', 0, 150, 108, '#fff', 'center', 0, 700);
    c.restore();
  }
  vignette(strength: number) {
    if (strength <= 0) return;
    const { CW, CH } = geo, c = this.ctx, m = Math.min(CW, CH) * (geo.tall ? 0.9 : CH / Math.min(CW, CH)); const g = c.createRadialGradient(CW / 2, CH / 2, m * 0.5, CW / 2, CH / 2, m * 1.0);
    g.addColorStop(0, 'rgba(255,40,40,0)'); g.addColorStop(1, `rgba(255,40,40,${0.5 * strength})`);
    c.fillStyle = g; c.fillRect(0, 0, CW, CH);
  }

  /** Top strip (round, mode, big seconds) and bottom strip (live share bars, one column per player). */
  hud(g: Game, shown: number[], round: number, wins: number[], modeLabel: string, muted: boolean, flash = false) {
    if (geo.tall) return this.hudTall(g, shown, round, wins, modeLabel, muted);
    const { ax: ARENA_X, bw: BOARD_W, CW } = geo;
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
    const left = Math.max(0, g.roundTicks - g.tick) / 60;
    const crit = left <= 5 && !g.over;
    this.rrect(ARENA_X, 28, 420, 64, 14); c.fillStyle = 'rgba(0,0,0,0.7)'; c.fill();
    this.text(`ROUND ${round} / 5`, ARENA_X + 24, 60, 32, '#fff', 'left');
    this.text(modeLabel + (muted ? '  MUTED' : ''), CW / 2, 60, 26, '#fff', 'center', 0, 700);
    // big seconds, top right
    const sec = crit ? left.toFixed(1) : String(Math.ceil(left));
    const pulse = crit ? 1 + 0.14 * Math.pow(Math.max(0, 1 - (left % 1)), 3) : 1;
    const bw = 190; this.rrect(ARENA_X + BOARD_W - bw, 14, bw, 92, 16); c.fillStyle = 'rgba(0,0,0,0.78)'; c.fill();
    c.save(); c.translate(ARENA_X + BOARD_W - bw / 2, 62); c.scale(pulse, pulse);
    this.text(sec, 0, 0, crit ? 78 : 84, crit ? '#ff3b3b' : '#fff', 'center', crit ? 34 : 0); c.restore();
    // bottom bars
    const n = g.n, x0 = ARENA_X, areaW = BOARD_W, y = 962, colW = areaW / n;
    this.rrect(x0, y - 8, areaW, 112, 14); c.fillStyle = 'rgba(0,0,0,0.72)'; c.fill();
    const mx = Math.max(...shown, 0.2) * 1.12;
    let lead = -1, lb = 0; for (let i = 0; i < n; i++) if (g.counts[i] > lb) { lb = g.counts[i]; lead = i; }
    for (let i = 0; i < n; i++) {
      const x = x0 + 16 + i * colW, w = colW - 24, col = COLORS[i], isLead = i === lead;
      c.beginPath(); c.arc(x + 16, y + 24, 16, 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, x + 16, y + 24, 7, 'rgba(255,255,255,0.8)', 3);
      this.text(`${(shown[i] * 100).toFixed(1)}%`, x + 44, y + 24, Math.min(36, colW / 6), '#fff', 'left');
      for (let k = 0; k < wins[i]; k++) { c.beginPath(); c.arc(x + w - 10 - k * 22, y + 24, 7, 0, 7); c.fillStyle = col; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); }
      this.rrect(x, y + 52, w, 24, 12); c.fillStyle = 'rgba(255,255,255,0.14)'; c.fill();
      const bwid = Math.max(0, Math.min(1, shown[i] / mx)) * w;
      if (bwid > 2) { c.save(); this.rrect(x, y + 52, Math.max(bwid, 24), 24, 12); if (isLead) { c.shadowColor = col; c.shadowBlur = 22; } c.fillStyle = col; c.fill(); c.restore(); }
    }
    void flash;
  }

  /** Phone layout: small round label top left, big seconds top right, share bars under the board (two rows above 4 players). */
  hudTall(g: Game, shown: number[], round: number, wins: number[], modeLabel: string, muted: boolean) {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
    const { ax, bw, ay, bh } = geo;
    const left = Math.max(0, g.roundTicks - g.tick) / 60, crit = left <= 5 && !g.over;
    this.rrect(ax, 34, 330, 76, 16); c.fillStyle = 'rgba(0,0,0,0.7)'; c.fill();
    this.text(`ROUND ${round}/5`, ax + 24, 72, 40, '#fff', 'left');
    this.text(modeLabel + (muted ? ' MUTED' : ''), ax + 330 + (bw - 330 - 210) / 2, 72, 38, '#fff', 'center', 0, 700);
    const sec = crit ? left.toFixed(1) : String(Math.ceil(left));
    const pulse = crit ? 1 + 0.14 * Math.pow(Math.max(0, 1 - (left % 1)), 3) : 1, w = 210;
    this.rrect(ax + bw - w, 14, w, 118, 20); c.fillStyle = 'rgba(0,0,0,0.78)'; c.fill();
    c.save(); c.translate(ax + bw - w / 2, 75); c.scale(pulse, pulse);
    this.text(sec, 0, 0, crit ? 84 : 96, crit ? '#ff3b3b' : '#fff', 'center', crit ? 34 : 0); c.restore();
    const n = g.n, rows = n > 4 ? 2 : 1, cols = Math.ceil(n / rows), y0 = ay + bh + 26, rowH = 120, colW = bw / cols;
    this.rrect(ax, y0 - 8, bw, rows * rowH + 6, 16); c.fillStyle = 'rgba(0,0,0,0.72)'; c.fill();
    const mx = Math.max(...shown, 0.2) * 1.12;
    let lead = -1, lb = 0; for (let i = 0; i < n; i++) if (g.counts[i] > lb) { lb = g.counts[i]; lead = i; }
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols), k = i % cols, x = ax + 14 + k * colW, y = y0 + r * rowH, w2 = colW - 24, col = COLORS[i];
      c.beginPath(); c.arc(x + 18, y + 24, 18, 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, x + 18, y + 24, 8, 'rgba(255,255,255,0.8)', 3);
      this.text(`${(shown[i] * 100).toFixed(1)}%`, x + 46, y + 24, 38, '#fff', 'left');
      for (let q = 0; q < wins[i]; q++) { c.beginPath(); c.arc(x + w2 - 10 - q * 24, y + 24, 8, 0, 7); c.fillStyle = col; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); }
      this.rrect(x, y + 60, w2, 30, 15); c.fillStyle = 'rgba(255,255,255,0.14)'; c.fill();
      const bwid = Math.max(0, Math.min(1, shown[i] / mx)) * w2;
      if (bwid > 2) { c.save(); this.rrect(x, y + 60, Math.max(bwid, 30), 30, 15); if (i === lead) { c.shadowColor = col; c.shadowBlur = 22; } c.fillStyle = col; c.fill(); c.restore(); }
    }
  }

  /** a line of text that may be smaller than the phone minimum: shrinks to fit maxW and cuts with ".." if still too long */
  fitText(s: string, x: number, y: number, size: number, maxW: number, color: string, align: CanvasTextAlign = 'left', weight = 700) {
    const c = this.ctx; c.save(); c.textAlign = align; c.textBaseline = 'middle'; c.fillStyle = color;
    let sz = size; c.font = `${weight} ${sz}px ${FONT}`;
    while (c.measureText(s).width > maxW && sz > 18) { sz -= 2; c.font = `${weight} ${sz}px ${FONT}`; }
    while (s.length > 3 && c.measureText(s).width > maxW) s = s.slice(0, -1);
    c.fillText(s, x, y); c.restore();
  }

  /** Online phone/computer layout (always the tall board): same strips as hudTall but with player names and only the players in this round. */
  hudOnline(g: Game, shown: number[], round: number, wins: number[], names: string[], active: number[], muted: boolean, specs: [string, string][], left: number, best = 5) {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0);
    const { ax, bw, ay, bh } = geo;
    const crit = left <= 5 && left > 0;
    const mw = 150, x1 = ax + bw - 210 - mw - 16; // room for the clock and the round mute button
    let x0s = ax;
    if (best > 1) { this.rrect(ax, 24, 230, 98, 16); c.fillStyle = 'rgba(0,0,0,0.7)'; c.fill(); this.fitText(`ROUND ${round}/${best}`, ax + 115, 74, 38, 200, '#fff', 'center'); x0s = ax + 242; }
    // this round's settings: the word, and under it what it means (John 1/1/2027)
    this.rrect(x0s, 24, x1 - x0s, 98, 16); c.fillStyle = 'rgba(0,0,0,0.7)'; c.fill();
    const cw = (x1 - x0s) / specs.length;
    specs.forEach(([value, what], i) => { const x = x0s + cw * (i + 0.5); this.fitText(value, x, 60, 42, cw - 16, '#fff', 'center'); this.fitText(what, x, 98, 27, cw - 12, '#ffe81a', 'center'); });
    const sec = crit ? left.toFixed(1) : String(Math.ceil(left));
    const pulse = crit ? 1 + 0.14 * Math.pow(Math.max(0, 1 - (left % 1)), 3) : 1, w = 210;
    this.rrect(ax + bw - w - mw, 14, w, 118, 20); c.fillStyle = 'rgba(0,0,0,0.78)'; c.fill();
    c.save(); c.translate(ax + bw - w / 2 - mw, 75); c.scale(pulse, pulse);
    this.text(sec, 0, 0, crit ? 84 : 96, crit ? '#ff3b3b' : '#fff', 'center', crit ? 34 : 0); c.restore();
    const n = active.length, rows = n > 3 ? 2 : 1, cols = Math.ceil(n / rows), y0 = ay + bh + 26, rowH = 118, colW = bw / cols;
    this.rrect(ax, y0 - 8, bw, rows * rowH + 6, 16); c.fillStyle = 'rgba(0,0,0,0.72)'; c.fill();
    const mx = Math.max(...active.map((i) => shown[i] ?? 0), 0.2) * 1.12;
    let lead = -1, lb = 0; for (const i of active) if (g.counts[i] > lb) { lb = g.counts[i]; lead = i; }
    active.forEach((i, k) => {
      const r = Math.floor(k / cols), q = k % cols, x = ax + 14 + q * colW, y = y0 + r * rowH, w2 = colW - 24, col = COLORS[i];
      c.beginPath(); c.arc(x + 16, y + 20, 16, 0, 7); c.fillStyle = col; c.fill(); drawSymbol(c, i, x + 16, y + 20, 7, 'rgba(255,255,255,0.8)', 3);
      const dots = wins[i] ?? 0;
      this.fitText(names[i] || '', x + 42, y + 20, 32, w2 - 42 - dots * 24 - 4, '#fff');
      for (let k2 = 0; k2 < dots; k2++) { c.beginPath(); c.arc(x + w2 - 10 - k2 * 24, y + 20, 8, 0, 7); c.fillStyle = col; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(); }
      this.text(`${((shown[i] ?? 0) * 100).toFixed(1)}%`, x, y + 72, 38, '#fff', 'left');
      const bx = x + 142, bwid0 = w2 - 142;
      this.rrect(bx, y + 58, bwid0, 28, 14); c.fillStyle = 'rgba(255,255,255,0.14)'; c.fill();
      const bwid = Math.max(0, Math.min(1, (shown[i] ?? 0) / mx)) * bwid0;
      if (bwid > 2) { c.save(); this.rrect(bx, y + 58, Math.max(bwid, 28), 28, 14); if (i === lead) { c.shadowColor = col; c.shadowBlur = 22; } c.fillStyle = col; c.fill(); c.restore(); }
    });
  }
}
