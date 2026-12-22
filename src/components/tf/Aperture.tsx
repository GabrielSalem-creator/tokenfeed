import { useEffect, useRef, useState } from "react";

/**
 * The Aperture — Videotron's signature interaction.
 * A calibrated optical window where attention becomes a dollar readout.
 * Pointer / touch steers the focus reticle; a press opens the shutter and
 * locks the verified value on the light table.
 */
export function Aperture({ open, onOpen, rewardLabel }: { open: boolean; onOpen: () => void; rewardLabel: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointer = useRef({ x: 0.5, y: 0.5, active: false, energy: 0 });
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (reduced && !open) onOpen();
  }, [reduced, open, onOpen]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let raf = 0;
    const start = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = (now: number) => {
      const t = (now - start) / 1000;
      const p = pointer.current;
      const targetEnergy = open ? 0.65 : p.active ? 1 : 0.18;
      p.energy += (targetEnergy - p.energy) * 0.08;

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#121a21";
      ctx.fillRect(0, 0, w, h);

      // Calibration grid
      const step = Math.max(28, Math.round(w / 18));
      ctx.strokeStyle = "rgba(190, 225, 255, 0.055)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = step; x < w; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
      for (let y = step; y < h; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
      ctx.stroke();

      // Center horizon
      const mid = h * 0.5;
      ctx.strokeStyle = "rgba(190, 225, 255, 0.16)";
      ctx.beginPath();
      ctx.moveTo(0, mid + 0.5);
      ctx.lineTo(w, mid + 0.5);
      ctx.stroke();

      // Signal trace, amplified near the pointer
      const amp = (reduced ? 4 : 7 + p.energy * 14);
      ctx.strokeStyle = open ? "rgba(126, 206, 255, 0.85)" : "rgba(126, 206, 255, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const nx = x / Math.max(1, w);
        const dist = (nx - p.x) * 5;
        const local = Math.exp(-dist * dist);
        const wave = Math.sin(nx * 22 - t * 2.2) * 0.55 + Math.sin(nx * 47 + t * 1.1) * 0.28;
        const y = mid + wave * amp * (0.35 + local * (0.55 + p.energy * 0.85));
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Focus reticle follows pointer
      if (p.active && !reduced) {
        const rx = p.x * w;
        const ry = p.y * h;
        ctx.strokeStyle = "rgba(126, 206, 255, 0.5)";
        ctx.lineWidth = 1;
        const r = 22;
        ctx.strokeRect(rx - r, ry - r, r * 2, r * 2);
        ctx.beginPath();
        ctx.moveTo(rx - 34, ry + 0.5); ctx.lineTo(rx - r, ry + 0.5);
        ctx.moveTo(rx + r, ry + 0.5); ctx.lineTo(rx + 34, ry + 0.5);
        ctx.moveTo(rx + 0.5, ry - 34); ctx.lineTo(rx + 0.5, ry - r);
        ctx.moveTo(rx + 0.5, ry + r); ctx.lineTo(rx + 0.5, ry + 34);
        ctx.stroke();
      }

      // Corner registration marks
      ctx.strokeStyle = "rgba(220, 240, 255, 0.28)";
      ctx.lineWidth = 1;
      const m = 16, c = 12;
      ctx.beginPath();
      ctx.moveTo(m, m + c); ctx.lineTo(m, m); ctx.lineTo(m + c, m);
      ctx.moveTo(w - m - c, m); ctx.lineTo(w - m, m); ctx.lineTo(w - m, m + c);
      ctx.moveTo(m, h - m - c); ctx.lineTo(m, h - m); ctx.lineTo(m + c, h - m);
      ctx.moveTo(w - m - c, h - m); ctx.lineTo(w - m, h - m); ctx.lineTo(w - m, h - m - c);
      ctx.stroke();

      if (!reduced) raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [open, reduced]);

  const move = (e: React.PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    pointer.current.x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    pointer.current.y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    pointer.current.active = true;
  };

  return (
    <button
      type="button"
      onClick={onOpen}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={() => { pointer.current.active = false; }}
      aria-label={open ? `Aperture open. ${rewardLabel} per verified ad.` : `Open the aperture to reveal the reward. ${rewardLabel} per verified ad.`}
      aria-pressed={open}
      className="aperture group relative block w-full overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      <div className="relative aspect-[4/3] w-full sm:aspect-[16/10]">
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />

        <div className="absolute left-5 top-4 z-10 flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.24em] text-signal/80 sm:left-7 sm:top-6">
          <span className={`h-1.5 w-1.5 ${open ? "bg-signal" : "animate-vt-blink bg-signal"}`} />
          <span>{open ? "Aperture open" : "Aperture armed"}</span>
        </div>
        <div className="absolute right-5 top-4 z-10 font-mono text-[9px] uppercase tracking-[0.24em] text-signal/70 sm:right-7 sm:top-6">
          VT / 01
        </div>

        {/* The revealed value: no headline, one number */}
        <div
          className={`absolute inset-0 z-10 flex flex-col items-center justify-center transition-opacity duration-300 ease-out ${open ? "opacity-100" : "opacity-0"}`}
        >
          <span className="readout text-[clamp(3.75rem,13vw,9.5rem)] font-medium leading-none text-[#eef6ff]">
            {rewardLabel}
          </span>
          <span className="mt-3 font-mono text-[10px] uppercase tracking-[0.26em] text-signal/80 sm:mt-5 sm:text-[11px]">
            Per verified ad
          </span>
        </div>

        {/* Calibrated shutter blades */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 z-20 w-[48%] bg-[#121a21] border-r border-signal/25 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${open ? "-translate-x-full" : "translate-x-0"}`}
        />
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 z-20 w-[48%] bg-[#121a21] border-l border-signal/25 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${open ? "translate-x-full" : "translate-x-0"}`}
        />
        {!open && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
            <span className="border border-signal/35 bg-[#121a21]/80 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.24em] text-signal">
              Press to open
            </span>
          </div>
        )}

        <div className="absolute bottom-4 left-5 right-5 z-10 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.2em] text-signal/65 sm:bottom-6 sm:left-7 sm:right-7">
          <span>Attention → dollars</span>
          <span>Opus · GPT-6 · API</span>
        </div>
      </div>
    </button>
  );
}
