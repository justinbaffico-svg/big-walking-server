import * as THREE from 'three';
import { SHAPES, SYMBOLS, mulberry32 } from '@bigwalk/shared';

/**
 * Hand-painted canvas textures: brush-ink symbols on white foam tablets (ref: bigwalk_jun26_08),
 * dial / lockbox shape plates, wire mesh and corrugated metal.
 */

type Ctx = CanvasRenderingContext2D;

function brush(ctx: Ctx, rand: () => number, pts: Array<[number, number]>, width: number): void {
  // Several jittered passes make a dry-brush ink stroke.
  for (let pass = 0; pass < 4; pass++) {
    ctx.beginPath();
    ctx.lineWidth = width * (0.75 + rand() * 0.4);
    ctx.globalAlpha = pass === 0 ? 1 : 0.55;
    pts.forEach(([x, y], i) => {
      const jx = x + (rand() - 0.5) * width * 0.25;
      const jy = y + (rand() - 0.5) * width * 0.25;
      if (i === 0) ctx.moveTo(jx, jy);
      else ctx.lineTo(jx, jy);
    });
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 24): Array<[number, number]> {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as [number, number];
  });
}

export function drawSymbol(ctx: Ctx, name: string, size: number, seed = 1, color = '#121212'): void {
  const rand = mulberry32(seed * 7919 + name.length);
  const s = size;
  const c = s / 2;
  const w = s * 0.075;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (name) {
    case 'starburst':
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2;
        brush(ctx, rand, [[c + Math.cos(a) * s * 0.06, c + Math.sin(a) * s * 0.06], [c + Math.cos(a) * s * 0.34, c + Math.sin(a) * s * 0.34]], w * 0.8);
      }
      break;
    case 'clover':
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        brush(ctx, rand, arc(c + Math.cos(a) * s * 0.15, c + Math.sin(a) * s * 0.15, s * 0.13, 0, Math.PI * 2), w * 0.8);
      }
      brush(ctx, rand, [[c, c], [c + s * 0.05, c + s * 0.38]], w * 0.7);
      break;
    case 'spiral': {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < 70; i++) {
        const a = i * 0.27;
        const r = s * 0.02 + i * s * 0.0047;
        pts.push([c + Math.cos(a) * r, c + Math.sin(a) * r]);
      }
      brush(ctx, rand, pts, w * 0.7);
      break;
    }
    case 'slash':
      brush(ctx, rand, [[c - s * 0.25, c + s * 0.32], [c + s * 0.22, c - s * 0.32]], w * 1.1);
      brush(ctx, rand, [[c + s * 0.05, c - s * 0.05], [c + s * 0.28, c + s * 0.05]], w * 0.8);
      break;
    case 'triangle':
      brush(ctx, rand, [[c, c - s * 0.32], [c + s * 0.32, c + s * 0.26], [c - s * 0.32, c + s * 0.26], [c, c - s * 0.32]], w);
      break;
    case 'wave':
      for (const dy of [-0.11, 0.11]) {
        const pts: Array<[number, number]> = [];
        for (let i = 0; i <= 24; i++) {
          const x = c - s * 0.34 + (i / 24) * s * 0.68;
          pts.push([x, c + dy * s + Math.sin((i / 24) * Math.PI * 3) * s * 0.07]);
        }
        brush(ctx, rand, pts, w * 0.85);
      }
      break;
    case 'dots':
      for (const dy of [-0.24, 0, 0.24]) {
        ctx.beginPath();
        ctx.arc(c + (rand() - 0.5) * s * 0.03, c + dy * s, s * 0.065, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'squiggle': {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        pts.push([c + Math.sin(t * Math.PI * 2.2) * s * 0.2, c - s * 0.32 + t * s * 0.64]);
      }
      brush(ctx, rand, pts, w * 0.9);
      break;
    }
    case 'circle':
      brush(ctx, rand, arc(c, c, s * 0.28, 0, Math.PI * 2, 40), w);
      break;
    case 'square':
      brush(ctx, rand, [[c - s * 0.27, c - s * 0.27], [c + s * 0.27, c - s * 0.27], [c + s * 0.27, c + s * 0.27], [c - s * 0.27, c + s * 0.27], [c - s * 0.27, c - s * 0.27]], w);
      break;
  }
}

export function paper(ctx: Ctx, size: number, seed: number, base = '#f4f1e8'): void {
  const rand = mulberry32(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(120,110,90,${rand() * 0.06})`;
    ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 6, 2 + rand() * 6);
  }
  // Ragged foam edge
  ctx.strokeStyle = 'rgba(160,150,130,0.5)';
  ctx.lineWidth = size * 0.02;
  ctx.strokeRect(size * 0.02, size * 0.02, size * 0.96, size * 0.96);
}

const cache = new Map<string, THREE.CanvasTexture>();

export function canvasTexture(key: string, size: number, draw: (ctx: Ctx) => void): THREE.CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cache.set(key, tex);
  return tex;
}

export function symbolTexture(symbol: number): THREE.CanvasTexture {
  const name = SYMBOLS[symbol] ?? 'starburst';
  return canvasTexture(`sym:${symbol}`, 256, (ctx) => {
    paper(ctx, 256, symbol + 3);
    drawSymbol(ctx, name, 256, symbol + 1);
  });
}

export function shapeTexture(shape: number, bg = '#f4f1e8', ink = '#121212'): THREE.CanvasTexture {
  return canvasTexture(`shape:${shape}:${bg}:${ink}`, 256, (ctx) => {
    paper(ctx, 256, shape + 40, bg);
    drawSymbol(ctx, SHAPES[shape] ?? 'circle', 256, shape + 11, ink);
  });
}

/** Black wire-mesh (ref: bigwalk_jun26_08), alpha-tested. */
export function meshTexture(): THREE.CanvasTexture {
  const t = canvasTexture('wiremesh', 128, (ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(14,14,16,0.95)';
    ctx.lineWidth = 7;
    for (let i = 0; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 64, 0);
      ctx.lineTo(i * 64 + 3, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * 64);
      ctx.lineTo(128, i * 64 + 3);
      ctx.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Cork board texture for the pegboard. */
export function corkTexture(): THREE.CanvasTexture {
  return canvasTexture('cork', 256, (ctx) => {
    const rand = mulberry32(99);
    ctx.fillStyle = '#b07a46';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1800; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(90,55,25,0.35)' : 'rgba(220,170,110,0.3)';
      ctx.fillRect(rand() * 256, rand() * 256, 1 + rand() * 3, 1 + rand() * 3);
    }
  });
}

/** Reference board: the four target symbols at their cells (observer side of puzzle 01). */
export function referenceBoardTexture(targets: Array<{ symbol: number; cell: number }>): THREE.CanvasTexture {
  const key = `ref:${targets.map((t) => `${t.symbol}@${t.cell}`).join(',')}`;
  return canvasTexture(key, 512, (ctx) => {
    paper(ctx, 512, 77, '#e9e2d0');
    ctx.strokeStyle = 'rgba(40,40,40,0.55)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= 4; i++) {
      ctx.beginPath();
      ctx.moveTo(16 + i * 120, 16);
      ctx.lineTo(16 + i * 120, 496);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(16, 16 + i * 120);
      ctx.lineTo(496, 16 + i * 120);
      ctx.stroke();
    }
    for (const t of targets) {
      const row = Math.floor(t.cell / 4);
      const col = t.cell % 4;
      ctx.save();
      ctx.translate(16 + col * 120 + 6, 16 + row * 120 + 6);
      drawSymbol(ctx, SYMBOLS[t.symbol], 108, t.symbol + 1, '#7a1414');
      ctx.restore();
    }
  });
}

/** Corrugated metal bump texture used as a roughness/normal-ish detail. */
export function corrugationTexture(): THREE.CanvasTexture {
  const t = canvasTexture('corrugate', 64, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, '#5a5a5a');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(1, '#5a5a5a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Red-and-white checkerboard tiles with grout and a little wear (ref: gif_11). */
export function checkerTexture(): THREE.CanvasTexture {
  const t = canvasTexture('checker', 512, (ctx) => {
    const rand = mulberry32(5);
    const n = 8;
    const c = 512 / n;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = (i + j) % 2 ? '#f2eee6' : '#c8191e';
        ctx.fillRect(i * c, j * c, c, c);
        for (let k = 0; k < 40; k++) {
          ctx.fillStyle = `rgba(${(i + j) % 2 ? '120,110,100' : '60,0,0'},${rand() * 0.08})`;
          ctx.fillRect(i * c + rand() * c, j * c + rand() * c, 2 + rand() * 5, 2 + rand() * 5);
        }
      }
    }
    ctx.strokeStyle = 'rgba(70,60,55,0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= n; i++) {
      ctx.beginPath();
      ctx.moveTo(i * c, 0);
      ctx.lineTo(i * c, 512);
      ctx.moveTo(0, i * c);
      ctx.lineTo(512, i * c);
      ctx.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Analog station clock face (12 ticks, no numerals). */
export function clockFaceTexture(): THREE.CanvasTexture {
  return canvasTexture('clockface', 256, (ctx) => {
    ctx.fillStyle = '#f6f3ea';
    ctx.beginPath();
    ctx.arc(128, 128, 126, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1b1c1f';
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      const big = i % 5 === 0;
      ctx.lineWidth = big ? 9 : 3;
      ctx.beginPath();
      ctx.moveTo(128 + Math.sin(a) * (big ? 92 : 104), 128 - Math.cos(a) * (big ? 92 : 104));
      ctx.lineTo(128 + Math.sin(a) * 116, 128 - Math.cos(a) * 116);
      ctx.stroke();
    }
    // The 12-second fuse sector, painted red from the top.
    ctx.fillStyle = 'rgba(200,35,30,0.22)';
    ctx.beginPath();
    ctx.moveTo(128, 128);
    ctx.arc(128, 128, 88, -Math.PI / 2, -Math.PI / 2 + (12 / 60) * Math.PI * 2);
    ctx.fill();
  });
}

/** Brush-ink stick-figure pictograms for the Puzzle 09 diagram cabinet. */
export function poseTexture(pose: string): THREE.CanvasTexture {
  return canvasTexture(`pose:${pose}`, 256, (ctx) => {
    paper(ctx, 256, pose.length * 13, '#efe6cf');
    const rand = mulberry32(pose.length * 31 + 7);
    ctx.strokeStyle = '#1a1612';
    ctx.lineCap = 'round';
    const w = 13;
    const head = (x: number, y: number, r = 20) => brush(ctx, rand, arc(x, y, r, 0, Math.PI * 2, 24), w * 0.8);
    const line = (pts: Array<[number, number]>) => brush(ctx, rand, pts, w);
    switch (pose) {
      case 'arms':
        head(128, 62);
        line([[128, 84], [128, 160]]);
        line([[128, 160], [104, 222]]);
        line([[128, 160], [152, 222]]);
        line([[128, 110], [86, 104], [80, 52]]);
        line([[128, 110], [170, 104], [176, 52]]);
        break;
      case 'sit':
        head(128, 70);
        line([[128, 92], [128, 168]]);
        line([[128, 168], [76, 186], [128, 206], [180, 186], [128, 168]]);
        line([[128, 118], [96, 150], [104, 176]]);
        line([[128, 118], [160, 150], [152, 176]]);
        break;
      case 'point':
        head(140, 70);
        line([[140, 92], [140, 168]]);
        line([[140, 168], [118, 228]]);
        line([[140, 168], [162, 228]]);
        line([[140, 112], [64, 104]]);
        line([[64, 104], [40, 104]]);
        line([[140, 112], [168, 150]]);
        ctx.fillStyle = '#c8231e';
        ctx.beginPath();
        ctx.arc(30, 104, 9, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'left':
        head(128,62);line([[128,84],[128,160]]);line([[128,160],[104,222]]);line([[128,160],[152,222]]);line([[128,110],[86,104],[80,52]]);line([[128,110],[170,156]]);break;
      case 'stack':
        head(128, 34, 15);
        line([[128, 50], [128, 92]]);
        line([[128, 92], [116, 122]]);
        line([[128, 92], [140, 122]]);
        line([[128, 64], [104, 44]]);
        line([[128, 64], [152, 44]]);
        head(128, 140, 15);
        line([[128, 156], [128, 196]]);
        line([[128, 196], [112, 236]]);
        line([[128, 196], [144, 236]]);
        line([[128, 166], [112, 126]]);
        line([[128, 166], [144, 126]]);
        break;
      case 'three': {
        // A big hand holding up three fingers.
        line([[92, 230], [92, 140], [164, 140], [164, 230]]);
        line([[100, 140], [100, 46]]);
        line([[128, 140], [128, 36]]);
        line([[156, 140], [156, 50]]);
        line([[92, 170], [62, 132]]);
        break;
      }
    }
  });
}

// ------------------------------------------------------------------ Glean signage

export const GLEAN_BLUE = '#3d4ef2';

export const GLEAN_SLOGANS = [
  'Find anything at work. Even a missing gourd.',
  'Lost the drawbridge key? Ask Glean.',
  "Your company's knowledge. One search box.",
  'Welcome to the main island! Glean HQ this way',
  'Stop asking "where\'s that doc?"',
  'Now indexing: 16 puzzles, 1 lighthouse, 0 excuses.',
  'Glean Assistant knows which lockbox. (Probably.)',
  'नमस्ते! Glean HQ — demos daily, chai always',
  'AI that actually knows your work.',
];

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Our own toy "glean" wordmark: a rounded tile with a sparkle plus lowercase type. */
export function drawGleanMark(ctx: Ctx, x: number, y: number, size: number, ink = '#ffffff', tile = '#ffffff', tileInk = GLEAN_BLUE): void {
  ctx.fillStyle = tile;
  roundRect(ctx, x, y, size, size, size * 0.26);
  ctx.fill();
  // Four-point sparkle
  const cx = x + size / 2;
  const cy = y + size / 2;
  const r = size * 0.34;
  ctx.fillStyle = tileInk;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? r * 0.32 : r;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.font = `800 ${size * 0.95}px "Avenir Next", "Helvetica Neue", Arial, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText('glean', x + size * 1.22, cy + size * 0.04);
}

function wrapText(ctx: Ctx, text: string, maxW: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

/** Landscape billboard (6 x 3.2 m). */
export function gleanBillboardTexture(slogan: number): THREE.CanvasTexture {
  return canvasTexture(`glean-bb:${slogan}`, 1024, (ctx) => {
    const W = 1024;
    const H = 546;
    ctx.clearRect(0, 0, 1024, 1024);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#2b37d9');
    g.addColorStop(1, '#6f7dff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Soft rings
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    for (let i = 0; i < 6; i++) {
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.arc(W * 0.86, H * 0.2, 80 + i * 70, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 64px "Avenir Next", "Helvetica Neue", Arial, sans-serif';
    ctx.textBaseline = 'top';
    const lines = wrapText(ctx, GLEAN_SLOGANS[slogan % GLEAN_SLOGANS.length], W - 120);
    lines.slice(0, 3).forEach((l, i) => ctx.fillText(l, 56, 58 + i * 78));
    if (slogan % GLEAN_SLOGANS.length === 3) {
      // A big arrow pointing the way to HQ.
      ctx.fillStyle = '#f2c318';
      ctx.beginPath();
      ctx.moveTo(60, 400);
      ctx.lineTo(240, 400);
      ctx.lineTo(240, 360);
      ctx.lineTo(320, 430);
      ctx.lineTo(240, 500);
      ctx.lineTo(240, 460);
      ctx.lineTo(60, 460);
      ctx.closePath();
      ctx.fill();
    }
    drawGleanMark(ctx, W - 380, H - 120, 76);
    // The board's bottom strip of the square canvas stays transparent; the mesh UVs only use the top.
  });
}

/** Portrait poster for walls (1 x 1.4 m). */
export function gleanPosterTexture(variant: number): THREE.CanvasTexture {
  const heads = ['Ask Glean.', 'Work, found.', 'Search less. Walk more.', 'Glean Assistant'];
  const subs = ['Every doc, ticket and gourd — one search away.', 'Your whole company, indexed. Even the lighthouse.', 'Demos daily at Glean HQ, main island.', 'Now with shoulder-stack support.'];
  return canvasTexture(`glean-poster:${variant}`, 512, (ctx) => {
    ctx.fillStyle = '#f6f3ec';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = GLEAN_BLUE;
    ctx.fillRect(0, 0, 366, 512);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px "Avenir Next", "Helvetica Neue", Arial, sans-serif';
    ctx.textBaseline = 'top';
    wrapText(ctx, heads[variant % heads.length], 320).forEach((l, i) => ctx.fillText(l, 24, 34 + i * 60));
    ctx.font = '600 24px "Avenir Next", "Helvetica Neue", Arial, sans-serif';
    wrapText(ctx, subs[variant % subs.length], 320).forEach((l, i) => ctx.fillText(l, 24, 250 + i * 32));
    drawGleanMark(ctx, 24, 430, 46);
    // Right margin of the square canvas is unused (poster aspect 1:1.4 maps to 366 px).
  });
}

/** Rooftop / facade sign: white wordmark on indigo, wide format. */
export function gleanSignTexture(sub?: string): THREE.CanvasTexture {
  return canvasTexture(`glean-sign:${sub ?? ''}`, 1024, (ctx) => {
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.fillStyle = GLEAN_BLUE;
    roundRect(ctx, 8, 8, 1008, 240, 60);
    ctx.fill();
    drawGleanMark(ctx, 70, 48, 160);
    if (sub) {
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 44px "Avenir Next", "Helvetica Neue", Arial, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(sub, 70, 300);
    }
  });
}

/** Carved sandstone inscription for the India Gate attic. */
export function inscriptionTexture(text: string): THREE.CanvasTexture {
  return canvasTexture(`inscription:${text}`, 512, (ctx) => {
    ctx.fillStyle = '#c9a37c';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = 'rgba(70,45,25,0.85)';
    ctx.font = '700 96px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 128);
  });
}

/** Seaside count tiles: 0 = triangle, 1 = star (asterisk), 2 = slash. */
export const COUNT_GLYPHS = ['triangle', 'star', 'slash'] as const;
function drawCountGlyph(ctx: Ctx, kind: number, cx: number, cy: number, r: number, ink = '#121212') {
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = r * 0.22;
  ctx.beginPath();
  if (kind === 0) {
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.95, cy + r * 0.75);
    ctx.lineTo(cx - r * 0.95, cy + r * 0.75);
    ctx.closePath();
    ctx.stroke();
  } else if (kind === 1) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI;
      ctx.moveTo(cx - Math.cos(a) * r, cy - Math.sin(a) * r);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    ctx.stroke();
  } else {
    ctx.moveTo(cx - r * 0.55, cy + r * 0.9);
    ctx.lineTo(cx + r * 0.55, cy - r * 0.9);
    ctx.stroke();
  }
}
export function countTileTexture(kind: number): THREE.CanvasTexture {
  return canvasTexture(`count:${kind}`, 256, (ctx) => {
    paper(ctx, 256, kind + 60);
    drawCountGlyph(ctx, kind, 128, 132, 78);
  });
}
/** Wall legend for the seaside houses: each tile glyph next to its value in dots (no numerals). */
export function countLegendTexture(triangle: number): THREE.CanvasTexture {
  return canvasTexture(`count-legend:${triangle}`, 512, (ctx) => {
    paper(ctx, 512, 77, '#efe6cf');
    ctx.fillStyle = '#7a1d14';
    ctx.fillRect(0, 0, 512, 18);
    ctx.fillRect(0, 494, 512, 18);
    [triangle, 5, 1].forEach((value, k) => {
      const y = 92 + k * 160;
      drawCountGlyph(ctx, k, 86, y, 46);
      ctx.fillStyle = '#121212';
      ctx.font = 'bold 64px sans-serif';
      ctx.fillText('=', 150, y + 22);
      // Value as dot pips in rows of five so it can be counted at a glance.
      for (let i = 0; i < value; i++) {
        const col = i % 5,
          row = Math.floor(i / 5);
        ctx.beginPath();
        ctx.arc(232 + col * 52, y - 24 + row * 48, 17, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  });
}
/** Black head silhouettes (round head, snout, shoulders) packed into a lit lamp panel. */
export function headsTexture(count: number, seed: number, bg = '#f4fbff'): THREE.CanvasTexture {
  return canvasTexture(`heads:${count}:${seed}:${bg}`, 128, (ctx) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 128, 128);
    const spots = [
      [64, 66],
      [36, 70],
      [92, 62],
    ];
    for (let i = 0; i < count; i++) {
      const [x, y] = spots[(i + seed) % 3];
      ctx.fillStyle = '#0d0d10';
      ctx.beginPath();
      ctx.arc(x, y - 6, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x + 15, y - 2, 9, 5, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x, y + 34, 26, 18, 0, Math.PI, 0);
      ctx.fill();
    }
  });
}
/** Seven-segment style two-digit LED readout. */
export function digitsTexture(value: number | null, color = '#ff3b2a', bg = '#120d0b'): THREE.CanvasTexture {
  const text = value === null ? '--' : String(Math.max(0, Math.min(99, value))).padStart(2, '0');
  return canvasTexture(`digits:${text}:${color}:${bg}`, 128, (ctx) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 128, 128);
    const seg = (x: number, y: number, w: number, h: number, on: boolean) => {
      ctx.fillStyle = on ? color : 'rgba(255,255,255,0.05)';
      ctx.fillRect(x, y, w, h);
    };
    const MAP: Record<string, number[]> = {
      '0': [1, 1, 1, 0, 1, 1, 1],
      '1': [0, 0, 1, 0, 0, 1, 0],
      '2': [1, 0, 1, 1, 1, 0, 1],
      '3': [1, 0, 1, 1, 0, 1, 1],
      '4': [0, 1, 1, 1, 0, 1, 0],
      '5': [1, 1, 0, 1, 0, 1, 1],
      '6': [1, 1, 0, 1, 1, 1, 1],
      '7': [1, 0, 1, 0, 0, 1, 0],
      '8': [1, 1, 1, 1, 1, 1, 1],
      '9': [1, 1, 1, 1, 0, 1, 1],
      '-': [0, 0, 0, 1, 0, 0, 0],
    };
    [...text].forEach((ch, i) => {
      const s = MAP[ch] ?? MAP['-'];
      const x = 14 + i * 56,
        y = 22,
        w = 42,
        h = 84,
        t = 8;
      seg(x + t, y, w - 2 * t, t, !!s[0]);
      seg(x, y + t, t, h / 2 - t, !!s[1]);
      seg(x + w - t, y + t, t, h / 2 - t, !!s[2]);
      seg(x + t, y + h / 2 - t / 2, w - 2 * t, t, !!s[3]);
      seg(x, y + h / 2, t, h / 2 - t, !!s[4]);
      seg(x + w - t, y + h / 2, t, h / 2 - t, !!s[5]);
      seg(x + t, y + h - t, w - 2 * t, t, !!s[6]);
    });
  });
}
/**
 * 4x4 dot-matrix monitor for the playground kettle room. It is drawn as a map of the floor grid seen
 * from the monitor's own viewer (facing it across the grid): far squares at the top, near squares at
 * the bottom, north on the left. Cell i = row r (north to south) * 4 + column c (west to east); a red
 * tab marks cell 0 here, on the floor and on the button panel.
 */
export function dotGridTexture(lit: number[], on: boolean): THREE.CanvasTexture {
  const key = on ? lit.join('.') : 'off';
  return canvasTexture(`dotgrid:${key}`, 256, (ctx) => {
    ctx.fillStyle = '#07080a';
    ctx.fillRect(0, 0, 256, 256);
    if (!on) return;
    const at = (i: number) => {
      const r = Math.floor(i / 4),
        c = i % 4;
      return [40 + r * 58, 40 + (3 - c) * 58] as const;
    };
    const [dx, dy] = at(0);
    ctx.fillStyle = '#c8261c';
    ctx.fillRect(dx - 34, dy + 14, 22, 22);
    for (let i = 0; i < 16; i++) {
      const [x, y] = at(i);
      ctx.fillStyle = lit.includes(i) ? '#f6fbff' : '#1c2026';
      ctx.beginPath();
      ctx.arc(x, y, 17, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}
