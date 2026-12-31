import { GameEvent } from '../../../shared/engine/game';
import { COLORS } from './palette';

export interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
export interface Ring { x: number; y: number; r: number; vr: number; life: number; max: number; color: string; w: number }
export interface Floater { text: string; x: number; y: number; life: number; max: number; color: string }

export class Fx {
  particles: Particle[] = []; rings: Ring[] = []; shake = 0; flash = 0; floaters: Floater[] = [];
  update(dt: number) {
    for (const p of this.particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.97; p.vy *= 0.97; }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const r of this.rings) { r.life -= dt; r.r += r.vr * dt; r.vr *= 0.94; }
    this.rings = this.rings.filter((r) => r.life > 0);
    for (const f of this.floaters) { f.life -= dt; f.y -= 40 * dt; }
    this.floaters = this.floaters.filter((f) => f.life > 0);
    this.shake = Math.max(0, this.shake - dt * 30); this.flash = Math.max(0, this.flash - dt * 3);
  }
  burst(x: number, y: number, color: string, n: number, speed: number, size = 4) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = speed * (0.3 + Math.random() * 0.9);
      const life = 0.35 + Math.random() * 0.6;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, max: life, color, size: size * (0.6 + Math.random()) });
    }
  }
  ring(x: number, y: number, r: number, vr: number, color: string, w = 6, life = 0.55) { this.rings.push({ x, y, r, vr, life, max: life, color, w }); }
  onEvent(e: GameEvent, maxR: number, soft = false) {
    if (e.type === 'place' && soft) return; // classic: the balloon itself is the animation, no burst, ring or shake
    if (e.type === 'place') {
      const k = e.r / maxR, c = COLORS[e.p];
      this.burst(e.x, e.y, c, Math.round(10 + 40 * k), 300 + 500 * k);
      this.ring(e.x, e.y, e.r, 260 + 300 * k, c, 5 + 4 * k);
      this.shake = Math.max(this.shake, 2 + 7 * k);
    } else if (e.type === 'pop') {
      this.burst(e.x, e.y, '#ffffff', 60, 700, 5);
      this.burst(e.x, e.y, COLORS[e.a], 30, 500); this.burst(e.x, e.y, COLORS[e.b], 30, 500);
      this.ring(e.x, e.y, 30, 900, '#ffffff', 8, 0.5);
      this.shake = Math.max(this.shake, 10); this.flash = 0.35;
      this.floaters.push({ text: 'CLASH!', x: e.x, y: e.y - 20, life: 0.9, max: 0.9, color: '#ffffff' });
    }
  }
}
