import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { BRAND } from "@/lib/brand";
import { REWARD_TOKENS_PER_AD, SIGNUP_BONUS_TOKENS, PREMIUM_UNLOCK_ADS, PREMIUM_UNLOCK_INVITES } from "@/lib/rules";
import { formatUsd } from "@/lib/money";
import { HowItWorks, PlainTruth, LiveProof, Faq } from "@/components/tf/TrustSections";

export const Route = createFileRoute("/about")({
  head: () => ({ meta: [
    { title: "About Videotron: our vision, how it works, what we collect" },
    { name: "description", content: "Our goal is AI for everyone, free: top open models paid for by short videos, and one day powered by the community's own devices. Plain language." },
    { property: "og:title", content: "About Videotron" },
    { property: "og:description", content: "AI for everyone, free. Our vision, how credit works, and what we collect." },
  ] }),
  component: About,
});

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="font-display text-[22px] font-semibold">{title}</h2>
      <div className="mt-3 space-y-3 text-[14px] leading-7 text-muted-foreground">{children}</div>
    </section>
  );
}


function Step({ n, status, title, children }: { n: string; status: "live" | "next" | "vision"; title: string; children: React.ReactNode }) {
  const tag = { live: "Live today", next: "Building toward", vision: "The goal" }[status];
  return (
    <div className="border border-border bg-card/60 p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Stage {n}</span>
        <span className={`font-mono text-[10px] uppercase tracking-[0.16em] ${status === "live" ? "text-primary" : "text-muted-foreground"}`}>{tag}</span>
      </div>
      <h3 className="mt-2 font-display text-[19px] font-semibold">{title}</h3>
      <p className="mt-2 text-[13.5px] leading-6 text-muted-foreground">{children}</p>
    </div>
  );
}

function Vision() {
  return (
    <section>
      <p className="eyebrow text-primary">Our vision</p>
      <h1 className="mt-3 font-display text-[38px] font-semibold leading-[1.04] sm:text-[48px]">
        Strong AI should not depend on <span className="serif italic text-primary">your wallet</span>.
      </h1>
      <p className="mt-5 text-[16px] leading-8">
        Our goal is simple: <b>make AI accessible to everyone, for free.</b> Not a trimmed-down demo model. The top models and the best open-source models, available to a student in Lahore, a developer in Cairo or a hobbyist in Jakarta on the same terms as anyone else.
      </p>

      <div className="mt-8 space-y-3 text-[14.5px] leading-7 text-muted-foreground">
        <p><b className="text-foreground">Why this matters.</b> The best models sit behind monthly subscriptions and per-token bills. For a lot of people, that price is the difference between learning, building and shipping, and watching from the side. A tool that helps people learn faster should not be most expensive for the people who most need the boost.</p>
        <p><b className="text-foreground">Why ads, and why it can be fair.</b> Someone has to pay for the compute. Instead of charging you, we let advertisers pay for your attention. You watch a short video from a tech company and you get AI credit for it. Your time is the currency, and everyone has some. No card, no subscription.</p>
        <p><b className="text-foreground">Why not just ads forever.</b> Servers cost real money, and a model that only runs in a data center scales only as fast as we can pay for it. The longer-term idea is to stop treating users as customers of a data center and let the community supply part of the compute itself.</p>
      </div>

      <h2 className="mt-12 font-display text-[24px] font-semibold">The roadmap, honestly labelled</h2>
      <p className="mt-2 text-[14px] leading-7 text-muted-foreground">Only Stage 1 exists today. The others are the direction we are working toward, with no promised dates.</p>
      <div className="mt-5 grid gap-3">
        <Step n="1" status="live" title="Credit for attention, strong models for free">
          Watch short videos, earn credit, spend it on GPT-class models and free open models in the chat or through an OpenAI-compatible API. Running today on servers we pay for.
        </Step>
        <Step n="2" status="next" title="Unlock video and image generation">
          Once you have been part of the community for a while, meaning you have watched and used enough, we want to switch on top-quality image and video generation. These cost far more to run, so they are earned by active members, not given to anyone on day one. The exact threshold is not set yet and we will publish it before it applies.
        </Step>
        <Step n="3" status="vision" title="Compute that runs in your browser, shared by everyone">
          The idea: when many people have the site open, their devices together become a pool of compute, and a big model is split across them so no single device needs to be powerful. The more people use Videotron, the more capable the free tier becomes, instead of more expensive.
        </Step>
      </div>

      <div className="mt-6 border border-primary/40 bg-card/60 p-5">
        <p className="eyebrow text-primary">Proof that the idea is possible, at small scale</p>
        <p className="mt-2 text-[13.5px] leading-6 text-muted-foreground">
          Two small experiments show the principle working in a browser tab. In{" "}
          <a className="underline" href="https://split-llm.pages.dev/" target="_blank" rel="noopener noreferrer">Split LLM</a>, a language model is split across every open device. In{" "}
          <a className="underline" href="https://split-image-da1.pages.dev/" target="_blank" rel="noopener noreferrer">Split Image</a>, every open copy of the page computes its own strip of one image at the same time. Each page computes entirely in the browser.
        </p>
        <p className="mt-3 text-[13.5px] leading-6 text-muted-foreground">
          <b className="text-foreground">Be clear-eyed about the gap.</b> Those demos run a small model and a small image model (the language demo names a 135-million-parameter model). Running the top models this way is the hard problem we are aiming at, and it is not solved. It depends on enough people being online together, and on the research maturing. We will tell you when a stage is real, and we will not claim it before then.
        </p>
      </div>

      <h2 className="mt-12 font-display text-[24px] font-semibold">How it only works if many people join</h2>
      <p className="mt-3 text-[14.5px] leading-7 text-muted-foreground">
        Every stage gets better with more people: more attention means more advertiser funding, and more open browsers means more shared compute. That is why we ask you to invite friends. It is not a growth trick. The free tier is only as strong as the community behind it.
      </p>
    </section>
  );
}

function About() {
  return (
    <div className="min-h-screen bg-hero">
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-5 py-12">
        <Vision />
        <h2 className="mt-16 font-display text-[28px] font-semibold leading-[1.1]">
          {BRAND.founderName ? `Hi, I'm ${BRAND.founderName}. I built Videotron.` : "One person runs Videotron. Here's how it works."}
        </h2>
        {BRAND.founderStory && <p className="mt-5 text-[16px] leading-8">{BRAND.founderStory}</p>}

        <Block title="How credit works">
          <p>You get {formatUsd(SIGNUP_BONUS_TOKENS)} when you sign up and {formatUsd(REWARD_TOKENS_PER_AD)} for each video you watch and describe. There is no daily limit.</p>
          <p>That balance is <b className="text-foreground">AI credit, not withdrawable cash</b>. It pays for model calls in the site chat and through the API. Every entry is in your account ledger, and failed model calls are refunded automatically.</p>
          <p>Premium models unlock after {PREMIUM_UNLOCK_INVITES} invited people and {PREMIUM_UNLOCK_ADS} watched videos. That gate exists to keep costs sustainable while the project is small.</p>
        </Block>

        <Block title="How we check that you watched">
          <p>The server timestamps each watch, counts heartbeats while the tab is visible, and then asks for a short typed answer about the video. Pasting is blocked. If a watch doesn't verify, you aren't credited. Nothing is paid from the browser's own timer.</p>
        </Block>

        <Block title="What we collect">
          <p>Your name, email and avatar from Google or Discord. Hashed device and network signals, used only to stop one person running many accounts. Your country. Which pages you open and which videos you watch or skip, so we can find what's broken. We don't sell data and we never post on your behalf.</p>
          <p>This is a plain-language summary, not a legal contract. {BRAND.supportEmail ? <>Questions or deletion requests: <a className="underline" href={`mailto:${BRAND.supportEmail}`}>{BRAND.supportEmail}</a>.</> : "To ask about your data or have it deleted, message us on Discord or X."}</p>
        </Block>

        {BRAND.fundingAnswer && <Block title="Where the money comes from"><p>{BRAND.fundingAnswer}</p></Block>}

        <Block title="Talk to a human">
          <p>
            <a className="underline" href={`https://x.com/${BRAND.xHandle}`} target="_blank" rel="noopener noreferrer">@{BRAND.xHandle} on X</a>
            {BRAND.discordInviteUrl && <> · <a className="underline" href={BRAND.discordInviteUrl} target="_blank" rel="noopener noreferrer">Discord</a></>}
            {" · "}<Link className="underline" to="/docs">API docs</Link>
          </p>
        </Block>
      </main>
      <div className="mx-auto w-full max-w-5xl px-5 pb-10">
        <HowItWorks />
        <PlainTruth />
        <LiveProof />
        <Faq />
      </div>
    </div>
  );
}
