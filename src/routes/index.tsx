import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, useRef, useCallback } from "react";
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
      { name: "description", content: "Watch real tech ads, prove you watched, and spend the AI tokens on model calls. Real attention, real tokens." },
      { property: "og:title", content: "Videotron: Get paid to watch." },
      { property: "og:description", content: `${REWARD_TOKENS_PER_AD.toLocaleString()} tokens per verified ad. Spend them in chat or through an OpenAI-compatible API.` },
    ],
  }),
  component: Index,
});

const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);

const SURVEY_KEY = "videotron_survey";
const SURVEY_SEEN_KEY = "videotron_survey_seen";

type Survey = { role?: string; interests?: string[]; device?: string };

const ROLES = [
  { id: "student", label: "Student", desc: "Learning & side projects" },
  { id: "professional", label: "Professional", desc: "Work & career" },
  { id: "creator", label: "Creator", desc: "Content & media" },
  { id: "builder", label: "Builder", desc: "Coding & products" },
  { id: "other", label: "Other", desc: "Just browsing" },
];
const INTERESTS = [
  { id: "ai", label: "AI", desc: "Artificial intelligence" },
  { id: "software", label: "Software", desc: "Apps & tools" },
  { id: "gadgets", label: "Gadgets", desc: "Hardware & gear" },
  { id: "crypto", label: "Crypto", desc: "Web3 & tokens" },
  { id: "design", label: "Design", desc: "UI & visuals" },
];
const DEVICES = [
  { id: "iphone", label: "iPhone", desc: "Mobile first" },
  { id: "android", label: "Android", desc: "Mobile first" },
  { id: "desktop", label: "Desktop", desc: "Mac / PC" },
  { id: "tablet", label: "Tablet", desc: "iPad & slates" },
];

const QUESTIONS = [
  { q: "role" as keyof Survey, t: "Who are you?", sub: "Pick one so we get you the right ads.", opts: ROLES, multi: false },
  { q: "interests" as keyof Survey, t: "What interests you?", sub: "Pick all that fit. We'll match what you care about.", opts: INTERESTS, multi: true },
  { q: "device" as keyof Survey, t: "Main device?", sub: "So videos load and look great.", opts: DEVICES, multi: false },
] as const;

function Index() {
  const nav = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [tokens, setTokens] = useState<number | null>(null);
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [survey, setSurvey] = useState<Survey>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const updateFn = useServerFn(updateProfile);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SURVEY_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Survey;
        if (p && typeof p === "object") {
          const next: Survey = {};
          if (typeof p.role === "string") next.role = p.role;
          if (Array.isArray(p.interests)) next.interests = p.interests.filter((x): x is string => typeof x === "string");
          if (typeof p.device === "string") next.device = p.device;
          setSurvey(next);
        }
      }
    } catch {}
  }, []);

  const surveyRef = useRef<Survey>({});
  useEffect(() => { surveyRef.current = survey; }, [survey]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const me = await fetchMe();
      if (!alive) return;
      setSignedIn(!!me.user);
      if (me.user) setTokens(Number(me.user.credits ?? 0));
    })();
    return () => { alive = false; };
  }, []);

  // Open survey on first visit; CTA also opens it.
  useEffect(() => {
    try {
      const seen = localStorage.getItem(SURVEY_SEEN_KEY);
      const done = localStorage.getItem(SURVEY_KEY);
      if (!seen && !done) {
        const t = setTimeout(() => setSurveyOpen(true), 350);
        return () => clearTimeout(t);
      }
    } catch {}
    return;
  }, []);

  const answer = useCallback((q: keyof Survey, value: string) => {
    setSurvey((s) => {
      let nextState: Survey;
      if (q === "interests") {
        const cur = Array.isArray(s.interests) ? s.interests : [];
        const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
        nextState = { ...s, interests: next };
      } else {
        nextState = { ...s, [q]: value };
      }
      try { localStorage.setItem(SURVEY_KEY, JSON.stringify(nextState)); } catch {}
      return nextState;
    });
  }, []);

  const nextQuestion = () => {
    if (step < QUESTIONS.length - 1) setStep((s) => s + 1);
    else finishSurvey();
  };

  const finishSurvey = () => {
    const complete = !!survey.role && Array.isArray(survey.interests) && survey.interests.length > 0 && !!survey.device;
    if (!complete) return;
    try {
      localStorage.setItem(SURVEY_KEY, JSON.stringify(survey));
      localStorage.setItem(SURVEY_SEEN_KEY, "1");
    } catch { /* ignore */ }
    setSurveyOpen(false);
    if (signedIn) {
      void saveProfile();
    }
  };

  const saveProfile = async () => {
    setSaving(true);
    try {
      const r = await updateFn({ data: { profile: JSON.stringify(survey) } });
      if (r.ok) {
        try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); localStorage.setItem(SURVEY_SEEN_KEY, "1"); } catch { /* ignore */ }
        setSaved(true);
        setTimeout(() => { setSurveyOpen(false); nav({ to: "/watch" }); }, 350);
      }
    } catch { /* best effort */ } finally {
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

  const current = QUESTIONS[step]!;

  return (
    <div className="min-h-screen">
      <SiteHeader tokens={signedIn ? tokens : null} />

      {/* Hero */}
      <section className="border-b border-border bg-hero overflow-hidden">
        <div className="mx-auto max-w-6xl px-5 pb-8 pt-7 sm:pb-14 sm:pt-14 md:grid md:grid-cols-[1.05fr_0.95fr] md:items-end md:gap-10 md:py-24 lg:py-28">
          <div className="animate-vt-rise">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">Earn tokens for every ad</p>
            </div>

            <p className="mt-8 font-mono text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Watch tech ads. Earn AI credits.</p>
            <h1 className="mt-3 font-display text-[3.4rem] font-extrabold uppercase leading-[0.8] tracking-[-0.05em] text-foreground min-[390px]:text-[3.9rem] sm:text-6xl md:text-7xl lg:text-[6rem]">
              <span className="block text-primary">{compact(REWARD_TOKENS_PER_AD)}</span>
              <span className="mt-1 block text-[0.56em] leading-[0.92] tracking-[-0.03em] text-foreground">tokens<br className="sm:hidden" /> per ad</span>
            </h1>

            <p className="mt-5 max-w-[28rem] text-[15px] leading-7 text-muted-foreground sm:max-w-[32rem] sm:text-lg">
              Watch a real tech ad, answer one quick question, and spend the tokens on AI models.
            </p>

            <div className="mt-7 space-y-3">
              <Button
                variant="hero"
                size="xl"
                className="h-[56px] w-full justify-center rounded-xl px-6 text-[13px] shadow-none sm:w-auto sm:min-w-[280px]"
                onClick={() => { setSurveyOpen(true); setStep(0); }}
              >
                Start earning {compact(REWARD_TOKENS_PER_AD)} tokens
              </Button>
              <Button
                variant="outline"
                size="xl"
                className="h-[56px] w-full justify-center rounded-xl px-6 text-[13px] shadow-none sm:w-auto"
                onClick={() => {
                  const text = `GPT-6 access for free on Videotron. Watch real tech ads, earn AI tokens, use them on GPT-6 + more.`;
                  const url = window.location.origin;
                  window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}&related=GabSal8`, "_blank", "noopener,noreferrer,width=600,height=700");
                }}
              >
                Post on X
              </Button>
              <div className="flex items-center justify-between gap-4 sm:justify-start sm:gap-6">
                <button onClick={goWatch} className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground underline decoration-border underline-offset-4">
                  {signedIn ? "Open watch feed" : "I already have an account"}
                </button>
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">30 sec setup</span>
              </div>
            </div>

            <div className="mt-7 grid grid-cols-3 gap-2 border-t border-border pt-5">
              <div>
                <p className="font-mono text-[1.35rem] font-semibold tabular text-foreground sm:text-2xl">{compact(REWARD_TOKENS_PER_AD)}</p>
                <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">tokens / ad</p>
              </div>
              <div className="border-l border-border pl-3">
                <p className="font-mono text-[1.35rem] font-semibold tabular text-foreground sm:text-2xl">{compact(SIGNUP_BONUS_TOKENS)}</p>
                <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">signup bonus</p>
              </div>
              <div className="border-l border-border pl-3">
                <p className="font-mono text-[1.35rem] font-semibold tabular text-foreground sm:text-2xl">{DAILY_AD_LIMIT}</p>
                <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">ads / day</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              <span className="flex items-center gap-2"><span className="text-primary">●</span>No card</span>
              <span className="flex items-center gap-2"><span className="text-primary">●</span>Real verified views</span>
              <span className="flex items-center gap-2"><span className="text-primary">●</span>Spend on AI</span>
            </div>
          </div>

          <div className="mt-8 md:mt-0 md:pb-2">
            <div className="absolute -right-6 -top-6 hidden h-28 w-28 border border-primary/30 md:block" />
            <div className="absolute -left-4 bottom-10 hidden h-16 w-16 bg-primary/10 md:block" />
            <div className="hidden md:block">
              <SessionPanel />
            </div>

            {/* Mobile reward card */}
            <div className="md:hidden">
              <div className="border border-border bg-card p-5 shadow-card">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">After 1 verified ad</p>
                    <p className="mt-2 font-display text-4xl font-extrabold uppercase leading-none text-primary">+{compact(REWARD_TOKENS_PER_AD)}</p>
                    <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">tokens in your balance</p>
                  </div>
                  <div className="border border-primary/30 bg-primary/10 px-3 py-2 text-right">
                    <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">Payout</p>
                    <p className="mt-1 font-mono text-sm font-semibold tabular text-foreground">Real</p>
                  </div>
                </div>
                <div className="mt-5 space-y-3">
                  <div className="flex items-center justify-between border-t border-border pt-3 font-mono text-[11px]">
                    <span className="uppercase tracking-[0.14em] text-muted-foreground">1. Watch ad</span>
                    <span className="tabular text-foreground">~60s</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-3 font-mono text-[11px]">
                    <span className="uppercase tracking-[0.14em] text-muted-foreground">2. Answer question</span>
                    <span className="tabular text-foreground">10s</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-border pt-3 font-mono text-[11px]">
                    <span className="uppercase tracking-[0.14em] text-muted-foreground">3. Spend on AI</span>
                    <span className="tabular text-primary">Chat / API</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-6xl px-5 py-14 sm:py-20 md:py-28">
        <div className="flex items-end justify-between gap-6 border-b border-border pb-5">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">How it works</p>
            <h2 className="mt-3 font-display text-3xl font-extrabold uppercase leading-[0.95] sm:text-4xl">Three steps. Real tokens.</h2>
          </div>
        </div>
        <div className="grid gap-px bg-border md:grid-cols-3">
          {[
            { n: "01", t: "Watch", d: "A short tech ad plays. Your session is verified on our server while you watch." },
            { n: "02", t: "Prove", d: "Answer one simple question in your own words. No searching, no copy-paste." },
            { n: "03", t: "Spend", d: "Tokens land in your balance. Use them in chat or through the API." },
          ].map((s) => (
            <article key={s.n} className="bg-background p-6 sm:p-7">
              <p className="font-mono text-xs text-primary">{s.n}</p>
              <h3 className="mt-5 font-display text-2xl font-bold uppercase">{s.t}</h3>
              <p className="mt-3 text-sm leading-7 text-muted-foreground">{s.d}</p>
            </article>
          ))}
        </div>
        <p className="mt-5 font-mono text-[10px] uppercase leading-relaxed tracking-[0.14em] text-muted-foreground">
          Up to {DAILY_AD_LIMIT} rewarded ads/day · one real account · no bots
        </p>
      </section>

      {/* Invite */}
      <section className="border-y border-border bg-card">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-14 sm:py-16 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">Invite</p>
            <h2 className="mt-4 max-w-2xl font-display text-3xl font-extrabold uppercase leading-[0.95] sm:text-4xl">
              Bring a friend.<br />Both get {fmt(INVITER_BONUS_TOKENS)} tokens.
            </h2>
            <p className="mt-4 max-w-xl text-sm leading-7 text-muted-foreground">
              Share your link. When they sign up, you both get tokens. Everyone also starts with {fmt(SIGNUP_BONUS_TOKENS)} free signup tokens.
            </p>
          </div>
          <Button variant="hero" size="xl" className="h-14 w-full sm:w-auto" asChild><Link to="/auth">Get my invite link</Link></Button>
        </div>
      </section>

      {/* Model access */}
      <section className="mx-auto max-w-6xl px-5 py-14 sm:py-20">
        <div className="flex items-end justify-between gap-6 border-b border-border pb-5">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">Spend your tokens</p>
            <h2 className="mt-3 font-display text-3xl font-extrabold uppercase leading-[0.95] sm:text-4xl">Use real AI models</h2>
          </div>
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground sm:block">OpenAI-compatible API</span>
        </div>
        <div className="divide-y border-x border-b">
          {Object.entries(MODELS).slice(0, 6).map(([id, m]) => (
            <div key={id} className="grid grid-cols-[1fr_auto] items-center gap-4 px-4 py-4 sm:px-5 sm:grid-cols-[1fr_auto_auto]">
              <div className="min-w-0">
                <p className="font-display text-sm font-bold uppercase">{m.label}</p>
                <p className="truncate font-mono text-[10px] text-muted-foreground">{id}</p>
              </div>
              <p className="hidden text-sm text-muted-foreground sm:block">{m.desc}</p>
              <p className="font-mono text-[11px] tabular text-primary">x{m.multiplier}</p>
            </div>
          ))}
        </div>
        <p className="mt-5 max-w-2xl text-sm leading-7 text-muted-foreground">
          Tokens are charged by actual usage (input + output) times the model multiplier. If a call fails, you get refunded.
        </p>
        <Button variant="outline" className="mt-6 h-12 w-full sm:w-auto" asChild><Link to="/docs">See models & API docs</Link></Button>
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

      {/* iPhone-first survey popup */}
      {surveyOpen && (
        <SurveyPopup
          step={step}
          survey={survey}
          question={current}
          answered={current.multi ? (Array.isArray(survey[current.q]) && (survey[current.q] as string[]).length > 0) : !!survey[current.q]}
          onSelect={(v: string) => { answer(current.q as keyof Survey, v); }}
          onNext={nextQuestion}
          onSkip={() => { try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); localStorage.setItem(SURVEY_SEEN_KEY, "1"); } catch {} setSurveyOpen(false); goWatch(); }}
          onClose={() => { try { localStorage.setItem(SURVEY_SEEN_KEY, "1"); } catch {} setSurveyOpen(false); }}
          onSignIn={() => { nav({ to: "/auth", search: { next: "/watch" } }); setSurveyOpen(false); }}
          saving={saving}
          saved={saved}
          onSave={saveProfile}
          signedIn={signedIn}
        />
      )}
    </div>
  );
}

function SurveyPopup({
  step,
  survey,
  question,
  answered,
  onSelect,
  onNext,
  onSkip,
  onClose,
  onSignIn,
  saving,
  saved,
  onSave,
  signedIn,
}: {
  step: number;
  survey: Survey;
  question: (typeof QUESTIONS)[number];
  answered: boolean;
  onSelect: (v: string) => void;
  onNext: () => void;
  onSkip: () => void;
  onClose: () => void;
  onSignIn: () => void;
  saving: boolean;
  saved: boolean;
  onSave: () => void;
  signedIn: boolean;
}) {
  const progress = ((step + (answered ? 1 : 0)) / QUESTIONS.length) * 100;
  const isLast = step === QUESTIONS.length - 1;
  const isMulti = !!question.multi;
  const selectedCount = isMulti && Array.isArray(survey.interests) ? survey.interests.length : 0;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 backdrop-blur-md sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[30px] border border-white/10 bg-[#141210] shadow-[0_24px_90px_rgba(0,0,0,0.6)] sm:max-w-[500px] sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="flex justify-center pt-3 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-white/15" />
        </div>

        <div className="flex items-start justify-between gap-4 px-5 pb-2 pt-4 sm:px-7 sm:pt-6">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">Before you start</p>
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">3 quick taps. Then you watch and earn.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-muted-foreground active:scale-95">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="px-5 pb-3 sm:px-7">
          <div className="flex gap-2">
            {QUESTIONS.map((_, i) => (
              <div key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                <div className={`h-full rounded-full bg-primary transition-all duration-300 ${i < step ? "w-full" : i === step ? (answered ? "w-full" : "w-[45%]") : "w-0"}`} />
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Step {step + 1}/{QUESTIONS.length}</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{isMulti ? `${selectedCount} selected` : (answered ? "Selected" : "Pick one")}</p>
          </div>
        </div>

        <div className="overflow-y-auto px-5 pb-4 pt-2 sm:px-7">
          <h2 className="font-display text-[2.15rem] font-extrabold uppercase leading-[0.9] tracking-[-0.03em] text-foreground sm:text-[2.6rem]">{question.t}</h2>
          <p className="mt-3 text-[14px] leading-6 text-muted-foreground">{question.sub}</p>

          <div className="mt-6 grid gap-3">
            {question.opts.map((o) => {
              const val = survey[question.q];
              const selected = isMulti ? (Array.isArray(val) && val.includes(o.id)) : val === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelect(o.id)}
                  className={`flex min-h-[62px] w-full items-center justify-between gap-4 rounded-2xl border px-4 py-3.5 text-left transition-all duration-150 active:scale-[0.985] ${
                    selected
                      ? "border-primary bg-primary text-[#1a1207]"
                      : "border-white/10 bg-white/[0.03] text-foreground"
                  }`}
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="font-display text-[1.05rem] font-bold uppercase leading-none tracking-[-0.01em] sm:text-[1.15rem]">{o.label}</span>
                    <span className={`mt-1.5 font-mono text-[10px] uppercase tracking-[0.14em] ${selected ? "text-[#3a2a10]/75" : "text-muted-foreground"}`}>{o.desc}</span>
                  </span>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[13px] font-bold ${selected ? "border-[#1a1207]/20 bg-[#1a1207] text-primary" : "border-white/12 bg-transparent text-transparent"}`}>
                    {selected ? "✓" : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {isMulti && <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Select all that apply</p>}
        </div>

        <div className="border-t border-white/10 bg-[#141210]/98 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-7 sm:pb-6">
          {isLast && answered && signedIn ? (
            <div className="space-y-2">
              <Button variant="hero" className="h-14 w-full rounded-2xl font-mono text-[12px] uppercase tracking-[0.16em] shadow-none" disabled={saving} onClick={onSave}>
                {saving ? "Saving…" : saved ? "Saved ✓" : "Save & start watching"}
              </Button>
              <button onClick={onClose} className="h-11 w-full font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Not now</button>
            </div>
          ) : isLast && answered && !signedIn ? (
            <div className="space-y-2">
              <Button variant="hero" className="h-14 w-full rounded-2xl font-mono text-[12px] uppercase tracking-[0.16em] shadow-none" onClick={() => { try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); localStorage.setItem(SURVEY_SEEN_KEY, "1"); } catch {} onSignIn(); }}>
                Continue to sign in
              </Button>
              <p className="px-2 text-center text-[12px] leading-5 text-muted-foreground">Sign in with Google. Then you can watch ads and earn tokens.</p>
            </div>
          ) : (
            <div className="space-y-2">
              <Button
                variant={answered ? "hero" : "outline"}
                className={`h-14 w-full rounded-2xl font-mono text-[12px] uppercase tracking-[0.16em] shadow-none ${!answered ? "border-white/10 bg-white/[0.03] text-muted-foreground" : ""}`}
                onClick={onNext}
                disabled={!answered}
              >
                {answered ? (isLast ? "Finish" : "Continue") : (isMulti ? "Pick at least one" : "Pick one to continue")}
              </Button>
              <button onClick={onSkip} className="h-11 w-full font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                Skip for now
              </button>
            </div>
          )}
        </div>
      </div>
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
