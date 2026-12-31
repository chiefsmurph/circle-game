// Colours: the original game's six (orange, green, blue, red, yellow, purple), brightened a touch for black, plus pink and cyan.
export const COLORS = ['#ffa51f', '#17a317', '#2f55ff', '#ff2b2b', '#ffe81a', '#a62bd1', '#ff8ad4', '#22d3ee'];
export const NAMES = ['ORANGE', 'GREEN', 'BLUE', 'RED', 'YELLOW', 'PURPLE', 'PINK', 'CYAN'];
export const LOGO = { blue: '#1f3dff', green: '#0b8f0b', orange: '#ffa51f' };

/** Symbol per player (colour-blind help): ring, triangle, square, diamond, plus, star, hexagon, cross */
export function symbolPath(ctx: CanvasRenderingContext2D, i: number, x: number, y: number, s: number): void {
  ctx.beginPath();
  const poly = (n: number, rot: number, inner = 1) => {
    for (let k = 0; k < n; k++) {
      const a = rot + (k / n) * Math.PI * 2, rr = k % 2 && inner !== 1 ? s * inner : s;
      k ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
  };
  switch (i % 8) {
    case 0: ctx.arc(x, y, s * 0.85, 0, Math.PI * 2); break;
    case 1: poly(3, -Math.PI / 2); break;
    case 2: ctx.rect(x - s * 0.8, y - s * 0.8, s * 1.6, s * 1.6); break;
    case 3: poly(4, -Math.PI / 2); break;
    case 4: ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s); break;
    case 5: poly(10, -Math.PI / 2, 0.45); break;
    case 6: poly(6, 0); break;
    case 7: ctx.moveTo(x - s * 0.8, y - s * 0.8); ctx.lineTo(x + s * 0.8, y + s * 0.8); ctx.moveTo(x + s * 0.8, y - s * 0.8); ctx.lineTo(x - s * 0.8, y + s * 0.8); break;
  }
}
export function drawSymbol(ctx: CanvasRenderingContext2D, i: number, x: number, y: number, s: number, color: string, lw = 4): void {
  symbolPath(ctx, i, x, y, s);
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}
export function mix(hex: string, k: number): string { // k=0 black, 1 = colour
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${Math.round(((n >> 16) & 255) * k)},${Math.round(((n >> 8) & 255) * k)},${Math.round((n & 255) * k)})`;
}
