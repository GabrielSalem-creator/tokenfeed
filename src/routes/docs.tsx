import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { MODELS, REWARD_PER_AD, DAILY_AD_LIMIT } from "@/lib/rules";

export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "API Docs — TokenFeed" },
      { name: "description", content: "Call AI models with your TokenFeed API key. Models, pricing per call, and code examples." },
      { property: "og:title", content: "TokenFeed API Docs" },
      { property: "og:description", content: "OpenAI-compatible chat API paid with tokens you earn watching ads." },
    ],
  }),
  component: Docs,
});

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto rounded-2xl border bg-card p-5 font-mono text-[13px] leading-relaxed text-muted-foreground">{children}</pre>;
}

function Docs() {
  const [origin, setOrigin] = useState("https://tokenfeed.gabriel-salem2008.workers.dev");
  useEffect(() => setOrigin(window.location.origin), []);
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-4 py-16">
        <p className="font-mono text-sm text-primary">/docs</p>
        <h1 className="mt-2 text-4xl font-black md:text-5xl">API reference</h1>
        <p className="mt-4 text-lg text-muted-foreground">OpenAI-compatible chat endpoint. Every call spends tokens from your balance. Earn {REWARD_PER_AD.toLocaleString()} per ad, up to {DAILY_AD_LIMIT} ads per day.</p>

        <h2 className="mt-14 text-2xl font-bold">Models</h2>
        <div className="mt-5 overflow-hidden rounded-2xl border">
          {Object.entries(MODELS).map(([id, m]) => (
            <div key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b px-5 py-4 last:border-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{m.label}</span>{m.provider === "opencode" && <span className="rounded-full border border-primary/40 px-2 py-0.5 text-[11px] text-primary">OpenCode</span>}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">{id}</div>
                <div className="text-sm text-muted-foreground">{m.desc}</div>
              </div>
              <div className="shrink-0 rounded-full bg-secondary px-3 py-1 font-mono text-sm"><span className="text-primary">◆</span> {m.cost} / call</div>
            </div>
          ))}
        </div>

        <h2 className="mt-14 text-2xl font-bold">Chat completions</h2>
        <p className="mt-2 text-muted-foreground">POST <span className="font-mono text-foreground">{origin}/api/public/v1/chat/completions</span></p>
        <div className="mt-5 space-y-4">
          <Code>{`curl ${origin}/api/public/v1/chat/completions \\
  -H "Authorization: Bearer tf_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"big-pickle","messages":[{"role":"user","content":"Hello!"}]}'`}</Code>
          <Code>{`// JavaScript (works with the OpenAI SDK too: set baseURL)
const r = await fetch("${origin}/api/public/v1/chat/completions", {
  method: "POST",
  headers: { Authorization: "Bearer " + process.env.TOKENFEED_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ model: "tokenfeed-pro", messages: [{ role: "user", content: "Write a haiku" }] }),
});
const data = await r.json();
console.log(data.choices[0].message.content, data.tokenfeed.remaining_credits);`}</Code>
        </div>

        <h2 className="mt-14 text-2xl font-bold">Errors & limits</h2>
        <ul className="mt-4 space-y-2 text-muted-foreground">
          <li><span className="font-mono text-foreground">401</span> — missing, invalid or revoked key</li>
          <li><span className="font-mono text-foreground">402</span> — not enough tokens, go watch more ads</li>
          <li><span className="font-mono text-foreground">429</span> — rate limited, retry shortly</li>
          <li>List models: <span className="font-mono text-foreground">GET /api/public/v1/models</span></li>
        </ul>
      </main>
    </div>
  );
}
