import { useEffect, useMemo, useState } from "react";

export function RewardBurst({ amount, total, onDone }: { amount: number; total: number; onDone: () => void }) {
  const [shown, setShown] = useState(total - amount);
  const particles = useMemo(() => Array.from({ length: 42 }, (_, i) => {
    const a = (i / 42) * Math.PI * 2 + Math.random() * 0.3;
    const d = 140 + Math.random() * 260;
    return { dx: Math.cos(a) * d, dy: Math.sin(a) * d, s: 6 + Math.random() * 12, delay: Math.random() * 0.15, hot: i % 3 === 0 };
  }), []);
  useEffect(() => {
    const start = performance.now(); const from = total - amount;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 1200);
      setShown(Math.round(from + amount * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const to = setTimeout(onDone, 2600);
    return () => { cancelAnimationFrame(raf); clearTimeout(to); };
  }, [amount, total, onDone]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 backdrop-blur-sm">
      <div className="absolute inset-0 animate-tf-flash bg-primary/30" />
      <div className="relative grid place-items-center">
        {particles.map((p, i) => (
          <span key={i} className={`absolute rounded-full animate-tf-particle ${p.hot ? "bg-hot" : "bg-primary"}`}
            style={{ width: p.s, height: p.s, animationDelay: `${p.delay}s`, ["--dx" as string]: `${p.dx}px`, ["--dy" as string]: `${p.dy}px` }} />
        ))}
        <div className="animate-tf-pop text-center">
          <div className="font-display text-7xl font-black text-gradient-primary md:text-9xl">+{amount.toLocaleString()}</div>
          <div className="mt-2 font-mono text-sm tracking-[0.4em] text-muted-foreground">TOKENS EARNED</div>
          <div className="mt-8 inline-flex items-center gap-2 rounded-full glass px-5 py-2 font-mono text-lg">
            <span className="text-primary">◆</span> {shown.toLocaleString()}
          </div>
        </div>
      </div>
    </div>
  );
}
