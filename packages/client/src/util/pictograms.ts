import * as THREE from 'three';

/**
 * Screen-printed enamel signage for machines (refs: bigwalk_jun26_08, gif_10, research evidence 05/06/20).
 * Everything is drawn as strokes and shapes, never words, so instructions stay diegetic and language-free.
 */

type Ctx = CanvasRenderingContext2D;

export type Pictogram =
  | 'hold-dome'
  | 'doors-close'
  | 'doors-reset'
  | 'submit'
  | 'gear-fit'
  | 'key-cuts'
  | 'map'
  | 'soundproof'
  | 'walkie-off'
  | 'lookout'
  | 'microphone'
  | 'speaker'
  | `triangles-${number}`
  | `dots-${number}`;

const cache = new Map<string, THREE.CanvasTexture>();

function plate(c: Ctx, s: number, bg: string, ink: string) {
  c.fillStyle = bg;
  c.fillRect(0, 0, s, s);
  // Worn enamel: faint speckle and an inset border line.
  for (let i = 0; i < 260; i++) {
    c.fillStyle = `rgba(255,255,255,${0.02 + ((i * 37) % 11) * 0.004})`;
    c.fillRect((i * 97) % s, (i * 53) % s, 2, 2);
  }
  c.strokeStyle = ink;
  c.globalAlpha = 0.85;
  c.lineWidth = s * 0.025;
  c.strokeRect(s * 0.05, s * 0.05, s * 0.9, s * 0.9);
  c.globalAlpha = 1;
}

function arrow(c: Ctx, x0: number, y0: number, x1: number, y1: number, w: number) {
  const a = Math.atan2(y1 - y0, x1 - x0),
    h = w * 2.6;
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1 - Math.cos(a) * h * 0.6, y1 - Math.sin(a) * h * 0.6);
  c.stroke();
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x1 - Math.cos(a - 0.5) * h, y1 - Math.sin(a - 0.5) * h);
  c.lineTo(x1 - Math.cos(a + 0.5) * h, y1 - Math.sin(a + 0.5) * h);
  c.closePath();
  c.fill();
}

function triangle(c: Ctx, cx: number, cy: number, r: number) {
  c.beginPath();
  c.moveTo(cx, cy - r);
  c.lineTo(cx + r * 0.95, cy + r * 0.7);
  c.lineTo(cx - r * 0.95, cy + r * 0.7);
  c.closePath();
  c.fill();
}

/** Arrange n marks (dots or triangles) like dice pips so 1..5 read at a glance. */
export function pipLayout(n: number): Array<[number, number]> {
  const L: Record<number, Array<[number, number]>> = {
    1: [[0.5, 0.5]],
    2: [
      [0.3, 0.5],
      [0.7, 0.5],
    ],
    3: [
      [0.5, 0.3],
      [0.28, 0.68],
      [0.72, 0.68],
    ],
    4: [
      [0.3, 0.3],
      [0.7, 0.3],
      [0.3, 0.7],
      [0.7, 0.7],
    ],
    5: [
      [0.27, 0.27],
      [0.73, 0.27],
      [0.5, 0.5],
      [0.27, 0.73],
      [0.73, 0.73],
    ],
  };
  return L[Math.max(1, Math.min(5, n))];
}

function draw(c: Ctx, s: number, kind: Pictogram, ink: string) {
  c.fillStyle = ink;
  c.strokeStyle = ink;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const w = s * 0.045;
  if (kind.startsWith('triangles-') || kind.startsWith('dots-')) {
    const n = Number(kind.split('-')[1]);
    for (const [u, v] of pipLayout(n)) {
      if (kind.startsWith('dots-')) {
        c.beginPath();
        c.arc(u * s, v * s, s * 0.085, 0, Math.PI * 2);
        c.fill();
      } else triangle(c, u * s, v * s, s * (n > 3 ? 0.11 : 0.14));
    }
    return;
  }
  switch (kind) {
    case 'lookout': {
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(s * 0.14, s * 0.39);
      c.quadraticCurveTo(s * 0.5, -s * 0.04, s * 0.86, s * 0.39);
      c.quadraticCurveTo(s * 0.5, s * 0.82, s * 0.14, s * 0.39);
      c.stroke();
      c.beginPath();
      c.arc(s * 0.5, s * 0.39, s * 0.12, 0, Math.PI * 2);
      c.fill();
      arrow(c, s * 0.5, s * 0.62, s * 0.5, s * 0.88, w);
      break;
    }
    case 'microphone': {
      c.lineWidth = w * 1.1;
      c.beginPath();
      c.roundRect(s * 0.38, s * 0.15, s * 0.24, s * 0.43, s * 0.12);
      c.fill();
      c.beginPath();
      c.arc(s * 0.5, s * 0.46, s * 0.24, 0, Math.PI);
      c.moveTo(s * 0.5, s * 0.7);
      c.lineTo(s * 0.5, s * 0.84);
      c.moveTo(s * 0.35, s * 0.84);
      c.lineTo(s * 0.65, s * 0.84);
      c.stroke();
      break;
    }
    case 'speaker': {
      c.fillRect(s * 0.17, s * 0.39, s * 0.17, s * 0.22);
      c.beginPath();
      c.moveTo(s * 0.29, s * 0.39);
      c.lineTo(s * 0.51, s * 0.2);
      c.lineTo(s * 0.51, s * 0.8);
      c.lineTo(s * 0.29, s * 0.61);
      c.fill();
      c.lineWidth = w;
      for (const radius of [0.16, 0.29]) {
        c.beginPath();
        c.arc(s * 0.53, s * 0.5, s * radius, -0.85, 0.85);
        c.stroke();
      }
      break;
    }
    case 'hold-dome': {
      // Glass dome lifted off a pot, held open by a hand on a button.
      c.lineWidth = w;
      c.beginPath();
      c.arc(s * 0.5, s * 0.42, s * 0.2, Math.PI, 0);
      c.closePath();
      c.stroke();
      arrow(c, s * 0.5, s * 0.36, s * 0.5, s * 0.12, w * 0.8);
      c.fillRect(s * 0.33, s * 0.5, s * 0.34, s * 0.07);
      // Hand pressing a mushroom button.
      c.beginPath();
      c.ellipse(s * 0.5, s * 0.83, s * 0.12, s * 0.05, 0, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(s * 0.5, s * 0.7, s * 0.07, 0, Math.PI * 2);
      c.fill();
      c.lineWidth = w * 0.8;
      c.beginPath();
      c.moveTo(s * 0.5, s * 0.66);
      c.lineTo(s * 0.5, s * 0.58);
      c.stroke();
      return;
    }
    case 'doors-close': {
      c.lineWidth = w * 0.8;
      for (const x of [0.12, 0.56]) c.strokeRect(s * x, s * 0.2, s * 0.32, s * 0.62);
      arrow(c, s * 0.08, s * 0.5, s * 0.4, s * 0.5, w * 0.7);
      arrow(c, s * 0.92, s * 0.5, s * 0.6, s * 0.5, w * 0.7);
      return;
    }
    case 'doors-reset': {
      c.lineWidth = w;
      c.beginPath();
      c.arc(s * 0.5, s * 0.5, s * 0.26, -Math.PI * 0.35, Math.PI * 1.35);
      c.stroke();
      const a = -Math.PI * 0.35;
      triangle(c, s * 0.5 + Math.cos(a) * s * 0.26, s * 0.5 + Math.sin(a) * s * 0.26 + s * 0.02, s * 0.08);
      for (let i = 0; i < 5; i++) c.fillRect(s * (0.3 + i * 0.09), s * 0.47, s * 0.05, s * 0.06);
      return;
    }
    case 'submit': {
      c.lineWidth = w * 0.7;
      for (let i = 0; i < 5; i++) c.strokeRect(s * (0.12 + i * 0.155), s * 0.58, s * 0.12, s * 0.16);
      c.lineWidth = w * 1.4;
      c.beginPath();
      c.moveTo(s * 0.3, s * 0.33);
      c.lineTo(s * 0.44, s * 0.46);
      c.lineTo(s * 0.72, s * 0.16);
      c.stroke();
      arrow(c, s * 0.5, s * 0.78, s * 0.5, s * 0.94, w * 0.6);
      return;
    }
    case 'gear-fit': {
      // A backpack and a hip belt being fitted by a second pair of hands.
      c.lineWidth = w * 0.8;
      c.beginPath();
      c.roundRect(s * 0.3, s * 0.18, s * 0.4, s * 0.46, s * 0.08);
      c.stroke();
      c.strokeRect(s * 0.38, s * 0.36, s * 0.24, s * 0.12);
      c.beginPath();
      c.ellipse(s * 0.5, s * 0.78, s * 0.3, s * 0.08, 0, 0, Math.PI * 2);
      c.stroke();
      for (const x of [0.14, 0.86]) {
        c.beginPath();
        c.arc(s * x, s * 0.45, s * 0.07, 0, Math.PI * 2);
        c.fill();
      }
      arrow(c, s * 0.17, s * 0.55, s * 0.28, s * 0.42, w * 0.55);
      arrow(c, s * 0.83, s * 0.55, s * 0.72, s * 0.42, w * 0.55);
      return;
    }
    case 'key-cuts': {
      c.lineWidth = w;
      c.beginPath();
      c.arc(s * 0.24, s * 0.5, s * 0.12, 0, Math.PI * 2);
      c.stroke();
      c.fillRect(s * 0.34, s * 0.45, s * 0.52, s * 0.1);
      for (let i = 0; i < 5; i++) c.fillRect(s * (0.44 + i * 0.085), s * 0.55, s * 0.05, s * (0.06 + (i % 2) * 0.06));
      for (let i = 0; i < 5; i++) {
        c.beginPath();
        c.arc(s * (0.3 + i * 0.1), s * 0.82, s * 0.03, 0, Math.PI * 2);
        c.fill();
      }
      return;
    }
    case 'map': {
      c.lineWidth = w * 0.8;
      c.beginPath();
      c.moveTo(s * 0.14, s * 0.24);
      c.lineTo(s * 0.38, s * 0.18);
      c.lineTo(s * 0.62, s * 0.26);
      c.lineTo(s * 0.86, s * 0.2);
      c.lineTo(s * 0.86, s * 0.78);
      c.lineTo(s * 0.62, s * 0.84);
      c.lineTo(s * 0.38, s * 0.76);
      c.lineTo(s * 0.14, s * 0.82);
      c.closePath();
      c.stroke();
      c.beginPath();
      c.moveTo(s * 0.38, s * 0.18);
      c.lineTo(s * 0.38, s * 0.76);
      c.moveTo(s * 0.62, s * 0.26);
      c.lineTo(s * 0.62, s * 0.84);
      c.stroke();
      c.beginPath();
      c.ellipse(s * 0.5, s * 0.52, s * 0.18, s * 0.12, -0.3, 0, Math.PI * 2);
      c.fill();
      return;
    }
    case 'soundproof':
    case 'walkie-off': {
      c.lineWidth = w;
      if (kind === 'soundproof') {
        c.beginPath();
        c.moveTo(s * 0.22, s * 0.42);
        c.lineTo(s * 0.34, s * 0.42);
        c.lineTo(s * 0.5, s * 0.28);
        c.lineTo(s * 0.5, s * 0.72);
        c.lineTo(s * 0.34, s * 0.58);
        c.lineTo(s * 0.22, s * 0.58);
        c.closePath();
        c.fill();
        for (const r of [0.12, 0.2]) {
          c.beginPath();
          c.arc(s * 0.52, s * 0.5, s * r, -0.7, 0.7);
          c.stroke();
        }
      } else {
        c.strokeRect(s * 0.38, s * 0.3, s * 0.24, s * 0.46);
        c.beginPath();
        c.moveTo(s * 0.56, s * 0.3);
        c.lineTo(s * 0.56, s * 0.14);
        c.stroke();
      }
      c.lineWidth = w * 1.2;
      c.beginPath();
      c.moveTo(s * 0.16, s * 0.16);
      c.lineTo(s * 0.84, s * 0.84);
      c.stroke();
      return;
    }
  }
}

/** Cached enamel plate texture. */
export function pictogramTexture(kind: Pictogram, bg = '#1d2a33', ink = '#f3ead2'): THREE.CanvasTexture {
  const key = `${kind}|${bg}|${ink}`;
  let tex = cache.get(key);
  if (tex) return tex;
  const s = 256;
  const canvas = Object.assign(document.createElement('canvas'), { width: s, height: s });
  const c = canvas.getContext('2d')!;
  plate(c, s, bg, ink);
  draw(c, s, kind, ink);
  tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cache.set(key, tex);
  return tex;
}
