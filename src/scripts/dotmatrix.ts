/**
 * src/scripts/dotmatrix.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * 星穹档案 · 观测屏点阵
 *   每一帧由时间当场算出来，再画成带暗缝的圆点阵列（不是图片、GIF 或视频）。
 *   画面是这站自己的夜空：银河带、星点闪烁、脉冲星涟漪、巡天扫描，
 *   色温沿用星野的金 / 青 / 紫，不借用任何外部景物。
 *   首页用它铺满视口，不再叠一层 Three.js 星点。
 *   prefers-reduced-motion 时只画一帧。页面隐藏时停掉循环。
 */

export type DotScene = 'night' | 'day' | 'sea' | 'flowers';

interface DotMatrixOptions {
  staticMode: boolean;
  scene?: DotScene;
  statusEl?: HTMLElement | null;
  coordEl?: HTMLElement | null;
  frameEl?: HTMLElement | null;
}

export function sceneIndex(scene: DotScene | undefined): number {
  if (scene === 'day') return 1;
  if (scene === 'sea') return 2;
  if (scene === 'flowers') return 3;
  return 0;
}

export interface DotMatrixHandle {
  dispose: () => void;
}

/** 屏幕上几颗编目星，随天球慢慢转。tint：0 金 / 1 青 / 2 紫白 */
const CATALOG: ReadonlyArray<readonly [number, number, number]> = [
  [-0.92, 0.28, 0],
  [-0.58, 0.5, 1],
  [-0.2, 0.16, 2],
  [0.12, 0.46, 0],
  [0.36, 0.06, 1],
  [-0.46, -0.12, 2],
  [0.22, -0.34, 0],
];

const starX = new Float64Array(CATALOG.length);
const starY = new Float64Array(CATALOG.length);

function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return (v * 255 + 0.5) | 0;
}

function pack(r: number, g: number, b: number): number {
  return (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b);
}

/** 一团慢慢横移的云。几团圆边叠在一起，点阵里能看出白云的外形。 */
function cloud(u: number, v: number, drift: number, y: number, seed: number): number {
  const span = 8;
  let cx = u - drift - seed;
  cx -= span * Math.floor(cx / span + 0.5);
  const dy = v - y;
  const puff = (ox: number, oy: number, rx: number, ry: number) => {
    const a = (cx - ox) / rx;
    const b = (dy - oy) / ry;
    const d = a * a + b * b;
    return d >= 1 ? 0 : 1 - d * d;
  };
  return Math.max(
    puff(0, 0, 0.62, 0.28),
    puff(0.4, 0.02, 0.46, 0.24),
    puff(-0.38, 0.03, 0.4, 0.22),
    puff(0.16, -0.1, 0.34, 0.2),
  );
}

function mix(base: number, target: number, k: number): number {
  const a = k < 0 ? 0 : k > 1 ? 1 : k;
  return base * (1 - a) + target * a;
}

/** 清新白天：明亮的蓝天、清楚的圆白云、一颗暖太阳。 */
function sampleDay(u: number, v: number, ix: number, iy: number, t: number): number {
  const down = (v + 1) * 0.5;
  let r = 0.32 + down * 0.28;
  let g = 0.64 + down * 0.14;
  let b = 0.94 - down * 0.02;
  const su = u - 1.05;
  const sv = v + 0.62;
  const sd = Math.hypot(su, sv);
  if (sd < 0.16) {
    r = 1;
    g = 0.9;
    b = 0.45;
  } else {
    const halo = Math.max(0, 1 - (sd - 0.16) / 0.55);
    r = mix(r, 1, halo * 0.55);
    g = mix(g, 0.92, halo * 0.4);
    b = mix(b, 0.62, halo * 0.2);
  }
  const puff = Math.max(
    cloud(u, v, t * 0.16, -0.55, -1.05),
    cloud(u, v, t * 0.12, -0.18, 0.15),
    cloud(u, v, t * 0.14, 0.22, 1.2),
  );
  if (puff > 0) {
    const shade = Math.max(0, (v - (-0.55)) * 0.15);
    r = mix(r, 1 - shade * 0.08, puff);
    g = mix(g, 1 - shade * 0.06, puff);
    b = mix(b, 1 - shade * 0.02, puff);
  }
  const n = hash2(ix, iy);
  r += (n - 0.5) * 0.02;
  return pack(r, g, b);
}

/** 海面：清楚的海平线，下面是一道道弯着走的浪和浪上的闪光。 */
function sampleSea(u: number, v: number, ix: number, iy: number, t: number): number {
  const horizon = -0.34;
  if (v < horizon) {
    const sky = (horizon - v) / (horizon + 1);
    let r = 0.62 + sky * 0.2;
    let g = 0.82 + sky * 0.08;
    let b = 0.98;
    const sd = Math.hypot(u - 0.2, v + 0.72);
    if (sd < 0.12) {
      r = 1;
      g = 0.93;
      b = 0.55;
    } else {
      const halo = Math.max(0, 1 - (sd - 0.12) / 0.4);
      r = mix(r, 1, halo * 0.45);
      g = mix(g, 0.9, halo * 0.3);
    }
    return pack(r, g, b);
  }
  const depth = (v - horizon) / (1.15 - horizon);
  let r = 0.02 + depth * 0.05;
  let g = 0.34 - depth * 0.12;
  let b = 0.62 - depth * 0.18;
  let foam = 0;
  for (let i = 0; i < 5; i++) {
    const base = horizon + 0.1 + i * 0.24;
    const crestY =
      base +
      Math.sin(u * (1.7 + i * 0.12) + t * (0.7 + i * 0.05)) * 0.055 +
      Math.sin(u * 3.1 - t * 0.85 + i * 1.7) * 0.028;
    const d = Math.abs(v - crestY);
    if (d < 0.045) {
      foam = Math.max(foam, 1 - d / 0.045);
    } else if (v > crestY && v - crestY < 0.1) {
      const face = 1 - (v - crestY) / 0.1;
      g = mix(g, 0.55, face * 0.45);
      b = mix(b, 0.82, face * 0.45);
    }
  }
  r = mix(r, 0.92, foam);
  g = mix(g, 0.98, foam);
  b = mix(b, 1, foam);
  const sparkle =
    foam *
    (hash2(ix, iy + ((t * 8) | 0)) > 0.72 ? 1 : 0) *
    (0.5 + 0.5 * Math.sin(u * 9 + t * 3));
  r = mix(r, 1, sparkle);
  g = mix(g, 1, sparkle);
  b = mix(b, 0.85, sparkle);
  return pack(r, g, b);
}

const FLOWER_X = [1.05, 0.55, -0.15, -1.25, 1.4];
const FLOWER_Y = [-0.15, 0.58, 0.72, 0.48, 0.22];
const FLOWER_N = [6, 5, 7, 5, 6];
const FLOWER_HUE = [0, 1, 2, 3, 0];
const PETAL_R = [1, 1, 0.98, 0.78];
const PETAL_G = [0.42, 0.58, 0.93, 0.46];
const PETAL_B = [0.55, 0.32, 0.9, 0.92];

function ellipse(x: number, y: number, rx: number, ry: number): boolean {
  const a = x / rx;
  const b = y / ry;
  return a * a + b * b <= 1;
}

/** 风里的花：分开的花瓣、花心、绿茎和叶子，再加上飘落的花瓣。 */
function sampleFlowers(u: number, v: number, _ix: number, _iy: number, t: number): number {
  const down = (v + 1) * 0.5;
  let r = 0.9 - down * 0.28;
  let g = 0.94 - down * 0.08;
  let b = 0.86 - down * 0.28;
  r = mix(r, 0.55, down * 0.65);
  g = mix(g, 0.78, down * 0.8);
  b = mix(b, 0.48, down * 0.5);

  for (let i = 0; i < 5; i++) {
    const sway = Math.sin(t * 0.85 + i * 1.4) * 0.05;
    const fx = FLOWER_X[i] + sway;
    const fy = FLOWER_Y[i] + Math.cos(t * 0.6 + i) * 0.02;
    const dx = u - fx;
    const dy = v - fy;
    if (dy > 0.04 && dy < 0.9 && Math.abs(dx) < 0.018) {
      r = 0.18;
      g = 0.52;
      b = 0.2;
    }
    if (dy > 0.12 && dy < 0.28 && ellipse(dx - 0.06, dy - 0.18, 0.07, 0.03)) {
      r = 0.28;
      g = 0.62;
      b = 0.28;
    }
    if (dy > 0.16 && dy < 0.32 && ellipse(dx + 0.06, dy - 0.22, 0.07, 0.03)) {
      r = 0.24;
      g = 0.58;
      b = 0.24;
    }
    if (dx * dx + dy * dy > 0.2) continue;
    const hue = FLOWER_HUE[i];
    const n = FLOWER_N[i];
    const spin = Math.sin(t * 0.5 + i) * 0.15;
    for (let p = 0; p < n; p++) {
      const ang = (p / n) * Math.PI * 2 + spin;
      const px = Math.cos(ang) * 0.1;
      const py = Math.sin(ang) * 0.1;
      const lx = (dx - px) * Math.cos(ang) + (dy - py) * Math.sin(ang);
      const ly = -(dx - px) * Math.sin(ang) + (dy - py) * Math.cos(ang);
      if (ellipse(lx, ly, 0.085, 0.042)) {
        r = PETAL_R[hue];
        g = PETAL_G[hue];
        b = PETAL_B[hue];
      }
    }
    if (dx * dx + dy * dy < 0.0036) {
      r = 0.98;
      g = 0.78;
      b = 0.22;
    }
  }

  for (let i = 0; i < 9; i++) {
    const speed = 0.2 + (i % 3) * 0.07;
    const py = ((i * 0.41 + t * speed) % 2.5) - 1.25;
    const px = ((i * 1.37) % 4.6) - 2.3 + Math.sin(t * 1.3 + i) * 0.1;
    const rot = t * 1.1 + i;
    const dx = u - px;
    const dy = v - py;
    const lx = dx * Math.cos(rot) + dy * Math.sin(rot);
    const ly = -dx * Math.sin(rot) + dy * Math.cos(rot);
    if (ellipse(lx, ly, 0.055, 0.026)) {
      const hue = i % 4;
      r = PETAL_R[hue];
      g = PETAL_G[hue];
      b = PETAL_B[hue];
    }
  }
  return pack(r, g, b);
}

/** 一个点的颜色。u/v 是画面坐标，ix/iy 是格子编号，t 是秒。 */
function sample(u: number, v: number, ix: number, iy: number, t: number, sweep: number, pulse: number): number {
  const ang = t * 0.07;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const x = u * c - v * s;
  const y = u * s + v * c;

  let r = 0.24;
  let g = 0.3;
  let b = 0.5;

  const h = hash2(ix, iy);
  r += (h - 0.5) * 0.02;
  g += (hash2(iy, ix) - 0.5) * 0.02;

  const warp = 0.1 * Math.sin(x * 1.6 + t * 0.22);
  const lane = y - warp;
  const disk = Math.exp(-lane * lane * 5.2);
  const dust = Math.exp(-lane * lane * 62);
  const arm = 0.6 + 0.4 * Math.sin(x * 2.3 + t * 0.42);
  const fil = 0.76 + 0.24 * Math.sin(x * 8.2 - t * 0.65 + y * 2);
  const milky = disk * arm * fil * (1 - 0.58 * dust);
  const fringe = disk * (1 - Math.min(1, milky * 1.15)) * 0.7;

  r += milky * 1.08 + fringe * 0.45;
  g += milky * 0.84 + fringe * 0.3;
  b += milky * 0.46 + fringe * 0.88;

  if (h > 0.975) {
    const ph = hash2(ix + 101, iy - 17) * Math.PI * 2;
    const sp = 0.9 + hash2(iy + 5, ix) * 2.4;
    const tw = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * sp + ph));
    const mag = h > 0.993 ? 1 : 0.42 + ((h - 0.975) / 0.018) * 0.4;
    const k = tw * mag;
    const tint = hash2(ix - 9, iy + 4);
    if (tint < 0.34) {
      r += k * 0.98;
      g += k * 0.84;
      b += k * 0.5;
    } else if (tint < 0.67) {
      r += k * 0.42;
      g += k * 0.88;
      b += k * 0.98;
    } else {
      r += k * 0.78;
      g += k * 0.76;
      b += k * 1;
    }
  }

  for (let i = 0; i < CATALOG.length; i++) {
    const dx = u - starX[i];
    const dy = v - starY[i];
    const d2 = dx * dx + dy * dy;
    if (d2 > 0.018) continue;
    const k = Math.exp(-d2 * 460) * (0.72 + 0.28 * Math.sin(t * 1.8 + i));
    const tint = CATALOG[i][2];
    if (tint === 0) {
      r += k * 1.05;
      g += k * 0.9;
      b += k * 0.55;
    } else if (tint === 1) {
      r += k * 0.45;
      g += k * 0.95;
      b += k * 1.05;
    } else {
      r += k * 0.7;
      g += k * 0.68;
      b += k * 1.05;
    }
  }

  const pdx = u - 1.15;
  const pdy = v + 0.42;
  const pd2 = pdx * pdx + pdy * pdy;
  if (pd2 < 0.42) {
    const dist = Math.sqrt(pd2);
    const rings = 0.5 + 0.5 * Math.sin(dist * 34 - t * 3.4);
    const band = Math.pow(rings, 4);
    const env = Math.exp(-pd2 * 9);
    const glow = env * band * pulse;
    r += glow * 0.28;
    g += glow * 0.82;
    b += glow * 1;
    const core = Math.exp(-pd2 * 140);
    r += core * 0.75;
    g += core * 0.95;
    b += core * 1;
  }

  const delta = u - sweep;
  let beam = Math.exp(-delta * delta * 62);
  if (delta < 0) beam += 0.22 * Math.exp(delta * 2.1);
  r += beam * 0.12;
  g += beam * 0.42;
  b += beam * 0.5;

  let meteor = meteorGlow(u, v, t, 0) + meteorGlow(u, v, t, 3.1);
  const sinceShower = t - showerAnchor;
  if (sinceShower >= 0 && sinceShower < 5.2) {
    for (let i = 0; i < SHOWER_SLOPES.length; i++) {
      meteor += meteorGlow(u, v, t, -showerAnchor - i * 0.35, SHOWER_SLOPES[i]);
    }
  }
  r += meteor * 1;
  g += meteor * 0.94;
  b += meteor * 0.72;

  const vig = 1 / (1 + u * u * 0.02 + v * v * 0.05);
  return (clampByte(r * vig) << 16) | (clampByte(g * vig) << 8) | clampByte(b * vig);
}

/** 页脚连点触发的一阵流星，斜率错开，避免叠在同一条线上。 */
const SHOWER_SLOPES = [-0.55, -0.15, 0.2, 0.48, 0.82, 0.28];
let showerAnchor = -1e9;

/** 记录一场流星雨的开始时刻（秒）。绘制线程和主线程各记各的。 */
export function noteMeteorShower(t: number): void {
  showerAnchor = t;
}

/** 一颗沿对角掠过的流星。offset 让几颗错开，slope 改变下落方向。返回 0–1 亮度。 */
function meteorGlow(u: number, v: number, t: number, offset: number, slope = 0.46): number {
  const period = 6.4;
  const phase = (t + offset) % period;
  const dur = 1.2;
  if (phase < 0 || phase > dur) return 0;
  const p = phase / dur;
  const span = 2.6;
  const mx = 1.2 - p * span;
  const my = -0.85 + p * span * slope;
  const hx = u - mx;
  const hy = v - my;
  const vx = -span;
  const vy = span * slope;
  const len = Math.hypot(vx, vy) || 1;
  const ux = vx / len;
  const uy = vy / len;
  // along 与速度同向：正值在头部前方。尾迹留在身后（along 为负）。
  const along = hx * ux + hy * uy;
  const across = hx * -uy + hy * ux;
  if (along > 0.015 || along < -0.46) return 0;
  return Math.exp(-across * across * 1600) * Math.exp(Math.min(0, along) * 6.5);
}

export function buildMask(radius: number) {
  const r = Math.ceil(radius);
  const tmp: number[] = [];
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = Math.hypot(x, y) / radius;
      if (d > 1) continue;
      const w = d <= 0.62 ? 255 : ((1 - (d - 0.62) / 0.38) * 255) | 0;
      if (w <= 0) continue;
      tmp.push(x, y, w);
    }
  }
  const mask = new Int16Array(tmp.length);
  for (let i = 0; i < tmp.length; i++) mask[i] = tmp[i];
  return mask;
}

const GAP_R = [6, 96, 14, 78];
const GAP_G = [10, 148, 52, 102];
const GAP_B = [20, 182, 90, 64];

export function paint(
  data: Uint8ClampedArray,
  bw: number,
  bh: number,
  cols: number,
  rows: number,
  pitch: number,
  ox: number,
  oy: number,
  mask: Int16Array,
  t: number,
  scene = 0,
): void {
  const gapR = GAP_R[scene] ?? 6;
  const gapG = GAP_G[scene] ?? 10;
  const gapB = GAP_B[scene] ?? 20;
  const u32 = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  u32.fill((255 << 24) | (gapB << 16) | (gapG << 8) | gapR);

  let sweep = 0;
  let pulse = 1;
  if (scene === 0) {
    const ang = t * 0.07;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    // sample() 把屏幕坐标转到银河北天。编目星要留在那片天区里，所以用逆旋转放回屏幕。
    for (let i = 0; i < CATALOG.length; i++) {
      const sx = CATALOG[i][0];
      const sy = CATALOG[i][1];
      starX[i] = sx * c + sy * s;
      starY[i] = -sx * s + sy * c;
    }
    sweep = ((t * 1.05) % 6) - 3;
    pulse = 0.55 + 0.45 * Math.sin(t * 2.7);
  }

  const aspect = cols / Math.max(1, rows);
  for (let row = 0; row < rows; row++) {
    const v = (row / Math.max(1, rows - 1) - 0.5) * 2;
    const cy = (oy + row * pitch) | 0;
    for (let col = 0; col < cols; col++) {
      const u = (col / Math.max(1, cols - 1) - 0.5) * 2 * aspect;
      const color =
        scene === 1
          ? sampleDay(u, v, col, row, t)
          : scene === 2
            ? sampleSea(u, v, col, row, t)
            : scene === 3
              ? sampleFlowers(u, v, col, row, t)
              : sample(u, v, col, row, t, sweep, pulse);
      const cr = color >> 16;
      const cg = (color >> 8) & 255;
      const cb = color & 255;
      const cx = (ox + col * pitch) | 0;
      for (let k = 0; k < mask.length; k += 3) {
        const px = cx + mask[k];
        const py = cy + mask[k + 1];
        if (px < 0 || py < 0 || px >= bw || py >= bh) continue;
        const w = mask[k + 2] / 255;
        const i = (py * bw + px) << 2;
        data[i] = (gapR + (cr - gapR) * w) | 0;
        data[i + 1] = (gapG + (cg - gapG) * w) | 0;
        data[i + 2] = (gapB + (cb - gapB) * w) | 0;
      }
    }
  }
}

export function formatSky(t: number): string {
  const ra = 18 + ((t * 0.02) % 5.5);
  const h = Math.floor(ra);
  const m = Math.floor((ra - h) * 60);
  const dec = 36 + Math.sin(t * 0.08) * 7;
  const sign = dec >= 0 ? '+' : '−';
  const scan = Math.round((((t * 1.05) % 6) / 6) * 360);
  const mm = m < 10 ? `0${m}` : `${m}`;
  const sc = scan < 10 ? `00${scan}` : scan < 100 ? `0${scan}` : `${scan}`;
  return `RA ${h}h ${mm}m · DEC ${sign}${Math.abs(dec).toFixed(0)}° · SCAN ${sc}°`;
}

export interface GridLayout {
  bw: number;
  bh: number;
  cols: number;
  rows: number;
  pitch: number;
  ox: number;
  oy: number;
  radius: number;
}

/** 按 CSS 尺寸排点阵。全屏背景用更密的格子，总数封顶以免一帧算太久。 */
export function layoutGrid(cssW: number, cssH: number, dpr: number): GridLayout | null {
  if (cssW < 8 || cssH < 8) return null;
  const ratio = Math.min(dpr || 1, 1.25);
  const bw = Math.max(1, Math.round(cssW * ratio));
  const bh = Math.max(1, Math.round(cssH * ratio));
  let pitchCss = Math.max(4.4, Math.min(6.2, Math.min(cssW, cssH) / 155));
  while ((cssW / pitchCss) * (cssH / pitchCss) > 42000) pitchCss += 0.2;
  const cols = Math.max(8, Math.floor(cssW / pitchCss));
  const rows = Math.max(8, Math.floor(cssH / pitchCss));
  const pitch = Math.min(bw / cols, bh / rows);
  const radius = Math.max(1.45, pitch * 0.4);
  const gridW = (cols - 1) * pitch;
  const gridH = (rows - 1) * pitch;
  return {
    bw,
    bh,
    cols,
    rows,
    pitch,
    ox: (bw - gridW) / 2,
    oy: (bh - gridH) / 2,
    radius,
  };
}

export function initDotMatrix(canvas: HTMLCanvasElement, options: DotMatrixOptions): DotMatrixHandle {
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const staticMode = options.staticMode || reduceQuery.matches;
  if (staticMode) options.frameEl?.classList.add('is-static');

  if (typeof Worker !== 'undefined' && typeof canvas.transferControlToOffscreen === 'function') {
    try {
      return startWorker(canvas, { ...options, staticMode });
    } catch (err) {
      console.warn('观测屏改在主线程绘制', err);
    }
  }
  return startOnMain(canvas, { ...options, staticMode });
}

function startWorker(canvas: HTMLCanvasElement, options: DotMatrixOptions): DotMatrixHandle {
  const { staticMode, statusEl, coordEl, scene } = options;
  const worker = new Worker(new URL('./dotmatrix.worker.ts', import.meta.url), { type: 'module' });
  const offscreen = canvas.transferControlToOffscreen();
  worker.postMessage(
    { type: 'init', canvas: offscreen, staticMode: !!staticMode, scene: sceneIndex(scene) },
    [offscreen],
  );

  const sendSize = () => {
    worker.postMessage({
      type: 'size',
      cssW: canvas.clientWidth,
      cssH: canvas.clientHeight,
      dpr: window.devicePixelRatio || 1,
    });
  };

  let disposed = false;
  let seen = false;
  const sync = () => {
    if (disposed) return;
    worker.postMessage({ type: 'visible', on: seen && !document.hidden && !staticMode });
  };

  worker.onerror = (event) => {
    console.error('观测屏线程失败', event.message);
  };
  const shower = () => worker.postMessage({ type: 'shower' });
  const host = window as unknown as { __meteorShower?: () => void };
  host.__meteorShower = shower;

  worker.onmessage = (event: MessageEvent<{ fps: number | null; sky: string }>) => {
    const { fps, sky } = event.data;
    if (statusEl) statusEl.textContent = fps == null ? 'STATIC · 减弱动效' : `LIVE · ${fps} FPS`;
    if (coordEl) coordEl.textContent = sky;
  };

  const io = new IntersectionObserver(
    (entries) => {
      seen = entries.some((entry) => entry.isIntersecting);
      sync();
    },
    { rootMargin: '120px' },
  );
  io.observe(canvas);

  const onVis = () => sync();
  document.addEventListener('visibilitychange', onVis);

  let resizeRaf = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      if (!disposed) sendSize();
    });
  });
  ro.observe(canvas);
  sendSize();
  sync();

  return {
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(resizeRaf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (host.__meteorShower === shower) delete host.__meteorShower;
      worker.postMessage({ type: 'stop' });
      worker.terminate();
    },
  };
}

function startOnMain(canvas: HTMLCanvasElement, options: DotMatrixOptions): DotMatrixHandle {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return { dispose: () => {} };

  const { staticMode, statusEl, coordEl, frameEl } = options;
  if (staticMode) frameEl?.classList.add('is-static');

  let disposed = false;
  let playing = false;
  let raf = 0;
  let image: ImageData | null = null;
  let mask = new Int16Array();
  let cols = 0;
  let rows = 0;
  let pitch = 1;
  let ox = 0;
  let oy = 0;
  let bw = 0;
  let bh = 0;
  let frames = 0;
  let fpsStamp = performance.now();
  const t0 = performance.now();
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  const time = () => (staticMode ? 2.85 : (performance.now() - t0) / 1000);

  const writeStatus = (fps: number | null) => {
    if (statusEl) {
      statusEl.textContent = staticMode || fps == null ? 'STATIC · 减弱动效' : `LIVE · ${fps} FPS`;
    }
    if (coordEl) coordEl.textContent = formatSky(time());
  };

  const rebuild = () => {
    const grid = layoutGrid(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1);
    if (!grid) return false;
    if (grid.bw === bw && grid.bh === bh && image) return true;
    bw = grid.bw;
    bh = grid.bh;
    cols = grid.cols;
    rows = grid.rows;
    pitch = grid.pitch;
    ox = grid.ox;
    oy = grid.oy;
    canvas.width = bw;
    canvas.height = bh;
    mask = buildMask(grid.radius);
    image = ctx.createImageData(bw, bh);
    return true;
  };

  const shower = () => noteMeteorShower(time());
  const host = window as unknown as { __meteorShower?: () => void };
  host.__meteorShower = shower;

  const draw = () => {
    if (!rebuild() || !image) return;
    paint(image.data, bw, bh, cols, rows, pitch, ox, oy, mask, time(), sceneIndex(options.scene));
    ctx.putImageData(image, 0, 0);

    frames += 1;
    const now = performance.now();
    if (now - fpsStamp > 500) {
      const fps = Math.round((frames * 1000) / (now - fpsStamp));
      frames = 0;
      fpsStamp = now;
      writeStatus(staticMode ? null : fps);
    }
  };

  const frame = () => {
    if (disposed || !playing) return;
    draw();
    raf = requestAnimationFrame(frame);
  };

  const start = () => {
    if (disposed || playing || staticMode || reduceQuery.matches) return;
    playing = true;
    raf = requestAnimationFrame(frame);
  };

  const stop = () => {
    playing = false;
    cancelAnimationFrame(raf);
  };

  let seen = false;
  const sync = () => {
    if (disposed) return;
    const show = seen && !document.hidden && !reduceQuery.matches && !staticMode;
    if (show) start();
    else stop();
  };

  const io = new IntersectionObserver(
    (entries) => {
      seen = entries.some((entry) => entry.isIntersecting);
      if (seen) draw();
      sync();
    },
    { rootMargin: '120px' },
  );
  io.observe(canvas);

  const onVis = () => sync();
  document.addEventListener('visibilitychange', onVis);

  let resizeRaf = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      if (disposed) return;
      bw = 0;
      draw();
    });
  });
  ro.observe(canvas);

  writeStatus(staticMode ? null : 0);
  draw();

  return {
    dispose: () => {
      disposed = true;
      stop();
      cancelAnimationFrame(resizeRaf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (host.__meteorShower === shower) delete host.__meteorShower;
    },
  };
}
