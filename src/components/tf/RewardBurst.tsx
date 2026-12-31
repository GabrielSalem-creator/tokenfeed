import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { formatUsd } from "@/lib/money";
import { INVITER_BONUS_TOKENS } from "@/lib/rules";
import { track } from "@/lib/track";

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
    const to = setTimeout(onDone, 3200);
    return () => { cancelAnimationFrame(raf); clearTimeout(to); };
  }, [amount, total, onDone]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/92 px-5 backdrop-blur-sm">
      <div className="aperture w-full max-w-md p-8 text-center">
        <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-signal">Reward / credited</p>
        <p className="readout mt-6 text-[clamp(3.5rem,12vw,5rem)] font-medium leading-none text-[#f1ead9]">+{formatUsd(amount)}</p>
        <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.26em] text-signal/70">Credit added</p>
        <div className="mt-8 border-t border-signal/20 pt-5 font-mono text-[12px] tabular text-[#9aa595]">
          Balance <span className="ml-2 text-signal">{formatUsd(shown)}</span>
        </div>
        <Link
          to="/dashboard"
          onClick={() => track("exp_click", { exp: "post_claim_invite", variant: "five" })}
          className="mt-5 block border border-signal/30 px-4 py-3 font-mono text-[11px] uppercase tracking-[0.14em] text-signal hover:bg-signal/10"
        >
          Invite a friend, get {formatUsd(INVITER_BONUS_TOKENS)} →
        </Link>
      </div>
    </div>
  );
}
