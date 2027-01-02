import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "@tanstack/react-router";
import { ModelPicker } from "@/components/tf/ModelPicker";
import { track } from "@/lib/track";
import { REWARD_TOKENS_PER_AD, tokenCostForModel, usdPerMillionTokens, MODELS, reserveTokensForModel, modelUnlockProgress, PREMIUM_UNLOCK_INVITES, PREMIUM_UNLOCK_ADS } from "@/lib/rules";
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

type Msg = { role: "user" | "assistant"; content: string; model?: string; vote?: "up" | "down"; plain?: boolean };
const DOWN_REASONS = ["wrong answer", "refused", "too slow", "costs too much", "other"] as const;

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

  function vote(i: number, value: "up" | "down") {
    setMsgs((m) => m.map((x, j) => (j === i ? { ...x, vote: value } : x)));
    track("chat_feedback", { model: msgs[i]?.model ?? model, value });
  }
  function reason(i: number, r: string) { track("chat_feedback_reason", { model: msgs[i]?.model ?? model, reason: r }); setMsgs((m) => m.map((x, j) => (j === i ? { ...x, plain: true } : x))); }
  // One 0-10 question after the third answered message, asked at most once per browser.
  const [askScore, setAskScore] = useState(false);
  const replies = useRef(0);
  async function maybeAskScore() {
    replies.current += 1;
    try { if (replies.current >= 3 && !localStorage.getItem("vt_nps_done")) setAskScore(true); } catch { /* ignore */ }
  }
  function answerScore(n: number) { track("nps", { score: n, ctx: "chat" }); try { localStorage.setItem("vt_nps_done", "1"); } catch { /* ignore */ } setAskScore(false); }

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
    setMsgs((m) => [...m, { role: "assistant", content: r.text || "(empty response)", model }]);
    void maybeAskScore();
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

        <div className="panel relative z-20 mt-8 grid gap-px bg-border md:grid-cols-[1fr_auto]">
          <div className="bg-card p-4">
            <label htmlFor="model" className="eyebrow">Model</label>
            <ModelPicker value={model} onChange={setModel} unlocked={gate.unlocked} />
            <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              {gate.unlocked
                ? `Premium models unlocked · ${gate.invites} invites · ${gate.ads} ads`
                : `Premium models unlock at ${PREMIUM_UNLOCK_INVITES} invites + ${PREMIUM_UNLOCK_ADS} ads · ${gate.invites}/${PREMIUM_UNLOCK_INVITES} invites · ${gate.ads}/${PREMIUM_UNLOCK_ADS} ads`}
            </p>
          </div>
          <div className="bg-card p-4 md:w-60">
            <p className="eyebrow">Rate / balance</p>
            <p className="readout mt-2 text-sm"><span className="text-primary">${active ? usdPerMillionTokens(model as keyof typeof MODELS) : 0}/1M</span> · {formatUsd(tokens)}</p>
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
              {m.role === "assistant" && m.model && (
                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  {!m.vote && <><button aria-label="Good answer" className="border border-border px-2 py-1 hover:border-primary hover:text-foreground" onClick={() => vote(i, "up")}>Helpful</button><button aria-label="Bad answer" className="border border-border px-2 py-1 hover:border-hot hover:text-foreground" onClick={() => vote(i, "down")}>Not helpful</button></>}
                  {m.vote === "up" && <span className="text-primary">Thanks</span>}
                  {m.vote === "down" && !m.plain && <>{DOWN_REASONS.map((r) => <button key={r} className="border border-border px-2 py-1 hover:border-hot hover:text-foreground" onClick={() => reason(i, r)}>{r}</button>)}</>}
                  {m.vote === "down" && m.plain && <span>Noted, thank you</span>}
                </div>
              )}
            </article>
          ))}
          {askScore && (
            <div className="mt-4 border border-border p-4">
              <p className="eyebrow">One question</p>
              <p className="mt-1 text-[13px]">How likely are you to recommend Videotron to a friend? (0 = never, 10 = definitely)</p>
              <div className="mt-3 flex flex-wrap gap-1.5">{Array.from({ length: 11 }, (_, n) => <button key={n} className="h-9 w-9 border border-border font-mono text-[12px] hover:border-primary hover:text-primary" onClick={() => answerScore(n)}>{n}</button>)}</div>
              <button className="eyebrow mt-3 hover:text-foreground" onClick={() => { try { localStorage.setItem("vt_nps_done", "1"); } catch { /* ignore */ } setAskScore(false); }}>Skip</button>
            </div>
          )}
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
