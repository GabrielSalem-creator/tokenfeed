import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getFeed, startWatch, heartbeatWatch, claimReward, getDashboard, registerDevice } from "@/lib/api/platform.functions";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { AdPlayer } from "@/components/tf/AdPlayer";
import { RewardBurst } from "@/components/tf/RewardBurst";
import { Button } from "@/components/ui/button";
import { getDeviceId, browserSignals } from "@/lib/device";
import { MIN_WATCH_SECONDS, MIN_RESPONSE_CHARS, REWARD_TOKENS_PER_AD } from "@/lib/rules";
import { Lock, ChevronDown, ShieldAlert, Volume2 } from "lucide-react";

export const Route = createFileRoute("/_authenticated/watch")({
  head: () => ({ meta: [
    { title: "Watch & Earn — Videotron" },
    { name: "description", content: "Watch tech company videos and earn 50,000 tokens each." },
    { property: "og:title", content: "Watch & Earn — Videotron" },
    { property: "og:description", content: "Watch tech videos, earn AI API tokens." },
  ] }),
  component: Watch,
});

type Ad = { id: string; platform: string; embed_id: string; company: string; description: string | null; video_url: string | null; click_url: string | null; sponsored: boolean };

function Watch() {
  const feedFn = useServerFn(getFeed);
  const startFn = useServerFn(startWatch);
  const beatFn = useServerFn(heartbeatWatch);
  const claimFn = useServerFn(claimReward);
  const dashFn = useServerFn(getDashboard);
  const regFn = useServerFn(registerDevice);

  const [ads, setAds] = useState<Ad[] | null>(null);
  const [needsSurvey, setNeedsSurvey] = useState(false);
  const [idx, setIdx] = useState(0);
  const [tokens, setTokens] = useState<number | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [session, setSession] = useState<{id:string; nonce:string; requiredMs:number} | null>(null);
  const [verifiedMs, setVerifiedMs] = useState(0);
  const seq = useRef(0); const interactions = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const [phase, setPhase] = useState<"watch" | "answer" | "reward">("watch");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reward, setReward] = useState<{ amount: number; total: number } | null>(null);
  const typed = useRef(0); const device = useRef("");

  useEffect(() => {
    (async () => {
      device.current = await getDeviceId();
      const [net, feed, dash] = await Promise.all([regFn({ data: { deviceId: device.current } }), feedFn(), dashFn()]);
      if (net.blocked) setBlocked(net.reason ?? "Blocked");
      else if (net.vpn) setBlocked("VPN or proxy detected. Turn it off and reload to earn tokens.");
      setAds(feed.ads); setTokens(Number((dash.profile as any)?.credits ?? (dash.profile as any)?.tokens ?? 0));
      const profile = (dash.profile as any)?.profile;
      let hasSurvey = !!profile;
      if (!hasSurvey) {
        try {
          const raw = localStorage.getItem("videotron_survey");
          if (raw) {
            const p = JSON.parse(raw);
            hasSurvey = !!(p?.role && Array.isArray(p?.interests) && p.interests.length > 0 && p?.device);
          }
        } catch {}
      }
      setNeedsSurvey(!hasSurvey);
    })().catch(() => toast.error("Could not load your feed"));
  }, [regFn, feedFn, dashFn]);

  const ad = ads?.[idx];
  const [adDurationSec, setAdDurationSec] = useState<number>(MIN_WATCH_SECONDS);
  const startedFor = useRef<string>("");

  const beginSession = useCallback((adId: string, seconds: number) => {
    if (startedFor.current === adId) return;
    startedFor.current = adId;
    const minSeconds = Math.min(60, Math.max(10, Math.round(seconds || MIN_WATCH_SECONDS)));
    startFn({ data: { adId, deviceId: device.current, signals: browserSignals() as any, minSeconds } }).then((r: any) => {
      if (r.ok) setSession({ id: r.sessionId, nonce: r.nonce, requiredMs: Number(r.requiredMs ?? minSeconds * 1000) });
      else setBlocked(r.error);
    }).catch(() => toast.error("Could not start verification"));
  }, [startFn]);

  // start a server-stamped session for each ad
  useEffect(() => {
    if (!ad || blocked) return;
    startedFor.current = "";
    setSession(null); setElapsed(0); setVerifiedMs(0); setPhase("watch"); setText(""); typed.current = 0; seq.current = 0; interactions.current = 0; setAdDurationSec(MIN_WATCH_SECONDS);
    if (ad.platform === "video" && ad.video_url) {
      const fallback = setTimeout(() => beginSession(ad.id, MIN_WATCH_SECONDS), 2000);
      return () => clearTimeout(fallback);
    }
    beginSession(ad.id, MIN_WATCH_SECONDS);
    return;
  }, [ad?.id, ad?.platform, ad?.video_url, blocked, beginSession]);

  useEffect(() => {
    const bump = () => { interactions.current += 1; };
    window.addEventListener('pointerdown', bump); window.addEventListener('keydown', bump); window.addEventListener('touchstart', bump);
    return () => { window.removeEventListener('pointerdown', bump); window.removeEventListener('keydown', bump); window.removeEventListener('touchstart', bump); };
  }, []);

  useEffect(() => {
    if (!session || phase !== "watch") return;
    let alive = true;
    const tick = async () => {
      seq.current += 1;
      try {
        const r: any = await beatFn({ data: { sessionId: session.id, nonce: session.nonce, seq: seq.current, visible: document.visibilityState === 'visible', focused: document.hasFocus(), playing: document.visibilityState === 'visible', interactions: interactions.current, signals: browserSignals() as any } });
        if (!alive) return;
        if (r.ok) { setVerifiedMs(Number(r.watchedMs ?? 0)); if (r.completed) setPhase('answer'); }
        else if (String(r.error || '').toLowerCase().includes('automation') || String(r.error || '').toLowerCase().includes('blocked')) setBlocked(r.error);
      } catch {}
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [session, phase, beatFn]);

  // local display timer only; server-verified progress unlocks claim
  useEffect(() => {
    if (!session || phase !== "watch") return;
    const t = setInterval(() => { if (document.visibilityState === "visible" && document.hasFocus()) setElapsed((e) => e + 1); }, 1000);
    return () => clearInterval(t);
  }, [session, phase]);

  // block scrolling to next until done
  useEffect(() => {
    const stop = (e: Event) => { if (phase === "watch") e.preventDefault(); };
    window.addEventListener("wheel", stop, { passive: false });
    window.addEventListener("touchmove", stop, { passive: false });
    return () => { window.removeEventListener("wheel", stop); window.removeEventListener("touchmove", stop); };
  }, [phase]);

  const next = useCallback(() => { setReward(null); setIdx((i) => i + 1); }, []);

  async function submit() {
    if (!session) return;
    setSubmitting(true);
    const r: any = await claimFn({ data: { sessionId: session.id, nonce: session.nonce, text, typedChars: typed.current } });
    setSubmitting(false);
    if (!r.ok) { const m = r.error ?? "Error"; toast.error(m); if (m.includes("paste") || m.includes("hand")) { setText(""); typed.current = 0; } return; }
    setTokens(Number(r.total)); setPhase("reward"); setReward({ amount: Number(r.reward), total: Number(r.total) });
  }

  const pct = Math.min(100, (verifiedMs / (session?.requiredMs ?? MIN_WATCH_SECONDS*1000)) * 100);
  const left = Math.max(0, Math.ceil(((session?.requiredMs ?? MIN_WATCH_SECONDS*1000) - verifiedMs) / 1000));

  return (
    <div className="min-h-screen bg-hero">
      <SiteHeader tokens={tokens} />
      {reward && <RewardBurst amount={reward.amount} total={reward.total} onDone={next} />}
      <main className="mx-auto flex max-w-5xl flex-col items-center gap-6 px-4 py-6 md:flex-row md:items-start md:justify-center">
        {needsSurvey ? (
          <div className="mt-10 w-full max-w-md border border-border bg-card p-7 shadow-card">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-primary">Quick setup</p>
            <h1 className="mt-3 font-display text-3xl font-extrabold uppercase leading-[0.9]">3 taps before you earn</h1>
            <p className="mt-3 text-sm leading-7 text-muted-foreground">Answer 3 quick questions so we can match the right ads. No typing, no searching.</p>
            <div className="mt-6 grid gap-3">
              <Button variant="hero" className="h-14 w-full font-mono text-xs uppercase tracking-[0.16em]" asChild>
                <Link to="/">Start setup</Link>
              </Button>
              <Button variant="outline" className="h-12 w-full font-mono text-[11px] uppercase tracking-[0.16em]" onClick={() => setNeedsSurvey(false)}>
                Skip for now
              </Button>
            </div>
          </div>
        ) : blocked ? (
          <div className="mt-16 max-w-md border border-hot bg-card p-8 text-center">
            <ShieldAlert className="mx-auto h-10 w-10 text-hot" />
            <h1 className="mt-4 font-display text-2xl font-bold uppercase">Earning paused</h1>
            <p className="mt-2 text-sm text-muted-foreground">{blocked}</p>
            <Button variant="outline" className="mt-6" asChild><Link to="/dashboard">Go to dashboard</Link></Button>
          </div>
        ) : !ads ? (
          <div className="mt-6 aspect-[9/16] w-full max-w-[360px] animate-pulse border border-border bg-card" />
        ) : !ad ? (
          <div className="mt-16 max-w-md border border-border bg-card p-8 text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-primary">Feed / complete</p>
            <h1 className="mt-3 font-display text-2xl font-bold uppercase">You've seen every ad</h1>
            <p className="mt-2 text-sm text-muted-foreground">New ads are added regularly. Spend your tokens in the meantime.</p>
            <Button variant="hero" className="mt-6" asChild><Link to="/dashboard">Open dashboard</Link></Button>
          </div>
        ) : (
          <>
            <div className="relative w-full max-w-[360px]">
              <div className="mb-3 flex items-center justify-between font-mono text-xs text-muted-foreground">
                <span className="truncate">{ad.company}</span>
                <span>{idx + 1} / {ads.length}</span>
              </div>
              <div className="relative mx-auto aspect-[9/16] max-h-[calc(100dvh-11rem)] overflow-hidden border border-border bg-card shadow-card">
                <AdPlayer
                  platform={ad.platform}
                  embedId={ad.embed_id}
                  videoUrl={ad.video_url}
                  title={ad.description ?? ad.company}
                  onDuration={(s) => {
                    if (!Number.isFinite(s) || s <= 0) return;
                    const sec = Math.min(60, Math.max(10, Math.round(s)));
                    setAdDurationSec(sec);
                    if (ad.platform === "video") beginSession(ad.id, sec);
                  }}
                />
                {ad.sponsored && <span className="pointer-events-none absolute left-3 top-3 z-10 bg-primary px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-primary-foreground">Sponsored</span>}
                {phase === "answer" && (
                  <div className="absolute inset-0 flex flex-col justify-end bg-background/95 p-5 animate-vt-rise">
                    <h2 className="font-display text-xl font-bold uppercase">What did you notice?</h2>
                    <p className="mt-1 text-sm text-muted-foreground">Describe the product in your own words. Typing only.</p>
                    <textarea
                      autoFocus value={text} maxLength={600} rows={4}
                      onChange={(e) => setText(e.target.value)}
                      onBeforeInput={(e) => {
                        const ne = e.nativeEvent as InputEvent;
                        if (ne.inputType === "insertFromPaste" || ne.inputType === "insertFromDrop") { e.preventDefault(); toast("Type it yourself — pasting is off here"); return; }
                        typed.current += (ne.data ?? "").length || 1;
                      }}
                      onPaste={(e) => { e.preventDefault(); toast("Type it yourself — pasting is off here"); }}
                      onDrop={(e) => e.preventDefault()}
                      onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}
                      className="mt-4 w-full resize-none border border-border bg-background p-4 text-sm outline-none focus:border-primary"
                      placeholder="It showed a tool that..."
                    />
                    <div className="mt-3 flex items-center justify-between">
                      <span className={`font-mono text-xs tabular ${text.trim().length >= MIN_RESPONSE_CHARS ? "text-primary" : "text-muted-foreground"}`}>{text.trim().length}/{MIN_RESPONSE_CHARS}</span>
                      <Button variant="hero" disabled={submitting || text.trim().length < MIN_RESPONSE_CHARS} onClick={submit}>
                        {submitting ? "Verifying..." : `Claim +${REWARD_TOKENS_PER_AD.toLocaleString("en-US")}`}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <aside className="w-full max-w-[360px] space-y-4 md:mt-8 md:w-72">
              <div className="border border-border bg-card p-6 shadow-card">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Verification</p>
                <div className="mt-4 flex items-end justify-between">
                  <span className="text-sm text-muted-foreground">{phase === "watch" ? "Keep watching" : "Unlocked"}</span>
                  <span className="font-mono text-2xl font-semibold tabular">{phase === "watch" ? `0:${String(left).padStart(2, "0")}` : "OK"}</span>
                </div>
                <div className="mt-4 h-1 bg-secondary"><div className="h-full bg-primary transition-[width] duration-1000" style={{ width: `${pct}%` }} /></div>
                <dl className="mt-6 divide-y border-y border-border font-mono text-xs">
                  <div className="flex justify-between py-2.5"><dt className="uppercase tracking-widest text-muted-foreground">Reward</dt><dd className="tabular text-primary">+{REWARD_TOKENS_PER_AD.toLocaleString("en-US")} TK</dd></div>
                  <div className="flex justify-between py-2.5"><dt className="uppercase tracking-widest text-muted-foreground">Proof</dt><dd>{phase === "watch" ? "Pending" : "Verified"}</dd></div>
                </dl>
                <div className="mt-4 border border-border bg-background px-3 py-3">
                  <p className="flex items-center gap-2 text-xs text-foreground"><Volume2 className="h-3.5 w-3.5 text-primary" /> Tap the video for sound</p>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Sound may start muted on iPhone until you tap.</p>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Progress pauses when the tab is hidden.</p>
              </div>
              <Button variant="outline" className="w-full" disabled={phase !== "reward"} onClick={next}>
                {phase === "watch" ? <><Lock /> Next locked</> : <><ChevronDown /> Next ad</>}
              </Button>
              {phase === "watch" && (
                <Button variant="ghost" className="w-full mt-2 text-xs text-hot" onClick={() => void next()}>
                  Skip ad (no reward)
                </Button>
              )}
              {ad.description && <p className="px-1 text-sm text-muted-foreground line-clamp-4">{ad.description}</p>}
              {ad.click_url && <Button variant="outline" className="w-full" asChild><a href={ad.click_url} target="_blank" rel="noopener noreferrer sponsored">Visit {ad.company}</a></Button>}
            </aside>
          </>
        )}
      </main>
    </div>
  );
}
