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

interface DotMatrixOptions {
  staticMode: boolean;
  statusEl?: HTMLElement | null;
  coordEl?: HTMLElement | null;
  frameEl?: HTMLElement | null;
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
      meteor += meteorGlow(u, v, t, -showerAnchor + i * 0.28, SHOWER_SLOPES[i]);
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
): void {
  const u32 = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  u32.fill((255 << 24) | (20 << 16) | (10 << 8) | 6);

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
  const sweep = ((t * 1.05) % 6) - 3;
  const pulse = 0.55 + 0.45 * Math.sin(t * 2.7);

  const aspect = cols / Math.max(1, rows);
  for (let row = 0; row < rows; row++) {
    const v = (row / Math.max(1, rows - 1) - 0.5) * 2;
    const cy = (oy + row * pitch) | 0;
    for (let col = 0; col < cols; col++) {
      const u = (col / Math.max(1, cols - 1) - 0.5) * 2 * aspect;
      const color = sample(u, v, col, row, t, sweep, pulse);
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
        data[i] = (6 + (cr - 6) * w) | 0;
        data[i + 1] = (10 + (cg - 10) * w) | 0;
        data[i + 2] = (20 + (cb - 20) * w) | 0;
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
  const { staticMode, statusEl, coordEl } = options;
  const worker = new Worker(new URL('./dotmatrix.worker.ts', import.meta.url), { type: 'module' });
  const offscreen = canvas.transferControlToOffscreen();
  worker.postMessage({ type: 'init', canvas: offscreen, staticMode: !!staticMode }, [offscreen]);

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
    paint(image.data, bw, bh, cols, rows, pitch, ox, oy, mask, time());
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
