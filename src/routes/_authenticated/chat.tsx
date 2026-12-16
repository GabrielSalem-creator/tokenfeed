import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery, queryOptions, useQueryClient } from "@tanstack/react-query";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MODELS, reserveTokensForModel } from "@/lib/rules";
import { chatCompletion } from "@/lib/api/chat.functions";
import { getDashboard } from "@/lib/api/platform.functions";

const dq = (fn: () => ReturnType<typeof getDashboard>) => queryOptions({ queryKey: ["dashboard"], queryFn: () => fn() });
export const Route = createFileRoute("/_authenticated/chat")({
  head: () => ({ meta: [{ title: "Chat — Videotron" }, { name: "description", content: "Chat with AI models using your Videotron token balance." }] }),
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
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastCost, setLastCost] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([{ role: "assistant", content: "Ready. Ask a question. Each call spends tokens from your balance." }]);
  const tokens = Number((data.profile as any)?.credits ?? (data.profile as any)?.tokens ?? 0);
  const active = MODELS[model as keyof typeof MODELS];
  const estimate = reserveTokensForModel(model as keyof typeof MODELS, msgs as any, 2048, active?.provider ?? "lovable");

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    const next: Msg[] = [...msgs, { role: "user" as const, content: text }];
    setMsgs(next); setInput(""); setBusy(true); setLastCost(null);
    const r: any = await sendFn({ data: { model, messages: next.slice(-20) } });
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    if (!r.ok) { setMsgs((m) => [...m, { role: "assistant", content: `Error: ${r.error}` }]); return; }
    const cost = Number(r.costTokens ?? 0);
    if (Number.isFinite(cost)) setLastCost(cost);
    setMsgs((m) => [...m, { role: "assistant", content: r.text || "(empty response)" }]);
  }

  return (
    <div className="min-h-screen">
      <SiteHeader tokens={tokens} />
      <main className="mx-auto max-w-4xl px-5 py-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Session / Chat</p>
        <h1 className="mt-3 font-display text-3xl font-bold uppercase sm:text-4xl">Model console</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Calls are billed by measured prompt and response size, multiplied by the model rate. Same balance as your API keys.
        </p>

        <div className="mt-8 grid gap-px border border-border bg-border md:grid-cols-[1fr_auto]">
          <div className="bg-card p-4">
            <label htmlFor="model" className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Model</label>
            <select id="model" className="mt-2 w-full border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary" value={model} onChange={(e) => setModel(e.target.value)}>
              {Object.entries(MODELS).map(([id, m]) => <option key={id} value={id}>{m.label} · {id} x{m.multiplier}</option>)}
            </select>
          </div>
          <div className="bg-card p-4 md:w-56">
            <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Rate / balance</p>
            <p className="mt-2 font-mono text-sm tabular"><span className="text-primary">x{active?.multiplier ?? 1}</span> · {tokens.toLocaleString("en-US")} TK</p>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              Reserve ~{estimate.toLocaleString("en-US")} TK{lastCost !== null ? ` · last ${lastCost.toLocaleString("en-US")} TK` : ""}
            </p>
          </div>
        </div>

        <div className="mt-4 min-h-[52vh] border border-border bg-card p-5">
          {msgs.map((m, i) => (
            <article key={i} className="mb-5 border-l-2 border-border pl-4 last:mb-0" style={{ borderLeftColor: m.role === "user" ? "var(--primary)" : "var(--border)" }}>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{m.role === "user" ? "You" : model}</p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{m.content}</p>
            </article>
          ))}
          {busy && <p className="font-mono text-xs text-muted-foreground">Waiting for model...</p>}
        </div>

        <div className="mt-4 flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask something..." aria-label="Message"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
          <Button onClick={() => void send()} disabled={busy || !input.trim()}>Send</Button>
        </div>
      </main>
    </div>
  );
}
