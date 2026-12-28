import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "@tanstack/react-router";
import { track } from "@/lib/track";
import { REWARD_TOKENS_PER_AD, tokenCostForModel, MODELS, reserveTokensForModel, modelUnlockProgress, PREMIUM_UNLOCK_INVITES, PREMIUM_UNLOCK_ADS } from "@/lib/rules";
import { getDashboard } from "@/lib/api/platform.functions";
import { chatCompletion } from "@/lib/api/chat.functions";
import { formatUsd } from "@/lib/money";

/** A typical short exchange is about 1,200 tokens; express its price in ads so people can plan. */
const adsPerMessage = (id: keyof typeof MODELS) => Math.max(0.1, Math.round((tokenCostForModel(id, 1200) / REWARD_TOKENS_PER_AD) * 10) / 10);
const dq = (fn: () => ReturnType<typeof getDashboard>) => queryOptions({ queryKey: ["dashboard"], queryFn: () => fn() });
export const Route = createFileRoute("/_authenticated/chat")({
  head: () => ({ meta: [{ title: "Chat — Videotron" }, { name: "description", content: "Chat with AI models using your Videotron balance." }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(dq(() => getDashboard())),
  component: ChatPage,
});

type Msg = { role: "user" | "assistant"; content: string };

function ChatPage() {
  const dashFn = useServerFn(getDashboard);
  const { data } = useSuspenseQuery(dq(dashFn));
  const qc = useQueryClient();
  const sendFn = useServerFn(chatCompletion);
  const [model, setModel] = useState("big-pickle");
  const [short, setShort] = useState<{ need: number; have: number } | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastCost, setLastCost] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([{ role: "assistant", content: "Ready. Ask a question. Each call spends your balance." }]);
  const tokens = Number((data.profile as any)?.credits ?? (data.profile as any)?.tokens ?? 0);
  const gate = modelUnlockProgress((data as any).invite?.invitedCount, (data.profile as any)?.ads_watched);
  const active = MODELS[model as keyof typeof MODELS];
  const estimate = reserveTokensForModel(model as keyof typeof MODELS, msgs as any, 2048, active?.provider ?? "lovable");

  async function send() {
    const text = input.trim();
    if (!text || busy || ("locked" in (active ?? {}) && (active as any).locked && !gate.unlocked)) return;
    const next: Msg[] = [...msgs, { role: "user" as const, content: text }];
    setMsgs(next); setInput(""); setBusy(true); setLastCost(null);
    const r: any = await sendFn({ data: { model, messages: next.slice(-20) } });
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    if (!r.ok) {
      if (typeof r.requiredTokens === "number" && typeof r.balanceTokens === "number") {
        setShort({ need: r.requiredTokens, have: r.balanceTokens });
        track("out_of_credit_seen", { via: "chat", model, need: r.requiredTokens, have: r.balanceTokens });
        setMsgs((m) => m.slice(0, -1)); setInput(text);
        return;
      }
      setMsgs((m) => [...m, { role: "assistant", content: `Error: ${r.error}` }]); return;
    }
    setShort(null);
    const cost = Number(r.costTokens ?? 0);
    if (Number.isFinite(cost)) setLastCost(cost);
    setMsgs((m) => [...m, { role: "assistant", content: r.text || "(empty response)" }]);
  }

  return (
    <div className="min-h-screen">
      <SiteHeader tokens={tokens} />
      <main className="mx-auto max-w-4xl px-5 py-10">
        <p className="eyebrow text-primary">Session / Chat</p>
        <h1 className="mt-3 font-display text-[32px] font-semibold sm:text-[42px]">Model console</h1>
        <p className="mt-3 max-w-2xl text-[13px] leading-6 text-muted-foreground">
          Calls are billed by measured prompt and response size, multiplied by the model rate. Same balance as your API keys.
        </p>

        <div className="panel mt-8 grid gap-px overflow-hidden bg-border md:grid-cols-[1fr_auto]">
          <div className="bg-card p-4">
            <label htmlFor="model" className="eyebrow">Model</label>
            <select id="model" className="mt-2 h-10 w-full rounded-[4px] border border-input bg-background px-3 font-mono text-xs outline-none focus:border-primary" value={model} onChange={(e) => setModel(e.target.value)}>
              {([["raycode", "GPT models"], ["lovable", "Videotron hosted"], ["alwaysllm", "Community mesh"], ["opencode", "Free open models"]] as const).map(([prov, title]) => (
                <optgroup key={prov} label={title}>
                  {Object.entries(MODELS).filter(([, m]) => m.provider === prov).map(([id, m]) => {
                    const isLocked = ("locked" in m && !!m.locked) && !gate.unlocked;
                    return <option key={id} value={id} disabled={isLocked}>{m.label} · ~{adsPerMessage(id as keyof typeof MODELS)} ad/msg{isLocked ? " [locked]" : ""}</option>;
                  })}
                </optgroup>
              ))}
            </select>
            <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              {gate.unlocked
                ? `Premium models unlocked · ${gate.invites} invites · ${gate.ads} ads`
                : `Premium models unlock at ${PREMIUM_UNLOCK_INVITES} invites + ${PREMIUM_UNLOCK_ADS} ads · ${gate.invites}/${PREMIUM_UNLOCK_INVITES} invites · ${gate.ads}/${PREMIUM_UNLOCK_ADS} ads`}
            </p>
          </div>
          <div className="bg-card p-4 md:w-60">
            <p className="eyebrow">Rate / balance</p>
            <p className="readout mt-2 text-sm"><span className="text-primary">x{active?.multiplier ?? 1}</span> · {formatUsd(tokens)}</p>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              Reserve ~{formatUsd(estimate)}{lastCost !== null ? ` · last ${formatUsd(lastCost)}` : ""}
            </p>
          </div>
        </div>

        <div className="aperture mt-4 min-h-[52vh] p-5 sm:p-7">
          {msgs.map((m, i) => (
            <article key={i} className="mb-5 border-l-2 border-signal/25 pl-4 last:mb-0" style={{ borderLeftColor: m.role === "user" ? "var(--signal)" : "rgba(126,206,255,0.2)" }}>
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-signal/70">{m.role === "user" ? "You" : model}</p>
              <p className="mt-2 whitespace-pre-wrap text-[13px] leading-6 text-[#e4eef7]">{m.content}</p>
            </article>
          ))}
          {short && (
            <div className="mt-4 border border-signal/30 bg-[#0e171d] p-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-signal/80">Out of credit</p>
              <p className="mt-2 text-[14px] leading-6 text-[#e4eef7]">
                This message needs about {formatUsd(short.need)} and you have {formatUsd(short.have)}.
                {" "}One video adds {formatUsd(REWARD_TOKENS_PER_AD)}: that is {Math.max(1, Math.ceil((short.need - short.have) / REWARD_TOKENS_PER_AD))} {Math.ceil((short.need - short.have) / REWARD_TOKENS_PER_AD) === 1 ? "video" : "videos"} until it goes through. Your message is kept.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Link to="/watch" onClick={() => track("out_of_credit_click", { via: "chat", cta: "watch" })} className="inline-flex h-10 items-center bg-primary px-5 font-mono text-[11px] uppercase tracking-[0.14em] text-primary-foreground">Watch a video</Link>
                {model !== "big-pickle" && <button className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal underline" onClick={() => { setModel("big-pickle"); setShort(null); track("out_of_credit_click", { via: "chat", cta: "cheaper_model" }); }}>Try the cheapest model (~{adsPerMessage("big-pickle")} ad/msg)</button>}
              </div>
            </div>
          )}
          {busy && <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-signal/70">Waiting for model...</p>}
        </div>

        <div className="mt-4 flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask something..." aria-label="Message"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
          <Button variant="hero" className="px-7" onClick={() => void send()} disabled={busy || !input.trim() || (("locked" in (active ?? {}) && (active as any).locked) && !gate.unlocked)}>Send</Button>
        </div>
      </main>
    </div>
  );
}
