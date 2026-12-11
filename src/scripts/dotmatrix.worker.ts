/**
 * src/scripts/dotmatrix.worker.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * 首页点阵背景的绘制线程。不和主线程上的页面脚本抢时间。
 */
import { buildMask, formatSky, layoutGrid, noteMeteorShower, paint } from './dotmatrix';

interface InitMsg {
  type: 'init';
  canvas: OffscreenCanvas;
  staticMode: boolean;
  scene: number;
}
interface SizeMsg {
  type: 'size';
  cssW: number;
  cssH: number;
  dpr: number;
}
interface VisibleMsg {
  type: 'visible';
  on: boolean;
}
interface StopMsg {
  type: 'stop';
}
interface ShowerMsg {
  type: 'shower';
}

type InMsg = InitMsg | SizeMsg | VisibleMsg | StopMsg | ShowerMsg;

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
let staticMode = false;
let scene = 0;
let stopped = false;
let image: ImageData | null = null;
let mask = new Int16Array();
let cols = 0;
let rows = 0;
let pitch = 1;
let ox = 0;
let oy = 0;
let bw = 0;
let bh = 0;
let running = false;
let raf = 0;
let frames = 0;
let fpsStamp = 0;
const t0 = performance.now();

const time = () => (staticMode ? 2.85 : (performance.now() - t0) / 1000);

function postStatus(fps: number | null) {
  const t = time();
  self.postMessage({ fps, sky: formatSky(t) });
}

function draw() {
  if (!canvas || !ctx || !image) return;
  paint(image.data, bw, bh, cols, rows, pitch, ox, oy, mask, time(), scene);
  ctx.putImageData(image, 0, 0);
  frames += 1;
  const now = performance.now();
  if (fpsStamp === 0) fpsStamp = now;
  if (now - fpsStamp > 500) {
    const fps = Math.round((frames * 1000) / (now - fpsStamp));
    frames = 0;
    fpsStamp = now;
    postStatus(staticMode ? null : fps);
  }
}

function applySize(cssW: number, cssH: number, dpr: number) {
  if (!canvas || !ctx) return;
  const grid = layoutGrid(cssW, cssH, dpr);
  if (!grid) return;
  if (grid.bw === bw && grid.bh === bh && image) {
    draw();
    return;
  }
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
  draw();
  if (staticMode) postStatus(null);
}

const loop = () => {
  if (!running || stopped) return;
  const start = performance.now();
  draw();
  const wait = Math.max(0, 32 - (performance.now() - start));
  raf = setTimeout(loop, wait) as unknown as number;
};

function setRunning(on: boolean) {
  if (stopped || staticMode) return;
  if (on && !running) {
    running = true;
    fpsStamp = 0;
    frames = 0;
    raf = setTimeout(loop, 0) as unknown as number;
  } else if (!on && running) {
    running = false;
    clearTimeout(raf);
  }
}

self.onmessage = (event: MessageEvent<InMsg>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    canvas = msg.canvas;
    staticMode = msg.staticMode;
    scene = msg.scene || 0;
    ctx = canvas.getContext('2d', { alpha: false });
    return;
  }
  if (msg.type === 'size') {
    applySize(msg.cssW, msg.cssH, msg.dpr);
    return;
  }
  if (msg.type === 'visible') {
    setRunning(msg.on);
    return;
  }
  if (msg.type === 'shower') {
    noteMeteorShower(time());
    return;
  }
  if (msg.type === 'stop') {
    stopped = true;
    setRunning(false);
  }
};
