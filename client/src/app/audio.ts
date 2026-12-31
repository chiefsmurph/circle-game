
// Music: John's old tracks (public/audio). Effects: synthesized with WebAudio, no sample files.
import type { Speed } from '../../../shared/engine/config';
import { roundSong } from './song';
export class Audio_ {
  ctx: AudioContext | null = null; master!: GainNode; muted = false;
  lobby = new Audio('audio/lobby.mp3'); round = new Audio('audio/round.mp3');
  voices = new Map<number, { o: OscillatorNode; g: GainNode; o2: OscillatorNode }>();
  onMute: (() => void)[] = [];
  constructor() {
    try { this.muted = localStorage.getItem('cc.muted') === '1'; } catch { /* private mode */ }
    this.lobby.muted = this.round.muted = this.muted;
    this.lobby.loop = true; this.lobby.volume = 0.35; this.round.volume = 0.55;
  }
  init() {
    if (this.ctx) { void this.ctx.resume(); return; }
    this.ctx = new AudioContext(); this.master = this.ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.9; this.master.connect(this.ctx.destination);
  }
  toggleMute() { this.muted = !this.muted; this.lobby.muted = this.round.muted = this.muted; if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    try { localStorage.setItem('cc.muted', this.muted ? '1' : '0'); } catch { /* private mode */ }
    this.onMute.forEach((f) => f()); return this.muted; }
  /** round: the song's ending always lands when time runs out, and it plays faster in faster games (John 12/31) */
  music(which: 'lobby' | 'round' | 'none', seconds = 15, speed: Speed = 'medium') {
    if (which !== 'lobby') this.lobby.pause();
    if (which !== 'round') { this.round.pause(); }
    if (which === 'lobby') void this.lobby.play().catch(() => {});
    if (which === 'round') { const r = roundSong(seconds, speed); this.round.playbackRate = r.rate; this.round.currentTime = r.from; void this.round.play().catch(() => {}); }
  }
  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
    if (!this.ctx) return; const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  private noise(dur: number, vol: number, freq = 1500) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    const buf = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * dur), this.ctx.sampleRate); const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = this.ctx.createBufferSource(); s.buffer = buf; const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq;
    const g = this.ctx.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(this.master); s.start(t);
  }
  /** pitch rises with radius: ~ 2 octaves from start to full size */
  growStart(p: number) {
    if (!this.ctx || this.voices.size >= 5) return;
    const o = this.ctx.createOscillator(), o2 = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = 'triangle'; o2.type = 'sine'; g.gain.value = 0.0001; g.gain.linearRampToValueAtTime(0.07, this.ctx.currentTime + 0.05);
    o.connect(g); o2.connect(g); g.connect(this.master); o.start(); o2.start();
    this.voices.set(p, { o, o2, g });
  }
  growUpdate(p: number, k: number) {
    const v = this.voices.get(p); if (!v || !this.ctx) return;
    const f = 196 * Math.pow(2, k * 2);
    v.o.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.02); v.o2.frequency.setTargetAtTime(f * 1.5, this.ctx.currentTime, 0.02);
  }
  growStop(p: number) {
    const v = this.voices.get(p); if (!v || !this.ctx) return; this.voices.delete(p);
    v.g.gain.cancelScheduledValues(this.ctx.currentTime); v.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.015);
    v.o.stop(this.ctx.currentTime + 0.1); v.o2.stop(this.ctx.currentTime + 0.1);
  }
  place(k: number) { const f = 196 * Math.pow(2, k * 2); this.tone(f * 2, 0.22, 'sine', 0.16, f); this.tone(70 + 40 * (1 - k), 0.18, 'sine', 0.3 * (0.4 + k), 40); this.noise(0.12, 0.05 + 0.1 * k, 3000); }
  pop() { this.noise(0.35, 0.35, 900); this.tone(300, 0.3, 'sawtooth', 0.12, 60); }
  join() { this.tone(660, 0.1, 'square', 0.08); this.tone(990, 0.14, 'square', 0.08, undefined, 0.07); }
  ui() { this.tone(520, 0.07, 'square', 0.06); }
  beep(high = false) { this.tone(high ? 1040 : 520, high ? 0.45 : 0.16, 'square', 0.1); }
  tick(k: number) { this.tone(300 + 500 * k, 0.05, 'square', 0.05); }
  heart() { this.tone(60, 0.16, 'sine', 0.5, 35); this.tone(60, 0.16, 'sine', 0.35, 35, 0.16); }
  countTick(k: number) { this.tone(400 * Math.pow(2, k * 1.5), 0.04, 'triangle', 0.06); }
  timeUp() { this.tone(220, 0.7, 'sawtooth', 0.12, 110); this.noise(0.3, 0.1, 500); }
  fanfare() { [523, 659, 784, 1046, 1318].forEach((f, i) => { this.tone(f, 0.4, 'triangle', 0.14, undefined, i * 0.1); this.tone(f / 2, 0.4, 'square', 0.04, undefined, i * 0.1); }); }
  win() { [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.1, undefined, i * 0.08)); }
}
