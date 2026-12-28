import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, useRef, useCallback } from "react";
import { useServerFn } from "@tanstack/react-start";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { fetchMe } from "@/lib/auth-client";
import { REWARD_TOKENS_PER_AD, SIGNUP_BONUS_TOKENS, MODELS, tokenCostForModel } from "@/lib/rules";
import { updateProfile } from "@/lib/api/platform.functions";
import { formatUsd } from "@/lib/money";
import { HowItWorks, PlainTruth, LiveProof, Maker, Faq } from "@/components/tf/TrustSections";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Videotron: Watch tech ads, earn AI credit" },
      { name: "description", content: "Watch short tech videos, prove you watched, and spend the credit on AI models in chat or through an API. It is credit for AI usage, not withdrawable cash." },
      { property: "og:title", content: "Videotron: Watch tech ads, earn AI credit." },
      { property: "og:description", content: `${formatUsd(REWARD_TOKENS_PER_AD)} of AI credit per verified ad. Spend it in chat or through an OpenAI-compatible API.` },
    ],
  }),
  component: Index,
});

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
  { id: "crypto", label: "Crypto", desc: "Web3 & apps" },
  { id: "design", label: "Design", desc: "UI & visuals" },
];
const DEVICES = [
  { id: "iphone", label: "iPhone", desc: "Mobile first" },
  { id: "android", label: "Android", desc: "Mobile first" },
  { id: "desktop", label: "Desktop", desc: "Mac / PC" },
  { id: "tablet", label: "Tablet", desc: "iPad & slates" },
];

const QUESTIONS = [
  { q: "role" as keyof Survey, t: "Who are you?", sub: "One tap so we get you the right ads.", opts: ROLES, multi: false },
  { q: "interests" as keyof Survey, t: "What interests you?", sub: "Pick all that fit.", opts: INTERESTS, multi: true },
  { q: "device" as keyof Survey, t: "Main device?", sub: "So videos load clean.", opts: DEVICES, multi: false },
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
  const rewardLabel = formatUsd(REWARD_TOKENS_PER_AD);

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
  // The survey used to pop up 350ms after load, before anyone knew what Videotron was. It now only opens on request.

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
    <div className="flex min-h-[100dvh] flex-col bg-hero">
      <SiteHeader tokens={signedIn ? tokens : null} />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-5 py-8 sm:py-12">
        <div className="grid items-center gap-8 md:grid-cols-[1.1fr_1fr] md:gap-12">
          <div>
            <p className="eyebrow text-primary">Watch tech videos / earn AI credit</p>
            <h1 className="mt-4 font-display text-[clamp(2.2rem,5vw,3.5rem)] text-balance font-semibold leading-[1.04] tracking-[-0.02em]">
              Watch a short tech video. Get AI credit for it.
            </h1>
            <p className="mt-5 max-w-lg text-[16px] leading-7 text-foreground/80">
              Every verified video adds {rewardLabel} to your balance. Spend it on AI models in chat or through an OpenAI-compatible API. It's credit for AI usage, not withdrawable cash, and we say so up front.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button variant="hero" size="lg" className="h-12 w-full px-8 sm:w-fit" onClick={goWatch}>
                {signedIn ? "Keep watching" : `Start with ${formatUsd(SIGNUP_BONUS_TOKENS)} free`}
              </Button>
              <a href="#how" className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground hover:text-foreground">How it works ↓</a>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1 eyebrow">
              <span>No card</span><span>Discord or Google</span><span>One account per person</span>
            </div>
          </div>
          <HeroVisual rewardLabel={rewardLabel} bonusLabel={formatUsd(SIGNUP_BONUS_TOKENS)} />
        </div>
      </main>

      <ModelShelf />

      <div id="how" className="mx-auto w-full max-w-5xl px-5">
        <HowItWorks />
        <PlainTruth />
        <LiveProof />
        <Maker />
        <Faq />
      </div>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-5 py-5 eyebrow sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Videotron</span>
          <div className="flex gap-5">
            <Link to="/watch" className="hover:text-foreground">Watch</Link>
            <Link to="/chat" className="hover:text-foreground">Chat</Link>
            <Link to="/docs" className="hover:text-foreground">Docs</Link>
            <Link to="/about" className="hover:text-foreground">About</Link>
          </div>
        </div>
      </footer>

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

function HeroVisual({ rewardLabel, bonusLabel }: { rewardLabel: string; bonusLabel: string }) {
  return (
    <div className="relative mx-auto w-full max-w-md md:max-w-none">
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="eyebrow">Your balance</span>
          <span className="flex items-center gap-1.5 eyebrow text-primary"><span className="h-1.5 w-1.5 rounded-full bg-primary" /> Verified</span>
        </div>
        <div className="px-4 pb-4 pt-5">
          <div className="flex items-end justify-between">
            <div>
              <p className="font-display text-[44px] font-semibold leading-none tracking-[-0.02em]">{bonusLabel}</p>
              <p className="mt-2 text-[12px] text-muted-foreground">free on sign-up, no card</p>
            </div>
            <div className="text-right">
              <p className="font-display text-[22px] font-semibold text-primary">+{rewardLabel}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">per verified video</p>
            </div>
          </div>
          <ol className="mt-5 grid grid-cols-3 gap-2 text-[12px]">
            {[["1", "Watch", "a short tech video"], ["2", "Answer", "one quick question"], ["3", "Spend", "in chat or API"]].map(([n, t, d]) => (
              <li key={n} className="rounded-[4px] border border-border bg-background/60 p-3">
                <span className="font-mono text-[10px] text-primary">0{n}</span>
                <p className="mt-1 font-display text-[14px] font-semibold">{t}</p>
                <p className="mt-0.5 leading-4 text-muted-foreground">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="panel mt-3 overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="eyebrow">OpenAI-compatible API</span>
          <span className="eyebrow">drop-in</span>
        </div>
        <pre className="overflow-x-auto px-4 py-3 font-mono text-[11.5px] leading-6 text-foreground/85"><code>{`curl https://videotron.dev/api/public/v1/chat/completions \\
  -H "Authorization: Bearer vt_live_..." \\
  -d '{"model":"gpt-5.4-mini",
       "messages":[{"role":"user","content":"hi"}]}'`}</code></pre>
      </div>
    </div>
  );
}

const SHELF = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-5.6-sol", "gpt-5.5", "gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-6-luna", "videotron-opus", "deepseek-v4.1-flash", "big-pickle", "muse-ember-1.1"] as const;
function ModelShelf() {
  const total = Object.keys(MODELS).length;
  return (
    <section className="mx-auto w-full max-w-5xl px-5 py-10 sm:py-14">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-primary">Models</p>
          <h2 className="mt-2 font-display text-[clamp(1.6rem,3.4vw,2.3rem)] font-semibold leading-tight tracking-[-0.01em]">{total} models. One balance.</h2>
        </div>
        <p className="max-w-sm text-[13px] leading-5 text-muted-foreground">Cost shown is for a typical message, counted in videos. Small models cost a fraction of one.</p>
      </div>
      <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        {SHELF.map((id) => {
          const m = MODELS[id];
          const ads = Math.max(0.1, Math.round((tokenCostForModel(id, 1200) / REWARD_TOKENS_PER_AD) * 10) / 10);
          return (
            <div key={id} className="panel group p-3.5 transition-colors hover:border-primary">
              <p className="truncate font-display text-[15px] font-semibold">{m.label}</p>
              <p className="mt-1 line-clamp-1 text-[11.5px] text-muted-foreground">{m.desc}</p>
              <p className="mt-3 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.14em]">
                <span className="text-primary">~{ads} video{ads === 1 ? "" : "s"}/msg</span>
                {"vision" in m && m.vision ? <span className="text-muted-foreground">Vision</span> : null}
              </p>
            </div>
          );
        })}
      </div>
    </section>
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
  const isLast = step === QUESTIONS.length - 1;
  const isMulti = !!question.multi;
  const selectedCount = isMulti && Array.isArray(survey.interests) ? survey.interests.length : 0;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-foreground/40 backdrop-blur-[2px] sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick setup"
    >
      <div
        className="panel relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-b-none sm:max-w-[480px] sm:rounded-[10px]"
        onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="aperture rounded-none border-x-0 border-t-0 px-5 pb-5 pt-4 sm:px-7 sm:pt-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-signal">Calibration / 0{step + 1}</p>
              <p className="mt-1.5 text-[12px] text-[#a9bfd0]">3 taps. Then you watch and earn.</p>
            </div>
            <button onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center border border-signal/25 text-signal transition-colors hover:border-signal active:scale-95">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="square" strokeWidth={1.5} d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div className="mt-5 flex gap-1.5">
            {QUESTIONS.map((_, i) => (
              <div key={i} className="h-[2px] flex-1 bg-signal/20">
                <div className={`h-full bg-signal transition-all duration-300 ${i < step ? "w-full" : i === step ? (answered ? "w-full" : "w-[40%]") : "w-0"}`} />
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-y-auto px-5 pb-4 pt-6 sm:px-7">
          <div className="flex items-center justify-between eyebrow">
            <span>Step {step + 1}/{QUESTIONS.length}</span>
            <span>{isMulti ? `${selectedCount} selected` : answered ? "Selected" : "Pick one"}</span>
          </div>
          <h2 className="mt-3 font-display text-[28px] font-semibold leading-[1.05] text-foreground sm:text-[34px]">{question.t}</h2>
          <p className="mt-2 text-[13px] leading-5 text-muted-foreground">{question.sub}</p>

          <div className="mt-5 grid gap-2.5">
            {question.opts.map((o) => {
              const val = survey[question.q];
              const selected = isMulti ? (Array.isArray(val) && val.includes(o.id)) : val === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelect(o.id)}
                  className={`flex min-h-[60px] w-full items-center justify-between gap-4 rounded-[4px] border px-4 py-3 text-left transition-[background-color,border-color,color] duration-100 active:scale-[0.99] ${
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-card text-foreground hover:border-foreground"
                  }`}
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="font-display text-[15px] font-semibold leading-none tracking-[-0.01em]">{o.label}</span>
                    <span className={`mt-1.5 font-mono text-[9px] uppercase tracking-[0.14em] ${selected ? "text-primary-foreground/80" : "text-muted-foreground"}`}>{o.desc}</span>
                  </span>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center border text-[12px] font-medium ${selected ? "border-primary-foreground/40 bg-primary-foreground text-primary" : "border-input text-transparent"}`}>
                    {selected ? "✓" : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {isMulti && <p className="mt-3 eyebrow">Select all that apply</p>}
        </div>

        <div className="border-t border-border bg-card px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-7 sm:pb-6">
          {isLast && answered && signedIn ? (
            <div className="space-y-2">
              <Button variant="hero" className="h-12 w-full" disabled={saving} onClick={onSave}>
                {saving ? "Saving…" : saved ? "Saved ✓" : "Save & start watching"}
              </Button>
              <button onClick={onClose} className="h-10 w-full eyebrow hover:text-foreground">Not now</button>
            </div>
          ) : isLast && answered && !signedIn ? (
            <div className="space-y-2">
              <Button variant="hero" className="h-12 w-full" onClick={() => { try { localStorage.setItem(SURVEY_KEY, JSON.stringify(survey)); localStorage.setItem(SURVEY_SEEN_KEY, "1"); } catch {} onSignIn(); }}>
                Continue to sign in
              </Button>
              <p className="px-2 text-center text-[12px] leading-5 text-muted-foreground">Sign in with Discord or Google. Then watch ads and earn dollars.</p>
            </div>
          ) : (
            <div className="space-y-2">
              <Button
                variant={answered ? "hero" : "outline"}
                className="h-12 w-full"
                onClick={onNext}
                disabled={!answered}
              >
                {answered ? (isLast ? "Finish" : "Continue") : (isMulti ? "Pick at least one" : "Pick one to continue")}
              </Button>
              <button onClick={onSkip} className="h-10 w-full eyebrow hover:text-foreground">Skip for now</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
