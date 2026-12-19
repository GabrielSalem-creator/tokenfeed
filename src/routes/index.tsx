import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { fetchMe } from "@/lib/auth-client";
import { INVITER_BONUS_TOKENS, INVITED_BONUS_TOKENS, MODELS, REWARD_TOKENS_PER_AD, SIGNUP_BONUS_TOKENS, DAILY_AD_LIMIT } from "@/lib/rules";
import { updateProfile } from "@/lib/api/platform.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Videotron — Get paid in AI tokens to watch tech ads" },
      { name: "description", content: "Watch real tech ads, prove you watched, and spend the AI tokens on model calls. No skips, no ads-you-didn't-choose — just real attention, real tokens." },
      { property: "og:title", content: "Videotron: Get paid to watch." },
      { property: "og:description", content: `${REWARD_TOKENS_PER_AD.toLocaleString()} tokens per verified ad. Spend them in chat or through an OpenAI-compatible API.` },
    ],
  }),
  component: Index,
});

const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);

const SURVEY_KEY = "videotron_survey";

type Survey = { role?: string; interests?: string; device?: string };

const ROLES = [
  { id: "student", label: "Student" },
  { id: "professional", label: "Professional" },
  { id: "creator", label: "Creator" },
  { id: "builder", label: "Builder" },
  { id: "other", label: "Other" },
];
const INTERESTS = [
  { id: "ai", label: "AI" },
  { id: "software", label: "Software" },
  { id: "gadgets", label: "Gadgets" },
  { id: "crypto", label: "Crypto" },
  { id: "design", label: "Design" },
];
const DEVICES = [
  { id: "iphone", label: "iPhone" },
  { id: "android", label: "Android" },
  { id: "desktop", label: "Desktop" },
  { id: "tablet", label: "Tablet" },
];

function Index() {
  const nav = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [tokens, setTokens] = useState<number | null>(null);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [survey, setSurvey] = useState<Survey>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const updateFn = useServerFn(updateProfile);

  useEffect(() => {
    let alive = true;
    (async () => {
      const me = await fetchMe();
      if (!alive) return;
      setSignedIn(!!me.user);
      if (me.user) setTokens(Number(me.user.credits ?? 0));
      // Load any survey already in localStorage.
      try {
        const raw = localStorage.getItem(SURVEY_KEY);
        if (raw) setSurvey(JSON.parse(raw) as Survey);
      } catch { /* ignore */ }
    })();
    return () => { alive = false; };
  }, []);

  const answer = (q: keyof Survey, value: string) => {
    setSurvey((s) => ({ ...s, [q]: value }));
    // Auto-advance through the 3 questions.
    if (step === 1 && value) setStep(2);
    else if (step === 2 && value) setStep(3);
    else if (step === 3 && value) setStep(4);
  };

  const isComplete = !!survey.role && !!survey.interests && !!survey.device;

  const saveProfile = async () => {
    if (!signedIn) {
      try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); } catch { /* ignore */ }
      setSaved(true);
      return;
    }
    setSaving(true);
    try {
      const r = await updateFn({ data: { profile: JSON.stringify(survey) } });
      if (r.ok) {
        try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); } catch { /* ignore */ }
        setSaved(true);
      }
    } catch { /* error handled below */ } finally {
      setSaving(false);
    }
  };

  const goWatch = () => {
    if (!signedIn) {
      nav({ to: "/auth", search: { next: "/watch" } });
    } else {
      nav({ to: "/watch" });
    }
  };

  const questionData = [
    { q: "role" as keyof Survey, t: "What best describes you?", opts: ROLES },
    { q: "interests" as keyof Survey, t: "What tech interests you most?", opts: INTERESTS },
    { q: "device" as keyof Survey, t: "Main device you watch on?", opts: DEVICES },
  ] as const;
  const current = questionData[step - 1];

  return (
    <div className="min-h-screen">
      <SiteHeader tokens={signedIn ? tokens : null} />

      {/* Hero */}
      <section className="border-b border-border bg-hero">
        <div className="mx-auto grid max-w-5xl gap-10 px-5 py-16 md:grid-cols-[1fr_1fr] md:items-start md:py-24 lg:py-32">
          <div className="animate-vt-rise space-y-6">
            <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Videotron · Attention economy</p>
            <h1 className="mt-2 font-display text-5xl font-extrabold leading-[0.92] sm:text-6xl lg:text-[6rem]">
              Get paid in AI tokens<br />
              for watching tech ads.
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
              Watch a short video from a real tech company, describe what you saw in your own words,
              and earn <span className="text-foreground tabular">{compact(REWARD_TOKENS_PER_AD)} tokens</span>
              per verified ad. Spend them in site chat or through an OpenAI-compatible API.
            </p>

            {/* Survey */}
            <div className="mt-8 border border-border bg-card shadow-card p-6 md:p-8 space-y-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded bg-primary" /> Tell us about you
              </p>
              {step <= 3 && current && (
                <>
                  <p className="font-display text-xl font-bold uppercase">{current.t}</p>
                  <div className="mt-4 grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {current.opts.map((o) => (
                      <Button
                        key={o.id}
                        variant={survey[current.q] === o.id ? "default" : "outline"}
                        size="sm"
                        className="w-full h-14 font-mono text-xs uppercase tracking-widest leading-none whitespace-nowrap"
                        onClick={() => answer(current.q, o.id)}
                      >
                        {o.label}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    Question {step} of 3
                  </p>
                </>
              )}
              {step === 4 && (
                <div className="text-center">
                  <p className="font-display text-xl font-bold uppercase">Profile ready.</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {survey.role} · {survey.interests} · {survey.device}
                  </p>
                  <Button
                    variant="hero"
                    size="sm"
                    disabled={saving}
                    onClick={saveProfile}
                    className="mt-5 w-full sm:w-auto"
                  >
                    {saving ? "Saving…" : saved ? "Profile saved" : "Save profile"}
                  </Button>
                </div>
              )}
            </div>

            <div className="mt-10 flex flex-wrap gap-3">
              <Button variant="hero" size="xl" onClick={goWatch}>
                {signedIn ? "Go to watch" : "Sign in & start watching"}
              </Button>
              <Button size="xl" variant="outline" asChild><Link to="/docs">Read the API docs</Link></Button>
            </div>

            <dl className="mt-12 grid grid-cols-3 border-t border-border pt-6">
              <Stat value={compact(REWARD_TOKENS_PER_AD)} label="tokens / ad" />
              <Stat value="60s" label="proof of watch" />
              <Stat value={String(Object.keys(MODELS).length)} label="live models" />
            </dl>
          </div>

          <div className="hidden md:block">
            <SessionPanel />
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-5xl px-5 py-20 md:py-28">
        <div className="flex items-baseline justify-between gap-6 border-b border-border pb-5">
          <h2 className="font-display text-3xl font-bold uppercase sm:text-4xl">The loop</h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">How it works</span>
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

      {/* Invite */}
      <section className="border-y border-border bg-card">
        <div className="mx-auto grid max-w-5xl gap-8 px-5 py-16 md:grid-cols-[1fr_auto] md:items-end">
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

      {/* Model access */}
      <section className="mx-auto max-w-5xl px-5 py-20">
        <div className="flex items-baseline justify-between gap-6 border-b border-border pb-5">
          <h2 className="font-display text-3xl font-bold uppercase sm:text-4xl">Model access</h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">OpenAI-compatible</span>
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
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-5 py-8 font-mono text-[11px] uppercase tracking-widest text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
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
