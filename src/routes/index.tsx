import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Play, Keyboard, KeyRound, Zap } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "TokenFeed — Watch tech ads, earn free AI API tokens" },
      { name: "description", content: "Scroll short videos from tech companies, prove you watched, and get 1,000 AI API tokens per ad." },
      { property: "og:title", content: "TokenFeed — Watch ads. Get API credits." },
      { property: "og:description", content: "Earn 1,000 AI API tokens for every tech ad you watch. Use them with your own API key." },
    ],
  }),
  component: Index,
});

const brands = ["ElevenLabs", "Lovable", "OpenAI", "Notion", "Canva", "Cursor", "Vercel", "Supabase", "Figma", "Perplexity", "Runway", "Replit"];

function Index() {
  return (
    <div className="min-h-screen">
      <SiteHeader />
      <section className="relative overflow-hidden bg-hero">
        <div className="pointer-events-none absolute inset-0 grid-lines" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 md:grid-cols-[1.1fr_.9fr] md:py-28">
          <div className="animate-tf-rise">
            <div className="inline-flex items-center gap-2 rounded-full glass px-3 py-1 font-mono text-xs text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-primary" /> Free AI credits for builders
            </div>
            <h1 className="mt-6 text-5xl font-black leading-[1.02] md:text-7xl">
              Watch ads.<br /><span className="text-gradient-primary">Get API credits.</span>
            </h1>
            <p className="mt-6 max-w-lg text-lg text-muted-foreground">
              Scroll real videos from the tech companies you already love. Watch one minute, tell us what you noticed, and <span className="text-foreground">+1,000 tokens</span> land in your API balance.
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Button variant="hero" size="xl" asChild><Link to="/watch"><Play /> Start earning</Link></Button>
              <Button variant="glass" size="xl" asChild><Link to="/docs">Read the API docs</Link></Button>
            </div>
          </div>
          <PhoneMock />
        </div>
        <div className="relative border-y border-border/60 py-5 overflow-hidden">
          <div className="flex w-max animate-tf-marquee gap-12 font-display text-2xl text-muted-foreground/70">
            {[...brands, ...brands].map((b, i) => <span key={i}>{b}</span>)}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-24">
        <h2 className="text-3xl font-bold md:text-5xl">How it works</h2>
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {[
            { i: Play, t: "Watch for 60 seconds", d: "A tech company video plays. You can't skip until the minute is up." },
            { i: Keyboard, t: "Type what you noticed", d: "40+ characters, typed by hand. No pasting. Real humans only." },
            { i: KeyRound, t: "Spend with your key", d: "Create API keys and call fast or pro AI models with your tokens." },
          ].map(({ i: I, t, d }, n) => (
            <div key={t} className="group rounded-3xl glass p-7 shadow-card transition hover:-translate-y-1">
              <div className="flex items-center justify-between">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-secondary text-primary"><I /></span>
                <span className="font-mono text-sm text-muted-foreground">0{n + 1}</span>
              </div>
              <h3 className="mt-6 text-xl font-bold">{t}</h3>
              <p className="mt-2 text-muted-foreground">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24">
        <div className="relative overflow-hidden rounded-[2rem] bg-gradient-primary p-10 text-primary-foreground md:p-16">
          <Zap className="absolute -right-6 -top-6 h-48 w-48 opacity-15" />
          <h2 className="max-w-xl text-3xl font-black md:text-5xl">50 ads a day = 50,000 tokens.</h2>
          <p className="mt-4 max-w-lg font-medium opacity-80">That's thousands of AI calls for your next project — without a credit card.</p>
          <Button size="xl" className="mt-8 rounded-full bg-background text-foreground hover:bg-background/90" asChild><Link to="/auth">Continue with Google</Link></Button>
        </div>
      </section>
      <footer className="border-t border-border/60 py-8 text-center text-sm text-muted-foreground">© {new Date().getFullYear()} TokenFeed</footer>
    </div>
  );
}

function PhoneMock() {
  return (
    <div className="relative mx-auto w-[280px] animate-tf-float">
      <div className="absolute -inset-10 rounded-full bg-primary/20 blur-3xl" />
      <div className="relative aspect-[9/19] rounded-[2.6rem] border border-border bg-card p-3 shadow-card">
        <div className="relative h-full overflow-hidden rounded-[2rem] bg-secondary">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,var(--accent),transparent_60%)]" />
          <div className="absolute left-4 right-4 top-4 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
            <span>@elevenlabs</span><span>0:42 / 1:00</span>
          </div>
          <div className="absolute left-4 right-4 top-9 h-1 overflow-hidden rounded-full bg-border"><div className="h-full w-[70%] bg-gradient-primary" /></div>
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center">
            <div className="font-display text-4xl font-black text-gradient-primary">+1,000</div>
            <div className="mt-1 font-mono text-xs tracking-widest text-muted-foreground">TOKENS</div>
          </div>
          <div className="absolute bottom-4 left-4 right-4 rounded-2xl glass p-3 text-xs text-muted-foreground">
            "Seedance 2.5 Flash makes 30s clips way faster…"
          </div>
        </div>
      </div>
    </div>
  );
}
