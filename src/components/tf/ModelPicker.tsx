import { useEffect, useMemo, useRef, useState } from "react";
import { MODELS, usdPerMillionTokens, tokenCostForModel, REWARD_TOKENS_PER_AD } from "@/lib/rules";

type Id = keyof typeof MODELS;
const GROUPS = [["raycode", "GPT"], ["kimi", "Kimi"], ["lovable", "Videotron hosted"], ["alwaysllm", "Community mesh"], ["opencode", "Free open models"]] as const;
const ads = (id: Id) => Math.max(0.1, Math.round((tokenCostForModel(id, 1200) / REWARD_TOKENS_PER_AD) * 10) / 10);

export function ModelPicker({ value, onChange, unlocked }: { value: string; onChange: (id: string) => void; unlocked: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);

  const groups = useMemo(() => GROUPS.map(([prov, title]) => ({
    title,
    items: (Object.entries(MODELS) as [Id, (typeof MODELS)[Id]][]).filter(([id, m]) => m.provider === prov && (`${m.label} ${id} ${m.desc}`).toLowerCase().includes(q.trim().toLowerCase())),
  })).filter((g) => g.items.length), [q]);

  const cur = MODELS[value as Id];
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="mt-2 flex h-11 w-full items-center justify-between gap-3 rounded-[4px] border border-input bg-background px-3 text-left outline-none transition-colors hover:border-foreground focus-visible:border-primary">
        <span className="min-w-0 truncate font-display text-[14px] font-semibold">{cur?.label ?? value}</span>
        <span className="flex shrink-0 items-center gap-3 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
          <span className="text-primary">~{ads(value as Id)} ad/msg</span><span className="hidden sm:inline">${usdPerMillionTokens(value as Id)}/1M tok</span><span aria-hidden>▾</span>
        </span>
      </button>
      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-[6px] border border-border bg-popover shadow-2xl">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search models…" className="h-11 w-full border-b border-border bg-transparent px-3 font-mono text-xs outline-none placeholder:text-muted-foreground" />
          <div role="listbox" className="max-h-[22rem] overflow-y-auto py-1">
            {groups.map((g) => (
              <div key={g.title}>
                <p className="sticky top-0 bg-popover/95 px-3 pb-1 pt-2.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground backdrop-blur">{g.title}</p>
                {g.items.map(([id, m]) => {
                  const locked = "locked" in m && !!m.locked && !unlocked;
                  return (
                    <button key={id} type="button" role="option" aria-selected={id === value} disabled={locked}
                      onClick={() => { onChange(id); setOpen(false); setQ(""); }}
                      className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors ${locked ? "cursor-not-allowed opacity-45" : "hover:bg-secondary"} ${id === value ? "bg-secondary" : ""}`}>
                      <span className="min-w-0">
                        <span className="flex items-center gap-2"><span className="truncate font-display text-[13.5px] font-semibold">{m.label}</span>{locked && <span className="border border-hot/40 px-1.5 font-mono text-[8px] uppercase tracking-[0.14em] text-hot">Locked</span>}{"uncensored" in m && m.uncensored && <span className="border border-primary/40 px-1.5 font-mono text-[8px] uppercase tracking-[0.14em] text-primary">Uncensored</span>}{"vision" in m && m.vision && <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-muted-foreground">Vision</span>}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">{m.desc}</span>
                      </span>
                      <span className="shrink-0 text-right font-mono text-[10px] leading-4"><span className="block text-primary">~{ads(id)} ad/msg</span><span className="block text-muted-foreground">${usdPerMillionTokens(id)}/1M</span></span>
                    </button>
                  );
                })}
              </div>
            ))}
            {!groups.length && <p className="px-3 py-6 text-center text-xs text-muted-foreground">No model matches “{q}”.</p>}
          </div>
          <p className="border-t border-border px-3 py-2 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">Price per 1M tokens, input and output billed the same · ad/msg = one ~1,200 token message</p>
        </div>
      )}
    </div>
  );
}
