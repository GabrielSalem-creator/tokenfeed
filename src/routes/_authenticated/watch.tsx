import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getFeed, startWatch, heartbeatWatch, claimReward, getDashboard, registerDevice } from "@/lib/api/platform.functions";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { VideoStage } from "@/components/tf/VideoStage";
import { RewardBurst } from "@/components/tf/RewardBurst";
import { Button } from "@/components/ui/button";
import { getDeviceId, browserSignals } from "@/lib/device";
import { MIN_WATCH_SECONDS, MIN_RESPONSE_CHARS, REWARD_TOKENS_PER_AD } from "@/lib/rules";
import { Lock, ChevronDown, ShieldAlert, Volume2 } from "lucide-react";
import { formatUsd } from "@/lib/money";
import { fetchMe } from "@/lib/auth-client";
import { track, flush } from "@/lib/track";

export const Route = createFileRoute("/_authenticated/watch")({
  head: () => ({ meta: [
    { title: "Watch & Earn — Videotron" },
    { name: "description", content: "Watch tech videos and earn AI credit each time." },
    { property: "og:title", content: "Watch & Earn — Videotron" },
    { property: "og:description", content: "Watch tech videos, earn AI credit." },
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
  const [nowTick, setNowTick] = useState(() => Date.now());
  const beatAt = useRef(Date.now());
  const seq = useRef(0); const interactions = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const [phase, setPhase] = useState<"watch" | "answer" | "reward">("watch");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [reward, setReward] = useState<{ amount: number; total: number } | null>(null);
  const [firstFree, setFirstFree] = useState(false);
  useEffect(() => { void fetchMe().then((r) => setFirstFree(!!r.user && Number(r.user.ads_watched) === 0)); }, []);
  const typed = useRef(0); const device = useRef("");

  useEffect(() => {
    (async () => {
      device.current = await getDeviceId();
      const [net, feed, dash] = await Promise.all([regFn({ data: { deviceId: device.current } }), feedFn(), dashFn()]);
      if (net.blocked) setBlocked(net.reason ?? "Blocked");
      else if (net.vpn) setBlocked("VPN or proxy detected. Turn it off and reload to earn credit.");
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
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const verifiedRef = useRef(0); verifiedRef.current = verifiedMs;
  const adRef = useRef(ad); adRef.current = ad;

  // product analytics: what people see, skip and abandon
  useEffect(() => {
    if (!ad) return;
    track("ad_view", { adId: ad.id, platform: ad.platform, sponsored: ad.sponsored, position: idx });
    return () => {
      if (phaseRef.current === "watch") track("ad_abandon", { adId: ad.id, platform: ad.platform, watchedSec: Math.round(verifiedRef.current / 1000) });
    };
  }, [ad?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onHide = () => { const a = adRef.current; if (a && phaseRef.current !== "reward") { track("ad_leave", { adId: a.id, phase: phaseRef.current, watchedSec: Math.round(verifiedRef.current / 1000) }); flush(); } };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);
  useEffect(() => { if (phase === "answer" && ad) track("answer_phase", { adId: ad.id }); }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (blocked) track("blocked_seen", { reason: String(blocked).slice(0, 100) }); }, [blocked]);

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
    setSession(null); setElapsed(0); setVerifiedMs(0); shownMax.current = 0; setPhase("watch"); setText(""); typed.current = 0; seq.current = 0; interactions.current = 0; setAdDurationSec(MIN_WATCH_SECONDS);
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
      const sentAt = Date.now();
      try {
        const r: any = await beatFn({ data: { sessionId: session.id, nonce: session.nonce, seq: seq.current, visible: document.visibilityState === 'visible', focused: document.hasFocus(), playing: document.visibilityState === 'visible', interactions: interactions.current, signals: browserSignals() as any } });
        if (!alive) return;
        if (r.ok) { beatAt.current = sentAt; setNowTick(Date.now()); setVerifiedMs(Number(r.watchedMs ?? 0)); if (r.completed) setPhase('answer'); }
        else {
          const e = String(r.error || '').toLowerCase();
          if (e.includes('automation') || e.includes('blocked')) setBlocked(r.error);
          else if (e.includes('reload') || e.includes('expired')) {
            if (e.includes('out of order')) return; // harmless race between overlapping beats
            toast.error(r.error); startedFor.current = ""; setSession(null); beginSession(ad!.id, adDurationSec);
          }
        }
      } catch {}
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [session, phase, beatFn]); // eslint-disable-line react-hooks/exhaustive-deps

  // local display timer only; server-verified progress unlocks claim
  useEffect(() => {
    if (!session || phase !== "watch") return;
    const t = setInterval(() => { setNowTick(Date.now()); if (document.visibilityState === "visible" && document.hasFocus()) setElapsed((e) => e + 1); }, 250);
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
    if (r.bonus > 0) toast.success(`${r.bonusNote ?? "Bonus"}: +${formatUsd(Number(r.bonus))} added to your balance`);
    setFirstFree(false);
    setTokens(Number(r.total)); setPhase("reward"); setReward({ amount: Number(r.reward), total: Number(r.total) });
  }

  // Server heartbeats arrive every 5s; between them we advance the display locally (never more than one beat
  // ahead, and only while the tab is visible) so the countdown ticks every second. The server still decides unlock.
  const requiredMs = session?.requiredMs ?? MIN_WATCH_SECONDS * 1000;
  const active = phase === "watch" && typeof document !== "undefined" && document.visibilityState === "visible";
  const sinceBeat = active ? Math.min(5000, Math.max(0, nowTick - beatAt.current)) : 0;
  const shownRaw = Math.min(requiredMs, verifiedMs + sinceBeat);
  const shownMax = useRef(0);
  if (phase === "watch" && !session) shownMax.current = 0;
  const shownMs = Math.max(shownMax.current, shownRaw);
  shownMax.current = shownMs;
  const pct = Math.min(100, (shownMs / requiredMs) * 100);
  const left = Math.max(0, Math.ceil((requiredMs - shownMs) / 1000));

  return (
    <div className="min-h-screen bg-hero">
      <SiteHeader tokens={tokens} />
      {reward && <RewardBurst amount={reward.amount} total={reward.total} onDone={next} />}
      <main className="mx-auto flex max-w-5xl flex-col items-center gap-6 px-5 py-7 md:flex-row md:items-start md:justify-center md:py-10">
        {needsSurvey ? (
          <div className="panel mt-10 w-full max-w-md p-7">
            <p className="eyebrow text-primary">Quick setup</p>
            <h1 className="mt-4 font-display text-[28px] font-semibold leading-[1.05]">3 taps before you earn</h1>
            <p className="mt-3 text-[13px] leading-6 text-muted-foreground">Answer 3 quick questions so we can match the right ads. No typing, no searching.</p>
            <div className="mt-7 grid gap-2.5">
              <Button variant="hero" className="h-12 w-full" asChild><Link to="/">Start setup</Link></Button>
              <Button variant="outline" className="h-11 w-full font-mono text-[10px] uppercase tracking-[0.16em]" onClick={() => { track("survey_skip"); setNeedsSurvey(false); }}>Skip for now</Button>
            </div>
          </div>
        ) : blocked ? (
          <div className="panel mt-16 w-full max-w-md border-l-2 border-l-hot p-7 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-hot" />
            <h1 className="mt-4 font-display text-2xl font-semibold">Earning paused</h1>
            <p className="mt-2 text-[13px] leading-6 text-muted-foreground">{blocked}</p>
            <Button variant="outline" className="mt-6 font-mono text-[10px] uppercase tracking-[0.16em]" asChild><Link to="/dashboard">Go to dashboard</Link></Button>
          </div>
        ) : !ads ? (
          <div className="panel mt-6 aspect-[9/16] w-full max-w-[360px] animate-pulse p-3">
            <div className="aperture h-full w-full" />
          </div>
        ) : !ad ? (
          <div className="panel mt-16 w-full max-w-md p-7 text-center">
            <p className="eyebrow text-primary">Feed / complete</p>
            <h1 className="mt-4 font-display text-2xl font-semibold">You've seen every ad</h1>
            <p className="mt-2 text-[13px] leading-6 text-muted-foreground">New ads are added regularly. Spend your balance in the meantime.</p>
            <Button variant="hero" className="mt-6" asChild><Link to="/dashboard">Open dashboard</Link></Button>
          </div>
        ) : (
          <>
            <div className="w-full max-w-[380px]">
              <div className="mb-3 flex items-center justify-between eyebrow">
                <span className="truncate text-foreground">{ad.company}</span>
                <span>{String(idx + 1).padStart(2, "0")} / {String(ads.length).padStart(2, "0")}</span>
              </div>
              <div className="panel p-2 sm:p-3">
                <div className="aperture relative mx-auto aspect-[9/16] max-h-[calc(100dvh-12rem)] overflow-hidden rounded-[4px]">
                  <VideoStage
                    platform={ad.platform}
                    embedId={ad.embed_id}
                    videoUrl={ad.video_url}
                    title={ad.description ?? ad.company}
                    onError={(kind) => track("ad_error", { adId: ad.id, kind, platform: ad.platform })}
                    onReady={(ms) => track("ad_ready", { adId: ad.id, platform: ad.platform, ms })}
                    onDuration={(s) => {
                      if (!Number.isFinite(s) || s <= 0) return;
                      const sec = Math.min(60, Math.max(10, Math.round(s)));
                      setAdDurationSec(sec);
                      if (ad.platform === "video") beginSession(ad.id, sec);
                    }}
                  />
                  {ad.sponsored && <span className="pointer-events-none absolute left-3 top-3 z-10 bg-primary px-2.5 py-1 font-mono text-[9px] font-medium uppercase tracking-[0.2em] text-primary-foreground">Sponsored</span>}
                  {phase === "answer" && (
                    <div className="absolute inset-0 flex flex-col justify-end bg-[#101b15] p-5 animate-vt-rise">
                      <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-signal">{firstFree ? "First video is on us" : "Proof / required"}</p>
                      <h2 className="mt-2 font-display text-[22px] font-semibold leading-tight text-[#f1ead9]">{firstFree ? "You watched it. Claim your credit." : "What did you notice?"}</h2>
                      <p className="mt-1 text-[12px] text-[#9aa595]">{firstFree ? "No typing needed for your first video. From the next one we ask for a short answer so we know it was really watched." : "Describe the product in your own words. Typing only."}</p>
                      <textarea
                        autoFocus value={text} maxLength={600} rows={4}
                        onChange={(e) => {
                          const ne = e.nativeEvent as InputEvent;
                          const t = ne.inputType ?? "";
                          if (t === "insertFromPaste" || t === "insertFromDrop") { toast("Type it yourself — pasting is off here"); return; }
                          const grew = e.target.value.length - text.length;
                          if (grew > 0) typed.current += grew;
                          setText(e.target.value);
                        }}
                        onPaste={(e) => { e.preventDefault(); toast("Type it yourself — pasting is off here"); }}
                        onDrop={(e) => e.preventDefault()}
                        onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}
                        className="mt-4 w-full resize-none rounded-[4px] border border-signal/30 bg-[#0a120e] p-3.5 text-[13px] text-[#f1ead9] outline-none placeholder:text-[#6b8396] focus:border-signal"
                        placeholder="It showed a tool that..."
                      />
                      <div className="mt-3 flex items-center justify-between gap-3">
                        <span className={`font-mono text-[11px] tabular ${text.trim().length >= MIN_RESPONSE_CHARS ? "text-signal" : "text-[#9aa595]"}`}>{text.trim().length}/{MIN_RESPONSE_CHARS}</span>
                        <Button variant="hero" className="bg-signal text-[#101b15] hover:bg-white" disabled={submitting || (!firstFree && text.trim().length < MIN_RESPONSE_CHARS)} onClick={submit}>
                          {submitting ? "Verifying..." : `Claim +${formatUsd(REWARD_TOKENS_PER_AD)}`}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
            <aside className="w-full max-w-[380px] space-y-3 md:mt-7 md:w-[300px]">
              <div className="panel p-5">
                <div className="flex items-center justify-between eyebrow">
                  <span>Verification</span>
                  <span className={phase === "watch" ? "text-primary" : "text-primary"}>{phase === "watch" ? "LIVE" : "OK"}</span>
                </div>
                <div className="mt-4 flex items-end justify-between">
                  <span className="text-[13px] text-muted-foreground">{phase === "watch" ? (left === 0 ? "Verifying…" : "Keep watching") : "Unlocked"}</span>
                  <span className="readout text-[32px] font-medium leading-none">{phase === "watch" ? `0:${String(left).padStart(2, "0")}` : "OK"}</span>
                </div>
                <div className="mt-4 h-[3px] bg-secondary"><div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${pct}%` }} /></div>
                <dl className="mt-5 divide-y border-y border-border font-mono text-[11px]">
                  <div className="flex justify-between py-2.5"><dt className="uppercase tracking-[0.16em] text-muted-foreground">Reward</dt><dd className="tabular text-primary">+{formatUsd(REWARD_TOKENS_PER_AD)}</dd></div>
                  <div className="flex justify-between py-2.5"><dt className="uppercase tracking-[0.16em] text-muted-foreground">Proof</dt><dd>{phase === "watch" ? "Pending" : "Verified"}</dd></div>
                </dl>
                <div className="mt-4 flex items-center gap-2 border border-border bg-secondary/50 px-3 py-2.5 text-[11px] text-foreground">
                  <Volume2 className="h-3.5 w-3.5 shrink-0 text-primary" /> Tap the video for sound
                </div>
                <p className="mt-3 text-[11px] leading-4 text-muted-foreground">Progress pauses when the tab is hidden.</p>
              </div>
              <Button variant="outline" className="h-11 w-full font-mono text-[10px] uppercase tracking-[0.16em]" disabled={phase !== "reward"} onClick={next}>
                {phase === "watch" ? <><Lock /> Next locked</> : <><ChevronDown /> Next ad</>}
              </Button>
              {phase === "watch" && (
                <button className="h-9 w-full eyebrow text-hot hover:opacity-75" onClick={() => { track("ad_skip", { adId: ad.id, reason: "user", watchedSec: Math.round(verifiedMs / 1000) }); void next(); }}>
                  Skip ad (no reward)
                </button>
              )}
              {ad.description && <p className="px-1 text-[12px] leading-5 text-muted-foreground line-clamp-4">{ad.description}</p>}
              {ad.click_url && <Button variant="outline" className="w-full font-mono text-[10px] uppercase tracking-[0.16em]" asChild><a href={ad.click_url} target="_blank" rel="noopener noreferrer sponsored">Visit {ad.company}</a></Button>}
            </aside>
          </>
        )}
      </main>
    </div>
  );
}
