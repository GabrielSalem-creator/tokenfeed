import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { BRAND } from "@/lib/brand";
import { REWARD_TOKENS_PER_AD, SIGNUP_BONUS_TOKENS, PREMIUM_UNLOCK_ADS, PREMIUM_UNLOCK_INVITES } from "@/lib/rules";
import { formatUsd } from "@/lib/money";
import { HowItWorks, PlainTruth, LiveProof, Faq } from "@/components/tf/TrustSections";

export const Route = createFileRoute("/about")({
  head: () => ({ meta: [
    { title: "About Videotron: who runs it, how it works, what we collect" },
    { name: "description", content: "Who is behind Videotron, exactly how credit works, and what data we collect. Plain language." },
    { property: "og:title", content: "About Videotron" },
    { property: "og:description", content: "Who runs it, how credit works, and what we collect." },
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

function About() {
  return (
    <div className="min-h-screen bg-hero">
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-5 py-12">
        <p className="eyebrow text-primary">About</p>
        <h1 className="mt-3 font-display text-[36px] font-semibold leading-[1.05] sm:text-[44px]">
          {BRAND.founderName ? `Hi, I'm ${BRAND.founderName}. I built Videotron.` : "One person runs Videotron. Here's how it works."}
        </h1>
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
