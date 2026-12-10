/**
 * src/components/ObservatoryPlate.tsx
 * ──────────────────────────────────────────────────────────────────────────────
 * 观测屏外壳：点阵画布 + 实时读数。
 * 绘制在 src/scripts/dotmatrix.ts，这一层只负责挂载和减弱动效开关。
 */
import { useEffect, useRef } from "react";
import { initDotMatrix } from "../scripts/dotmatrix";

export default function ObservatoryPlate() {
  const frameRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const coordRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const staticMode = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const handle = initDotMatrix(canvas, {
      staticMode,
      statusEl: statusRef.current,
      coordEl: coordRef.current,
      frameEl: frameRef.current,
    });
    return () => handle.dispose();
  }, []);

  return (
    <figure className="obs-plate" ref={frameRef}>
      <div className="obs-screen">
        <span className="obs-tick tl" aria-hidden="true" />
        <span className="obs-tick tr" aria-hidden="true" />
        <span className="obs-tick bl" aria-hidden="true" />
        <span className="obs-tick br" aria-hidden="true" />
        <canvas ref={canvasRef} aria-hidden="true" />
      </div>
      <figcaption className="obs-hud">
        <span className="obs-live" ref={statusRef}>
          LIVE
        </span>
        <span className="obs-coord" ref={coordRef}>
          RA — · DEC —
        </span>
      </figcaption>
      <p className="obs-caption">银河缓转 · 脉冲星荡开涟漪 · 巡天束扫过点阵</p>
    </figure>
  );
}
