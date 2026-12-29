import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { MODELS, usdPerMillionTokens, REWARD_TOKENS_PER_AD, PREMIUM_UNLOCK_INVITES, PREMIUM_UNLOCK_ADS } from "@/lib/rules";
import { formatUsd } from "@/lib/money";

export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "API Docs — Videotron" },
      { name: "description", content: "Call AI models with your Videotron API key. Models, pricing per call, and code examples." },
      { property: "og:title", content: "Videotron API Docs" },
      { property: "og:description", content: "OpenAI-compatible chat API paid with AI credit you earn watching ads." },
    ],
  }),
  component: Docs,
});

function Code({ children }: { children: string }) {
  return <pre className="aperture overflow-x-auto rounded-[6px] p-5 font-mono text-[12px] leading-6 text-signal/90">{children}</pre>;
}

function Docs() {
  const [origin, setOrigin] = useState("https://videotron.dev");
  useEffect(() => setOrigin(window.location.origin), []);
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-5 py-14">
        <p className="eyebrow text-primary">/docs</p>
        <h1 className="mt-3 font-display text-[36px] font-semibold md:text-[48px]">API reference</h1>
        <p className="mt-4 max-w-2xl text-[14px] leading-7 text-muted-foreground">OpenAI-compatible chat endpoint. Every call spends your balance. Earn {formatUsd(REWARD_TOKENS_PER_AD)} per ad, with no daily limit. API keys are free to create from your dashboard.</p>

        <h2 className="mt-14 font-display text-[22px] font-semibold">Models</h2>
        <p className="mt-2 text-[13px] text-muted-foreground">Prices are per 1M tokens, input and output billed the same, taken from your credit balance ($1 = 10,000 credit tokens). Premium models unlock after {PREMIUM_UNLOCK_INVITES} invites and {PREMIUM_UNLOCK_ADS} watched ads.</p>
        <div className="panel mt-5 overflow-hidden">
          {Object.entries(MODELS).map(([id, m]) => (
            <div key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b px-5 py-4 last:border-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><span className="font-display text-[15px] font-semibold">{m.label}</span>{"locked" in m && m.locked && <span className="border border-hot/40 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-hot">Locked</span>}{m.provider === "opencode" && <span className="border border-primary/40 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-primary">OpenCode</span>}</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">{id}</div>
                <div className="text-[13px] text-muted-foreground">{m.desc}</div>
              </div>
              <div className="shrink-0 border border-border bg-secondary px-3 py-1 font-mono text-[11px] tabular text-primary">${usdPerMillionTokens(id as keyof typeof MODELS)} / 1M tokens</div>
            </div>
          ))}
        </div>

        <h2 className="mt-14 font-display text-[22px] font-semibold">Chat completions</h2>
        <p className="mt-2 text-muted-foreground">POST <span className="font-mono text-foreground">{origin}/api/public/v1/chat/completions</span></p>
        <div className="mt-5 space-y-4">
          <Code>{`curl ${origin}/api/public/v1/chat/completions \\
  -H "Authorization: Bearer vt_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"big-pickle","messages":[{"role":"user","content":"Hello!"}]}'`}</Code>
          <Code>{`// JavaScript (works with the OpenAI SDK too: set baseURL)
const r = await fetch("${origin}/api/public/v1/chat/completions", {
  method: "POST",
  headers: { Authorization: "Bearer " + process.env.VIDEOTRON_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ model: "videotron-pro", messages: [{ role: "user", content: "Write a haiku" }] }),
});
const data = await r.json();
console.log(data.choices[0].message.content, data.videotron.remaining_usd);`}</Code>
        </div>

        <h2 className="mt-14 font-display text-[22px] font-semibold">Errors &amp; limits</h2>
        <ul className="mt-4 space-y-2 text-muted-foreground">
          <li><span className="font-mono text-foreground">400</span> — malformed JSON, unknown model or bad messages</li>
          <li><span className="font-mono text-foreground">401</span> — missing, invalid or revoked key</li>
          <li><span className="font-mono text-foreground">402</span> — not enough balance, go watch more ads</li>
          <li><span className="font-mono text-foreground">409</span> — that <span className="font-mono text-foreground">Idempotency-Key</span> was already charged</li>
          <li><span className="font-mono text-foreground">429</span> — rate limited, retry after the <span className="font-mono text-foreground">Retry-After</span> header</li>
          <li><span className="font-mono text-foreground">502</span> — the model provider was busy; the call is refunded automatically</li>
          <li>List models: <span className="font-mono text-foreground">GET /api/public/v1/models</span> (add <span className="font-mono text-foreground">?upstream=1&amp;q=deepseek</span> to search the full OpenCode catalog)</li>
        </ul>

        <h2 className="mt-14 font-display text-[22px] font-semibold">Streaming</h2>
        <p className="mt-2 text-muted-foreground">Add <span className="font-mono text-foreground">"stream": true</span> to receive OpenAI-style server-sent events. The final <span className="font-mono text-foreground">[DONE]</span> arrives after the charge is recorded; a failed stream is refunded.</p>
        <Code>{`curl -N ${origin}/api/public/v1/chat/completions \\
  -H "Authorization: Bearer vt_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"hy4-flash","stream":true,"messages":[{"role":"user","content":"Count to 3"}]}'`}</Code>

        <h2 className="mt-14 font-display text-[22px] font-semibold">Idempotency &amp; quotas</h2>
        <p className="mt-2 text-muted-foreground">Send an <span className="font-mono text-foreground">Idempotency-Key</span> header (or <span className="font-mono text-foreground">x-request-id</span>) with a retried request. The same key is only charged once; resending returns <span className="font-mono text-foreground">409</span> without spending again.</p>
        <ul className="mt-3 space-y-2 text-muted-foreground">
          <li>60 requests / minute per API key</li>
          <li>120 requests / minute per account</li>
          <li>600 requests / minute per IP</li>
        </ul>

        <h2 className="mt-14 font-display text-[22px] font-semibold">Account</h2>
        <p className="mt-2 text-muted-foreground">Check your balance, keys and recent charges with the same key.</p>
        <Code>{`curl ${origin}/api/public/v1/account \\
  -H "Authorization: Bearer vt_live_YOUR_KEY"`}</Code>
      </main>
    </div>
  );
}
