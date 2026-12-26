import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getPublicStats, type PublicStats } from "@/lib/api/public.functions";
import { BRAND } from "@/lib/brand";
import { REWARD_TOKENS_PER_AD, DAILY_AD_LIMIT, SIGNUP_BONUS_TOKENS, MIN_WATCH_SECONDS } from "@/lib/rules";
import { formatUsd } from "@/lib/money";

function Section({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border py-14 sm:py-20">
      <p className="eyebrow text-primary">{eyebrow}</p>
      <h2 className="mt-3 max-w-2xl font-display text-[28px] font-semibold leading-[1.1] sm:text-[36px]">{title}</h2>
      <div className="mt-8">{children}</div>
    </section>
  );
}

export function HowItWorks() {
  const steps = [
    { n: "01", t: "Watch a short video", d: `A tech brand's video plays for ${MIN_WATCH_SECONDS} seconds or less. The timer only runs while the tab is visible.` },
    { n: "02", t: "Say what you noticed", d: "Type one honest sentence about the product. This is how we know a person watched, not a script." },
    { n: "03", t: `Get ${formatUsd(REWARD_TOKENS_PER_AD)} of AI credit`, d: "The credit lands in your balance immediately. Spend it on models in chat or through the API." },
  ];
  return (
    <Section eyebrow="How it works" title="Three steps. No card. No surprises.">
      <div className="grid gap-px overflow-hidden border border-border bg-border sm:grid-cols-3">
        {steps.map((s) => (
          <div key={s.n} className="bg-card p-6">
            <p className="readout text-[13px] text-primary">{s.n}</p>
            <h3 className="mt-4 font-display text-[19px] font-semibold">{s.t}</h3>
            <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{s.d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** What this is and is not, stated plainly. Trust comes from saying the limits out loud. */
export function PlainTruth() {
  return (
    <Section eyebrow="Plain truth" title="What you get, and what you don't.">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="panel p-6">
          <p className="eyebrow text-primary">You get</p>
          <ul className="mt-4 space-y-2.5 text-[14px] leading-6">
            <li>{formatUsd(SIGNUP_BONUS_TOKENS)} of credit just for signing up</li>
            <li>{formatUsd(REWARD_TOKENS_PER_AD)} of credit for every verified video, up to {DAILY_AD_LIMIT} a day</li>
            <li>An OpenAI-compatible API and an in-site chat, paid from that credit</li>
            <li>Credit is added the moment a watch is verified. You can see every entry in your ledger</li>
          </ul>
        </div>
        <div className="panel border-l-2 border-l-hot p-6">
          <p className="eyebrow text-hot">You don't get</p>
          <ul className="mt-4 space-y-2.5 text-[14px] leading-6">
            <li><b>Withdrawable cash.</b> Credit is for AI usage on Videotron only. There is no cash-out.</li>
            <li>Money for fake or scripted watching. Verification is on the server, and abuse gets the account blocked</li>
            <li>More than one account per person</li>
          </ul>
        </div>
      </div>
    </Section>
  );
}

export function LiveProof() {
  const [s, setS] = useState<PublicStats | null>(null);
  useEffect(() => { getPublicStats().then(setS).catch(() => undefined); }, []);
  if (!s || s.users < BRAND.minUsersForProof) return null;
  const items = [
    { k: s.users.toLocaleString(), l: "People with accounts" },
    { k: s.adsVerified.toLocaleString(), l: "Videos verified" },
    { k: formatUsd(s.creditTokens), l: "Credit issued" },
    { k: s.apiCalls.toLocaleString(), l: "API calls served" },
  ];
  return (
    <Section eyebrow="In the open" title="Real numbers, straight from the ledger.">
      <div className="grid grid-cols-2 gap-px overflow-hidden border border-border bg-border sm:grid-cols-4">
        {items.map((i) => (
          <div key={i.l} className="bg-card p-5">
            <p className="readout text-[30px] font-medium leading-none">{i.k}</p>
            <p className="mt-2 eyebrow">{i.l}</p>
          </div>
        ))}
      </div>
      {s.since && <p className="mt-3 text-[11px] text-muted-foreground">Live counts since {new Date(s.since).toLocaleDateString("en-US", { month: "long", year: "numeric" })}. Test and staff accounts are excluded.</p>}
    </Section>
  );
}

export function Maker() {
  const hasPerson = BRAND.founderName && BRAND.founderStory;
  return (
    <Section eyebrow="Who's behind this" title={hasPerson ? `Built by ${BRAND.founderName}.` : "Built by one person, in the open."}>
      <div className="panel flex flex-col gap-6 p-6 sm:flex-row sm:items-start sm:p-8">
        {BRAND.founderPhotoUrl && <img src={BRAND.founderPhotoUrl} alt={BRAND.founderName} className="h-24 w-24 shrink-0 object-cover" loading="lazy" />}
        <div className="max-w-xl">
          {BRAND.founderRole && <p className="eyebrow">{BRAND.founderRole}</p>}
          <p className="mt-2 text-[15px] leading-7">{BRAND.founderStory || "Videotron is an independent project. You can talk to the person who runs it directly."}</p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <a className="inline-flex h-10 items-center border border-border px-4 font-mono text-[10px] uppercase tracking-[0.16em] hover:bg-secondary" href={`https://x.com/${BRAND.xHandle}`} target="_blank" rel="noopener noreferrer">@{BRAND.xHandle} on X</a>
            {BRAND.discordInviteUrl && <a className="inline-flex h-10 items-center border border-border px-4 font-mono text-[10px] uppercase tracking-[0.16em] hover:bg-secondary" href={BRAND.discordInviteUrl} target="_blank" rel="noopener noreferrer">Join the Discord</a>}
            <Link to="/about" className="inline-flex h-10 items-center bg-primary px-4 font-mono text-[10px] uppercase tracking-[0.16em] text-primary-foreground hover:opacity-90">The full story</Link>
          </div>
        </div>
      </div>
    </Section>
  );
}

const FAQ: { q: string; a: string }[] = [
  { q: "Is this real money?", a: "It's real AI usage, not cash. Each verified video adds credit to your balance, valued in dollars at API prices. You spend it on model calls in chat or through the API. You can't withdraw it." },
  { q: "Why do I have to type something after each video?", a: "It's the proof that a person watched. One honest sentence is enough. Copy-paste is blocked on purpose." },
  { q: "Why was my account blocked?", a: "Usually a VPN, or another account already using the same device or network. If that's wrong, message us on Discord and we'll look at it by hand." },
  { q: "Why Discord?", a: "API keys require a linked Discord account so we can reach you and keep one account per person." },
  { q: "What do you collect?", a: "Your name, email and avatar from Google or Discord, hashed device and network signals to stop duplicate accounts, and which pages you use so we can fix what's broken. The full list is on the About page." },
  ...(BRAND.fundingAnswer ? [{ q: "Where does the money come from?", a: BRAND.fundingAnswer }] : []),
];

export function Faq() {
  return (
    <Section eyebrow="Straight answers" title="The questions you should be asking.">
      <div className="divide-y divide-border border-y border-border">
        {FAQ.map((f) => (
          <details key={f.q} className="group py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium">
              {f.q}<span className="font-mono text-primary transition-transform group-open:rotate-45">+</span>
            </summary>
            <p className="mt-3 max-w-2xl text-[14px] leading-7 text-muted-foreground">{f.a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}
