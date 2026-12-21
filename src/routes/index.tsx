import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, useRef, useCallback } from "react";
import { useServerFn } from "@tanstack/react-start";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { fetchMe } from "@/lib/auth-client";
import { INVITER_BONUS_TOKENS, REWARD_TOKENS_PER_AD } from "@/lib/rules";
import { updateProfile } from "@/lib/api/platform.functions";
import { formatUsd } from "@/lib/money";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Videotron: Get paid to watch tech ads" },
      { name: "description", content: "Watch real tech ads, prove you watched, and spend the cash on Opus, GPT-6 and the API. Real attention, real money." },
      { property: "og:title", content: "Videotron: Get paid to watch." },
      { property: "og:description", content: `${formatUsd(REWARD_TOKENS_PER_AD)} per verified ad. Spend it in chat or through an OpenAI-compatible API.` },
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

      <section className="border-b border-border bg-hero">
        <div className="mx-auto max-w-6xl px-5 pb-10 pt-7 sm:pb-16 sm:pt-10 md:py-24">
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
            <span>Videotron</span><span>Verified attention</span>
          </div>

          <h1 className="mt-12 font-display text-[clamp(3.6rem,15vw,9rem)] font-extrabold uppercase leading-[0.78] tracking-[-0.055em] text-foreground sm:mt-16">
            Watch.<br />Earn.<br /><span className="text-primary">Spend.</span>
          </h1>

          <div className="mt-9 flex items-end gap-5 border-t border-border pt-5">
            <p className="font-mono text-[clamp(3.2rem,14vw,7rem)] font-semibold leading-none tabular text-primary">{formatUsd(REWARD_TOKENS_PER_AD)}</p>
            <p className="pb-1 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">per<br />verified ad</p>
          </div>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <Button
              variant="hero"
              size="xl"
              className="h-14 w-full justify-center rounded-xl px-8 font-mono text-[11px] uppercase tracking-[0.18em] shadow-none sm:w-auto"
              onClick={() => { setSurveyOpen(true); setStep(0); }}
            >
              Start
            </Button>
            <Button
              variant="outline"
              size="xl"
              className="h-14 w-full justify-center rounded-xl px-8 font-mono text-[11px] uppercase tracking-[0.18em] shadow-none sm:w-auto"
              onClick={() => {
                const text = `Videotron. Watch ads, earn cash, spend it on Opus + GPT-6.`;
                const url = window.location.origin;
                window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}&related=GabSal8`, "_blank", "noopener,noreferrer,width=600,height=700");
              }}
            >
              Post on X
            </Button>
            <button onClick={goWatch} className="h-14 px-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
              {signedIn ? "Watch" : "Sign in"}
            </button>
          </div>

          <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
            <span>Opus</span><span>GPT-6</span><span>API</span><span>No card</span>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-12 sm:py-16">
        <div className="grid grid-cols-3 gap-px bg-border">
          {["Watch", "Prove", "Spend"].map((t, i) => (
            <div key={t} className="bg-background p-4 sm:p-6">
              <p className="font-mono text-[10px] text-primary">0{i + 1}</p>
              <p className="mt-4 font-display text-lg font-extrabold uppercase sm:text-3xl">{t}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 sm:flex-row sm:items-end sm:justify-between">
          <p className="font-display text-2xl font-extrabold uppercase leading-none sm:text-4xl">
            Invite. Gift {formatUsd(INVITER_BONUS_TOKENS)} each.
          </p>
          <Button variant="hero" size="lg" className="h-12 w-full justify-center px-8 font-mono text-[11px] uppercase tracking-[0.18em] sm:w-auto" asChild>
            <Link to="/auth">Get link</Link>
          </Button>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-5 py-7 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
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
        className="relative flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-[30px] border border-white/10 bg-card shadow-[0_24px_90px_rgba(0,0,0,0.6)] sm:max-w-[500px] sm:rounded-[28px]"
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
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-white/10 bg-white/[0.03] text-foreground"
                  }`}
                >
                  <span className="flex min-w-0 flex-col items-start">
                    <span className="font-display text-[1.05rem] font-bold uppercase leading-none tracking-[-0.01em] sm:text-[1.15rem]">{o.label}</span>
                    <span className={`mt-1.5 font-mono text-[10px] uppercase tracking-[0.14em] ${selected ? "text-primary-foreground/75" : "text-muted-foreground"}`}>{o.desc}</span>
                  </span>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[13px] font-bold ${selected ? "border-primary-foreground/20 bg-primary-foreground text-primary" : "border-white/12 bg-transparent text-transparent"}`}>
                    {selected ? "✓" : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {isMulti && <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Select all that apply</p>}
        </div>

        <div className="border-t border-white/10 bg-card px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-7 sm:pb-6">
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
              <p className="px-2 text-center text-[12px] leading-5 text-muted-foreground">Sign in with Discord or Google. Then watch ads and earn cash.</p>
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
