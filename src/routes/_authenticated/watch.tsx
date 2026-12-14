import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getFeed, startWatch, claimReward, getDashboard, registerDevice } from "@/lib/api/platform.functions";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { AdPlayer } from "@/components/tf/AdPlayer";
import { RewardBurst } from "@/components/tf/RewardBurst";
import { Button } from "@/components/ui/button";
import { getDeviceId } from "@/lib/device";
import { MIN_WATCH_SECONDS, MIN_RESPONSE_CHARS } from "@/lib/rules";
import { Lock, ChevronDown, ShieldAlert, Volume2 } from "lucide-react";

export const Route = createFileRoute("/_authenticated/watch")({
  head: () => ({ meta: [
    { title: "Watch & Earn — TokenFeed" },
    { name: "description", content: "Watch tech company videos and earn 1,000 AI tokens each." },
    { property: "og:title", content: "Watch & Earn — TokenFeed" },
    { property: "og:description", content: "Watch tech videos, earn AI API tokens." },
  ] }),
  component: Watch,
});

type Ad = { id: string; platform: string; embed_id: string; company: string; description: string | null; video_url: string | null; click_url: string | null; sponsored: boolean };

function Watch() {
  const feedFn = useServerFn(getFeed);
  const startFn = useServerFn(startWatch);
  const claimFn = useServerFn(claimReward);
  const dashFn = useServerFn(getDashboard);
  const regFn = useServerFn(registerDevice);

  const [ads, setAds] = useState<Ad[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [credits, setCredits] = useState<number | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [session, setSession] = useState<string | null>(null);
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
      setAds(feed.ads); setCredits(dash.profile?.credits ?? 0);
    })().catch(() => toast.error("Could not load your feed"));
  }, [regFn, feedFn, dashFn]);

  const ad = ads?.[idx];

  // start a server-stamped session for each ad
  useEffect(() => {
    if (!ad || blocked) return;
    setSession(null); setElapsed(0); setPhase("watch"); setText(""); typed.current = 0;
    startFn({ data: { adId: ad.id, deviceId: device.current } }).then((r) => {
      if (r.ok) setSession(r.sessionId); else { setBlocked(r.error); }
    });
  }, [ad?.id, blocked, startFn]);

  // visible-only timer
  useEffect(() => {
    if (!session || phase !== "watch") return;
    const t = setInterval(() => { if (document.visibilityState === "visible" && document.hasFocus()) setElapsed((e) => e + 1); }, 1000);
    return () => clearInterval(t);
  }, [session, phase]);
  useEffect(() => { if (elapsed >= MIN_WATCH_SECONDS && phase === "watch") setPhase("answer"); }, [elapsed, phase]);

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
    const r = await claimFn({ data: { sessionId: session, text, typedChars: typed.current } });
    setSubmitting(false);
    if (!r.ok) { const m = r.error ?? "Error"; toast.error(m); if (m.includes("paste") || m.includes("hand")) { setText(""); typed.current = 0; } return; }
    setCredits(r.total); setPhase("reward"); setReward({ amount: r.reward, total: r.total });
  }

  const pct = Math.min(100, (elapsed / MIN_WATCH_SECONDS) * 100);
  const left = Math.max(0, MIN_WATCH_SECONDS - elapsed);

  return (
    <div className="min-h-screen bg-hero">
      <SiteHeader credits={credits} />
      {reward && <RewardBurst amount={reward.amount} total={reward.total} onDone={next} />}
      <main className="mx-auto flex max-w-5xl flex-col items-center gap-6 px-4 py-6 md:flex-row md:items-start md:justify-center">
        {blocked ? (
          <div className="mt-16 max-w-md rounded-3xl glass p-8 text-center shadow-card">
            <ShieldAlert className="mx-auto h-10 w-10 text-hot" />
            <h1 className="mt-4 text-2xl font-bold">Earning paused</h1>
            <p className="mt-2 text-muted-foreground">{blocked}</p>
            <Button variant="glass" className="mt-6" asChild><Link to="/dashboard">Go to dashboard</Link></Button>
          </div>
        ) : !ads ? (
          <div className="mt-6 aspect-[9/16] w-full max-w-[360px] animate-pulse rounded-[2rem] bg-card" />
        ) : !ad ? (
          <div className="mt-16 max-w-md rounded-3xl glass p-8 text-center shadow-card">
            <h1 className="text-2xl font-bold">You've watched everything 🎉</h1>
            <p className="mt-2 text-muted-foreground">New ads are added regularly. Spend your tokens in the meantime.</p>
            <Button variant="hero" className="mt-6" asChild><Link to="/dashboard">Open dashboard</Link></Button>
          </div>
        ) : (
          <>
            <div className="relative w-full max-w-[360px]">
              <div className="mb-3 flex items-center justify-between font-mono text-xs text-muted-foreground">
                <span className="truncate">{ad.company}</span>
                <span>{idx + 1} / {ads.length}</span>
              </div>
              <div className="relative mx-auto aspect-[9/16] max-h-[calc(100dvh-11rem)] overflow-hidden rounded-[2rem] border bg-card shadow-card">
                <AdPlayer platform={ad.platform} embedId={ad.embed_id} videoUrl={ad.video_url} title={ad.description ?? ad.company} />
                {ad.sponsored && <span className="absolute left-3 top-3 z-10 rounded-full bg-hot px-2.5 py-1 font-mono text-[10px] font-semibold uppercase text-primary-foreground">Sponsored</span>}
                {phase === "answer" && (
                  <div className="absolute inset-0 flex flex-col justify-end bg-background/85 p-5 backdrop-blur-md animate-tf-rise">
                    <h2 className="text-xl font-bold">What did you notice?</h2>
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
                      className="mt-4 w-full resize-none rounded-2xl border bg-input/40 p-4 text-sm outline-none focus:ring-2 focus:ring-ring"
                      placeholder="It showed a tool that…"
                    />
                    <div className="mt-3 flex items-center justify-between">
                      <span className={`font-mono text-xs ${text.trim().length >= MIN_RESPONSE_CHARS ? "text-primary" : "text-muted-foreground"}`}>{text.trim().length}/{MIN_RESPONSE_CHARS}</span>
                      <Button variant="hero" disabled={submitting || text.trim().length < MIN_RESPONSE_CHARS} onClick={submit}>{submitting ? "Checking…" : "Claim +1,000"}</Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <aside className="w-full max-w-[360px] space-y-4 md:mt-8 md:w-72">
              <div className="rounded-3xl glass p-6 shadow-card">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">{phase === "watch" ? "Keep watching" : "Unlocked"}</span>
                  <span className="font-mono text-2xl font-semibold">{phase === "watch" ? `0:${String(left).padStart(2, "0")}` : "✓"}</span>
                </div>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-gradient-primary transition-all duration-1000" style={{ width: `${pct}%` }} /></div>
                <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"><Volume2 className="h-3.5 w-3.5" /> Tap the video to unmute.</p>
                <p className="mt-2 text-xs text-muted-foreground">The timer pauses if you switch tabs.</p>
              </div>
              <Button variant="glass" className="w-full" disabled={phase !== "reward"} onClick={next}>
                {phase === "watch" ? <><Lock /> Next locked</> : <><ChevronDown /> Next ad</>}
              </Button>
              {ad.description && <p className="px-2 text-sm text-muted-foreground line-clamp-4">{ad.description}</p>}
              {ad.click_url && <Button variant="glass" className="w-full" asChild><a href={ad.click_url} target="_blank" rel="noopener noreferrer sponsored">Visit {ad.company}</a></Button>}
            </aside>
          </>
        )}
      </main>
    </div>
  );
}
