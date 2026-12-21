import { useEffect, useState } from "react";
import { formatUsd } from "@/lib/money";

export function RewardBurst({ amount, total, onDone }: { amount: number; total: number; onDone: () => void }) {
  const [shown, setShown] = useState(total - amount);

  useEffect(() => {
    const start = performance.now();
    const from = total - amount;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 900);
      setShown(Math.round(from + amount * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const to = setTimeout(onDone, 1800);
    return () => { cancelAnimationFrame(raf); clearTimeout(to); };
  }, [amount, total, onDone]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/95 px-5">
      <div className="w-full max-w-md border border-primary bg-card p-8 text-center shadow-card">
        <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Reward / paid</p>
        <p className="mt-6 font-mono text-5xl font-semibold tabular text-foreground sm:text-6xl">+{formatUsd(amount)}</p>
        <p className="mt-2 font-mono text-xs uppercase tracking-[0.3em] text-muted-foreground">Cash earned</p>
        <div className="mt-8 border-t border-border pt-5 font-mono text-sm tabular text-muted-foreground">
          Balance <span className="ml-2 text-primary">{formatUsd(shown)}</span>
        </div>
      </div>
    </div>
  );
}
