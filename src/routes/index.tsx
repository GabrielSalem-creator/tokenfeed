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

  // Show once on first visit (deterministic), and also via CTA.
  useEffect(() => {
    try {
      const seen = localStorage.getItem(SURVEY_SEEN_KEY);
      const done = localStorage.getItem(SURVEY_KEY);
      if (!seen && !done) {
        const t = setTimeout(() => setSurveyOpen(true), 450);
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
        <div className="mx-auto grid max-w-6xl gap-8 px-5 pb-10 pt-8 sm:gap-10 sm:py-16 md:grid-cols-[1.05fr_0.95fr] md:items-end md:py-24 lg:py-28">
          <div className="animate-vt-rise">
            <div className="inline-flex items-center gap-2 border border-border bg-background/80 px-3 py-2">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Watch real tech ads. Earn AI tokens.</p>
            </div>

            <p className="mt-7 font-mono text-[11px] uppercase tracking-[0.22em] text-primary">The attention-to-AI exchange</p>
            <h1 className="mt-3 max-w-[9.5ch] font-display text-[2.85rem] font-extrabold uppercase leading-[0.86] tracking-[-0.035em] sm:max-w-[11ch] sm:text-6xl md:text-7xl lg:text-[5.8rem]">
              Watch ads.
              <span className="block text-primary">Get AI tokens.</span>
            </h1>

            <p className="mt-5 max-w-[34rem] text-[15px] leading-7 text-muted-foreground sm:text-lg">
              Watch a real tech ad, answer one quick question, and earn <span className="font-mono font-medium text-foreground tabular">{fmt(REWARD_TOKENS_PER_AD)} tokens</span>.
              Spend them on AI chat and API calls.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button variant="hero" size="xl" className="h-14 w-full justify-center px-8 text-[13px] sm:w-auto" onClick={() => { setSurveyOpen(true); setStep(0); }}>
                Get started — 30 sec
              </Button>
              <button onClick={goWatch} className="inline-flex h-12 items-center justify-center px-2 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground">
                {signedIn ? "Open watch feed" : "I already have an account"}
              </button>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground sm:flex sm:flex-wrap sm:gap-x-5 sm:gap-y-2">
              <span className="flex items-center gap-2"><span className="text-primary">✓</span>{fmt(SIGNUP_BONUS_TOKENS)} bonus tokens on signup</span>
              <span className="flex items-center gap-2"><span className="text-primary">✓</span>No card needed</span>
              <span className="flex items-center gap-2"><span className="text-primary">✓</span>Real payouts per verified ad</span>
            </div>

            <dl className="mt-8 grid grid-cols-3 gap-0 border-t border-border pt-5">
              <Stat value={compact(REWARD_TOKENS_PER_AD)} label="tokens / ad" />
              <Stat value="60s" label="max watch" />
              <Stat value={String(Object.keys(MODELS).length)} label="AI models" />
            </dl>
          </div>

          <div className="relative md:pb-2">
            <div className="absolute -right-6 -top-6 hidden h-28 w-28 border border-primary/30 md:block" />
            <div className="absolute -left-4 bottom-10 hidden h-16 w-16 bg-primary/10 md:block" />
            <div className="hidden md:block">
              <SessionPanel />
            </div>
            <div className="grid gap-3 md:hidden">
              <div className="border border-border bg-card p-4 shadow-card">
                <div className="flex items-center justify-between">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">What you get</p>
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-primary">Live</p>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <MiniProof label="Per verified ad" value={`+${fmt(REWARD_TOKENS_PER_AD)} TK`} />
                  <MiniProof label="Signup bonus" value={`+${fmt(SIGNUP_BONUS_TOKENS)} TK`} />
                  <MiniProof label="Daily limit" value={`${DAILY_AD_LIMIT} ads`} />
                  <MiniProof label="Spend on" value={`${Object.keys(MODELS).length} models`} />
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

      {/* iPhone-perfect survey popup — shows once on entry, not randomly. */}
      {surveyOpen && (
        <SurveyPopup
          step={step}
          survey={survey}
          question={current}
          answered={current.multi ? (Array.isArray(survey[current.q]) && (survey[current.q] as string[]).length > 0) : !!survey[current.q]}
          onSelect={(v: string) => { answer(current.q as keyof Survey, v); }}
          onNext={nextQuestion}
          onSkip={() => { localStorage.setItem(SURVEY_SEEN_KEY, "1"); setSurveyOpen(false); }}
          onClose={() => { localStorage.setItem(SURVEY_SEEN_KEY, "1"); setSurveyOpen(false); }}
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

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/55 backdrop-blur-[10px] sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-border bg-card shadow-card sm:max-w-[480px] sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {/* grab handle (mobile) */}
        <div className="flex justify-center pt-3 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-border" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 pb-3 pt-4 sm:px-7 sm:pt-6">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">Quick setup</p>
            <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">30 seconds · 3 questions</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:text-foreground active:scale-95">
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {/* Progress */}
        <div className="px-5 pb-2 sm:px-7">
          <div className="flex gap-2">
            {QUESTIONS.map((_, i) => (
              <div key={i} className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                <div className={`h-full rounded-full bg-primary transition-all duration-300 ${i < step ? "w-full" : i === step ? "w-1/2" : "w-0"}`} />
              </div>
            ))}
          </div>
          <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
            Step {step + 1} of {QUESTIONS.length}
          </p>
        </div>

        {/* Content */}
        <div className="overflow-y-auto px-5 pb-4 pt-3 sm:px-7">
          <h2 className="font-display text-[2rem] font-extrabold uppercase leading-[0.95] tracking-[-0.02em] sm:text-4xl">{question.t}</h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{question.sub}</p>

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
                  className={`flex min-h-[60px] w-full items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-left transition-all duration-150 active:scale-[0.985] ${
                    selected
                      ? "border-primary bg-primary text-primary-foreground shadow-[0_0_0_1px_var(--primary)]"
                      : "border-border bg-background text-foreground hover:border-primary/50"
                  }`}
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="font-display text-[1.05rem] font-bold uppercase leading-none sm:text-xl">{o.label}</span>
                    <span className={`mt-1 font-mono text-[10px] uppercase tracking-[0.14em] ${selected ? "text-primary-foreground/75" : "text-muted-foreground"}`}>{o.desc}</span>
                  </span>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[12px] font-bold transition-colors ${selected ? "border-primary-foreground bg-primary-foreground text-primary" : "border-muted-foreground/30 text-transparent"}`}>
                    {isMulti ? "✓" : (selected ? "●" : "")}
                  </span>
                </button>
              );
            })}
          </div>
          {isMulti && <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-primary">You can pick more than one</p>}
        </div>

        {/* Footer (thumb zone) */}
        <div className="border-t border-border bg-card/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-7 sm:pb-6">
          {isLast && answered && signedIn ? (
            <div className="space-y-2">
              <Button variant="hero" className="h-14 w-full rounded-xl font-mono text-[12px] uppercase tracking-[0.16em]" disabled={saving} onClick={onSave}>
                {saving ? "Saving…" : saved ? "Saved ✓" : "Save & start watching"}
              </Button>
              <button onClick={onClose} className="h-11 w-full font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Not now</button>
            </div>
          ) : isLast && answered && !signedIn ? (
            <div className="space-y-2">
              <Button variant="hero" className="h-14 w-full rounded-xl font-mono text-[12px] uppercase tracking-[0.16em]" onClick={() => { try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); localStorage.setItem(SURVEY_SEEN_KEY, "1"); } catch {} onSignIn(); }}>
                Continue to sign in
              </Button>
              <p className="px-2 text-center font-mono text-[10px] leading-5 text-muted-foreground">Takes 10 seconds with Google. Then you can watch and earn.</p>
            </div>
          ) : (
            <div className="space-y-2">
              <Button
                variant={answered ? "hero" : "outline"}
                className="h-14 w-full rounded-xl font-mono text-[12px] uppercase tracking-[0.16em]"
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

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="border-l border-border pl-3 first:border-0 first:pl-0">
      <dt className="font-mono text-lg font-semibold tabular text-foreground sm:text-2xl">{value}</dt>
      <dd className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{label}</dd>
    </div>
  );
}

function MiniProof({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-border bg-background px-3 py-3">
      <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className="mt-1.5 font-mono text-[13px] font-semibold tabular text-primary">{value}</p>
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
