import { useState } from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/track";

const MODEL = "gpt-5.4-nano";

function snippets(base: string, key: string) {
  return {
    curl: `curl ${base}/api/public/v1/chat/completions \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${MODEL}","messages":[{"role":"user","content":"Say hello"}]}'`,
    python: `from openai import OpenAI

client = OpenAI(api_key="${key}", base_url="${base}/api/public/v1")
r = client.chat.completions.create(
    model="${MODEL}",
    messages=[{"role": "user", "content": "Say hello"}],
)
print(r.choices[0].message.content)`,
    js: `import OpenAI from "openai";

const client = new OpenAI({ apiKey: "${key}", baseURL: "${base}/api/public/v1" });
const r = await client.chat.completions.create({
  model: "${MODEL}",
  messages: [{ role: "user", content: "Say hello" }],
});
console.log(r.choices[0].message.content);`,
  } as const;
}

/** Copy-paste code with the user's real key (when just created) plus a one-click real API request. */
export function QuickStart({ origin, apiKey }: { origin: string; apiKey: string | null }) {
  const [tab, setTab] = useState<"curl" | "python" | "js">("curl");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  const code = snippets(origin || "https://videotron.dev", apiKey ?? "YOUR_KEY")[tab];

  async function test() {
    if (!apiKey) return;
    setBusy(true); setOut(null); track("api_test_click");
    try {
      const r = await fetch("/api/public/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "Say hello in five words." }], max_tokens: 40 }),
      });
      const j = await r.json();
      if (r.ok) { track("api_test_ok"); setOut({ ok: true, text: `${j.choices?.[0]?.message?.content ?? ""}  ·  cost $${Number(j.videotron?.cost_usd ?? 0).toFixed(4)}` }); }
      else { track("api_test_fail", { status: r.status }); setOut({ ok: false, text: j.error?.message ?? `HTTP ${r.status}` }); }
    } catch { setOut({ ok: false, text: "Network error" }); }
    finally { setBusy(false); }
  }

  return (
    <div className="mt-6 border border-border bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <p className="eyebrow">Quick start · works with any OpenAI SDK</p>
        <div className="flex gap-1">
          {(["curl", "python", "js"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] ${tab === t ? "bg-foreground text-card" : "text-muted-foreground hover:text-foreground"}`}>{t === "js" ? "node" : t}</button>
          ))}
        </div>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-[11.5px] leading-6"><code>{code}</code></pre>
      <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
        <Button size="sm" variant="outline" onClick={() => { track("snippet_copied", { tab }); void navigator.clipboard.writeText(code); toast.success("Copied"); }}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy code</Button>
        {apiKey ? <Button size="sm" onClick={test} disabled={busy}>{busy ? "Sending…" : "Send a test request now"}</Button> : <span className="text-xs text-muted-foreground">Create a key to get code with your key filled in.</span>}
        {out && <span className={`text-xs ${out.ok ? "text-primary" : "text-hot"}`}>{out.ok ? "✓ " : "✕ "}{out.text}</span>}
      </div>
    </div>
  );
}
