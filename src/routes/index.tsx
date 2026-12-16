import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { INVITER_BONUS_TOKENS, INVITED_BONUS_TOKENS, MODELS, REWARD_TOKENS_PER_AD, SIGNUP_BONUS_TOKENS, DAILY_AD_LIMIT } from "@/lib/rules";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Videotron — Watch tech ads, earn AI tokens" },
      { name: "description", content: "Watch real tech ads, prove you watched, and spend the AI tokens on model calls." },
      { property: "og:title", content: "Videotron: Watch. Verify. Get tokens." },
      { property: "og:description", content: `${REWARD_TOKENS_PER_AD.toLocaleString()} tokens per verified ad. Spend them with an API key or in chat.` },
    ],
  }),
  component: Index,
});

const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);

function Index() {
  return (
    <div className="min-h-screen">
      <SiteHeader />

      <section className="border-b border-border bg-hero">
        <div className="mx-auto grid max-w-6xl gap-14 px-5 py-16 md:grid-cols-[1.05fr_.95fr] md:items-center md:py-24">
          <div className="animate-vt-rise">
            <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Attention, metered</p>
            <h1 className="mt-6 font-display text-5xl font-extrabold leading-[0.93] sm:text-6xl lg:text-[5.2rem]">
              Watch.<br />Verify.<br />Get tokens.
            </h1>
            <p className="mt-7 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Videotron pays you in AI tokens for real attention. Watch a tech ad for a minute, describe what you saw, and
              <span className="text-foreground"> {compact(REWARD_TOKENS_PER_AD)} tokens </span>
              land in your balance. Spend them in chat or through an OpenAI-compatible API.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Button variant="hero" size="xl" asChild><Link to="/watch">Start earning</Link></Button>
              <Button size="xl" variant="outline" asChild><Link to="/docs">Read the API docs</Link></Button>
            </div>
            <dl className="mt-12 grid grid-cols-3 border-t border-border pt-5">
              <Stat value={compact(REWARD_TOKENS_PER_AD)} label="tokens / ad" />
              <Stat value="60s" label="proof of watch" />
              <Stat value={String(Object.keys(MODELS).length)} label="live models" />
            </dl>
          </div>
          <SessionPanel />
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-20 md:py-28">
        <div className="flex items-baseline justify-between gap-6 border-b border-border pb-5">
          <h2 className="font-display text-3xl font-bold uppercase sm:text-4xl">The loop</h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">02 / How it works</span>
        </div>
        <div className="grid gap-px bg-border md:grid-cols-3">
          {[
            { n: "01", t: "Watch", d: "A short video from a tech company plays. The session is stamped on our server when it starts." },
            { n: "02", t: "Prove", d: "Heartbeats confirm the tab stayed visible. In your own words, tell us what the product does." },
            { n: "03", t: "Spend", d: "Tokens move to your balance. Use them in site chat or with your own API key against live models." },
          ].map((s) => (
            <article key={s.n} className="bg-background p-7">
              <p className="font-mono text-xs text-primary">{s.n}</p>
              <h3 className="mt-6 font-display text-2xl font-bold uppercase">{s.t}</h3>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{s.d}</p>
            </article>
          ))}
        </div>
        <p className="mt-5 font-mono text-[11px] leading-relaxed text-muted-foreground">
          Up to {DAILY_AD_LIMIT} rewarded views per day. One human account, one device. No skips, no pasted answers, no automation.
        </p>
      </section>

      <section className="border-y border-border bg-card">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-16 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Invite</p>
            <h2 className="mt-4 max-w-2xl font-display text-3xl font-bold uppercase leading-tight sm:text-4xl">
              Bring a builder. {fmt(INVITER_BONUS_TOKENS)} tokens each.
            </h2>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground">
              Your invite link gives a new person {fmt(INVITED_BONUS_TOKENS)} tokens when they sign up on a real device, and the same amount goes to you.
              Everyone starts with {fmt(SIGNUP_BONUS_TOKENS)} tokens just for creating an account.
            </p>
          </div>
          <Button variant="hero" size="xl" asChild><Link to="/auth">Get your invite link</Link></Button>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-20">
        <div className="flex items-baseline justify-between gap-6 border-b border-border pb-5">
          <h2 className="font-display text-3xl font-bold uppercase sm:text-4xl">Model access</h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">04 / OpenAI-compatible</span>
        </div>
        <div className="divide-y border-x border-b">
          {Object.entries(MODELS).slice(0, 6).map(([id, m]) => (
            <div key={id} className="grid grid-cols-[1fr_auto] items-center gap-4 px-5 py-4 sm:grid-cols-[1fr_auto_auto]">
              <div className="min-w-0">
                <p className="font-display text-sm font-bold uppercase">{m.label}</p>
                <p className="truncate font-mono text-[11px] text-muted-foreground">{id}</p>
              </div>
              <p className="hidden text-sm text-muted-foreground sm:block">{m.desc}</p>
              <p className="font-mono text-xs tabular text-primary">x{m.multiplier} tokens</p>
            </div>
          ))}
        </div>
        <p className="mt-5 font-mono text-[11px] text-muted-foreground">
          Charges follow measured input + output tokens and the model multiplier. Failed calls are refunded.
        </p>
        <Button variant="outline" className="mt-6" asChild><Link to="/docs">See all models and endpoints</Link></Button>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 font-mono text-[11px] uppercase tracking-widest text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Videotron</span>
          <div className="flex gap-5">
            <Link to="/watch" className="hover:text-foreground">Watch</Link>
            <Link to="/chat" className="hover:text-foreground">Chat</Link>
            <Link to="/docs" className="hover:text-foreground">Docs</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="border-l border-border pl-3 first:border-0 first:pl-0">
      <dt className="font-mono text-lg font-semibold tabular text-foreground sm:text-2xl">{value}</dt>
      <dd className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{label}</dd>
    </div>
  );
}

function SessionPanel() {
  return (
    <div className="border border-border bg-card shadow-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-3 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        <span>Session / preview</span>
        <span className="text-primary">Preview</span>
      </div>
      <div className="p-5 sm:p-7">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Now playing</p>
        <p className="mt-2 font-display text-2xl font-bold uppercase">Tech ad 01</p>
        <div className="mt-8 flex items-end justify-between">
          <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">Watch time</span>
          <span className="font-mono text-3xl tabular">60s</span>
        </div>
        <div className="mt-2 h-1 w-full bg-secondary"><div className="h-full w-full bg-primary" /></div>
        <dl className="mt-8 divide-y border-y border-border font-mono text-xs">
          <Row k="Proof" v="Typed answer" />
          <Row k="Device" v="Verified" />
          <Row k="Payout" v={`+${compact(REWARD_TOKENS_PER_AD)} TK`} accent />
        </dl>
        <div className="mt-6 border-l-2 border-primary bg-background px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
          POST /api/public/v1/chat/completions<br />
          <span className="text-primary">Authorization: Bearer vt_live_…</span>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between py-3">
      <dt className="uppercase tracking-widest text-muted-foreground">{k}</dt>
      <dd className={`tabular ${accent ? "text-primary" : "text-foreground"}`}>{v}</dd>
    </div>
  );
}
