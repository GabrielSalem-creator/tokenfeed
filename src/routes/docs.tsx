import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { MODELS, REWARD_TOKENS_PER_AD, DAILY_AD_LIMIT } from "@/lib/rules";
import { formatUsd } from "@/lib/money";

export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "API Docs — Videotron" },
      { name: "description", content: "Call AI models with your Videotron API key. Models, pricing per call, and code examples." },
      { property: "og:title", content: "Videotron API Docs" },
      { property: "og:description", content: "OpenAI-compatible chat API paid with cash you earn watching ads." },
    ],
  }),
  component: Docs,
});

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto rounded-2xl border bg-card p-5 font-mono text-[13px] leading-relaxed text-muted-foreground">{children}</pre>;
}

function Docs() {
  const [origin, setOrigin] = useState("https://videotron.dev");
  useEffect(() => setOrigin(window.location.origin), []);
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-16">
        <p className="font-mono text-sm text-primary">/docs</p>
        <h1 className="mt-2 text-4xl font-black md:text-5xl">API reference</h1>
        <p className="mt-4 text-lg text-muted-foreground">OpenAI-compatible chat endpoint. Every call spends your balance. Earn {formatUsd(REWARD_TOKENS_PER_AD)} per ad, up to {DAILY_AD_LIMIT} ads per day. API keys require Discord sign-in.</p>

        <h2 className="mt-14 text-2xl font-bold">Models</h2>
        <div className="mt-5 overflow-hidden rounded-2xl border">
          {Object.entries(MODELS).map(([id, m]) => (
            <div key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b px-5 py-4 last:border-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{m.label}</span>{m.provider === "opencode" && <span className="rounded-full border border-primary/40 px-2 py-0.5 text-[11px] text-primary">OpenCode</span>}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">{id}</div>
                <div className="text-sm text-muted-foreground">{m.desc}</div>
              </div>
              <div className="shrink-0 border border-border bg-secondary px-3 py-1 font-mono text-xs tabular text-primary">x{m.multiplier} rate</div>
            </div>
          ))}
        </div>

        <h2 className="mt-14 text-2xl font-bold">Chat completions</h2>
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

        <h2 className="mt-14 text-2xl font-bold">Errors &amp; limits</h2>
        <ul className="mt-4 space-y-2 text-muted-foreground">
          <li><span className="font-mono text-foreground">400</span> — malformed JSON, unknown model or bad messages</li>
          <li><span className="font-mono text-foreground">401</span> — missing, invalid or revoked key</li>
          <li><span className="font-mono text-foreground">402</span> — not enough balance, go watch more ads</li>
          <li><span className="font-mono text-foreground">409</span> — that <span className="font-mono text-foreground">Idempotency-Key</span> was already charged</li>
          <li><span className="font-mono text-foreground">429</span> — rate limited, retry after the <span className="font-mono text-foreground">Retry-After</span> header</li>
          <li><span className="font-mono text-foreground">502</span> — the model provider was busy; the call is refunded automatically</li>
          <li>List models: <span className="font-mono text-foreground">GET /api/public/v1/models</span> (add <span className="font-mono text-foreground">?upstream=1&amp;q=deepseek</span> to search the full OpenCode catalog)</li>
        </ul>

        <h2 className="mt-14 text-2xl font-bold">Streaming</h2>
        <p className="mt-2 text-muted-foreground">Add <span className="font-mono text-foreground">"stream": true</span> to receive OpenAI-style server-sent events. The final <span className="font-mono text-foreground">[DONE]</span> arrives after the charge is recorded; a failed stream is refunded.</p>
        <Code>{`curl -N ${origin}/api/public/v1/chat/completions \\
  -H "Authorization: Bearer vt_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"hy4-flash","stream":true,"messages":[{"role":"user","content":"Count to 3"}]}'`}</Code>

        <h2 className="mt-14 text-2xl font-bold">Idempotency &amp; quotas</h2>
        <p className="mt-2 text-muted-foreground">Send an <span className="font-mono text-foreground">Idempotency-Key</span> header (or <span className="font-mono text-foreground">x-request-id</span>) with a retried request. The same key is only charged once; resending returns <span className="font-mono text-foreground">409</span> without spending again.</p>
        <ul className="mt-3 space-y-2 text-muted-foreground">
          <li>60 requests / minute per API key</li>
          <li>120 requests / minute per account</li>
          <li>600 requests / minute per IP</li>
        </ul>

        <h2 className="mt-14 text-2xl font-bold">Account</h2>
        <p className="mt-2 text-muted-foreground">Check your balance, keys and recent charges with the same key.</p>
        <Code>{`curl ${origin}/api/public/v1/account \\
  -H "Authorization: Bearer vt_live_YOUR_KEY"`}</Code>
      </main>
    </div>
  );
}
