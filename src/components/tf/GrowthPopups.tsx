import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { fetchMe, type MeUser } from "@/lib/auth-client";
import { expVariant, BOOST_HOURS } from "@/lib/experiments";
import { INVITER_BONUS_TOKENS, INVITED_BONUS_TOKENS, REFERRAL_MIN_VIDEOS } from "@/lib/rules";
import { formatUsd } from "@/lib/money";
import { track } from "@/lib/track";
import { inviteBoost, comebackOffer, comebackClaim } from "@/lib/api/platform.functions";

const hoursAgo = (key: string) => { try { return (Date.now() - Number(localStorage.getItem(key) ?? 0)) / 3.6e6; } catch { return 999; } };
const stamp = (key: string) => { try { localStorage.setItem(key, String(Date.now())); } catch { /* ignore */ } };

function fmtLeft(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`;
}

type Kind = { exp: "invite_pop" | "low_balance" | "comeback" | "exit_invite"; variant: string };

/** One popup at most per page load. Shows the right strategy for the user's variant and logs exposure either way. */
export function GrowthPopups() {
  const nav = useNavigate();
  const loc = useLocation();
  const boost = useServerFn(inviteBoost);
  const offerFn = useServerFn(comebackOffer);
  const claimOfferFn = useServerFn(comebackClaim);
  const [offerAmt, setOfferAmt] = useState(0);
  const [me, setMe] = useState<MeUser | null>(null);
  const [open, setOpen] = useState<Kind | null>(null);
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const decided = useRef(false);

  useEffect(() => { void fetchMe().then((r) => setMe(r.user)); }, []);

  useEffect(() => {
    if (!me || decided.current || me.blocked) return;
    if (loc.pathname.startsWith("/admin")) return;
    // Don't interrupt a video; the timer and proof step need full attention.
    if (loc.pathname.startsWith("/watch")) return;
    decided.current = true;

    // Welcome back: a real credit bonus that pays after the user's next verified video. Holdout users are logged server-side.
    if (hoursAgo("vt_comeback_at") > 24) {
      void offerFn().then((o) => {
        if (!o?.eligible) { maybeOthers(); return; }
        stamp("vt_comeback_at");
        setOfferAmt(Number(o.amount ?? 0));
        track("exp_exposure", { exp: "comeback", variant: "bonus" });
        setOpen({ exp: "comeback", variant: "bonus" });
      }).catch(() => maybeOthers());
      return;
    }
    maybeOthers();

    const user = me;
    function maybeOthers() {
    const lowBalance = user.credits < 3000;
    if (lowBalance && hoursAgo("vt_lowbal_at") > 12) {
      const variant = expVariant(user.id, "low_balance");
      stamp("vt_lowbal_at");
      track("exp_exposure", { exp: "low_balance", variant, balance: user.credits });
      if (variant !== "control") setOpen({ exp: "low_balance", variant });
      return;
    }
    if (user.ads_watched >= 1 && hoursAgo("vt_invpop_at") > 4) {
      const variant = expVariant(user.id, "invite_pop");
      stamp("vt_invpop_at");
      track("exp_exposure", { exp: "invite_pop", variant, ads: user.ads_watched });
      if (variant === "control") return;
      if (variant === "timed") {
        void boost({ data: { start: true } }).then((r) => { if (r.until) { setUntil(Date.parse(r.until)); setOpen({ exp: "invite_pop", variant }); } }).catch(() => undefined);
      } else setOpen({ exp: "invite_pop", variant });
    }
    }
  }, [me, loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Exit intent: the pointer leaves through the top of the window (desktop) or the tab is hidden and comes back (mobile).
  // Shown at most once per 8 hours and never during a video.
  useEffect(() => {
    if (!me || me.blocked || loc.pathname.startsWith("/admin") || loc.pathname.startsWith("/watch")) return;
    const fire = () => {
      if (open || hoursAgo("vt_exit_at") < 8) return;
      stamp("vt_exit_at");
      track("exp_exposure", { exp: "exit_invite", variant: "five", ads: me.ads_watched });
      setOpen({ exp: "exit_invite", variant: "five" });
    };
    const onLeave = (e: MouseEvent) => { if (e.clientY <= 0) fire(); };
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 5000) { hiddenAt = 0; setTimeout(fire, 800); }
    };
    document.addEventListener("mouseleave", onLeave);
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("mouseleave", onLeave); document.removeEventListener("visibilitychange", onVis); };
  }, [me, loc.pathname, open]);

  useEffect(() => { if (!until) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [until]);

  if (!open || !me) return null;
  const close = () => { track("exp_dismiss", { exp: open.exp, variant: open.variant }); setOpen(null); };
  const go = (to: "/dashboard" | "/watch" | "/chat") => {
    track("exp_click", { exp: open.exp, variant: open.variant });
    if (open.exp === "comeback") void claimOfferFn().catch(() => undefined);
    setOpen(null); nav({ to });
  };
  const left = until ? until - now : 0;
  const expired = open.variant === "timed" && until != null && left <= 0;
  const bonus = formatUsd(INVITER_BONUS_TOKENS);

  let title = "", body = "", cta = "", dest: "/dashboard" | "/watch" | "/chat" = "/dashboard";
  if (open.exp === "exit_invite") {
    title = `Leaving? Invite a friend, get ${bonus}`;
    body = `Every friend who joins and verifies ${REFERRAL_MIN_VIDEOS} videos adds ${bonus} to your balance, and they get ${formatUsd(INVITED_BONUS_TOKENS)}. Ten friends is ${formatUsd(INVITER_BONUS_TOKENS * 10)} of AI credit. Your link takes ten seconds to share.`;
    cta = "Get my invite link";
  } else if (open.exp === "comeback") {
    dest = "/watch";
    title = `Welcome back: +${formatUsd(offerAmt)} extra`;
    body = `Watch and verify one video and we add ${formatUsd(offerAmt)} on top of the normal reward. Once per week, no strings beyond the verified video.`;
    cta = "Watch a video";
  } else if (open.exp === "invite_pop") {
    dest = "/dashboard";
    if (open.variant === "timed" && !expired) {
      title = `Double invite bonus: ${formatUsd(INVITER_BONUS_TOKENS * 2)} each`;
      body = `For the next ${BOOST_HOURS} hours you get ${formatUsd(INVITER_BONUS_TOKENS * 2)} (not ${bonus}) for every friend who joins and verifies ${REFERRAL_MIN_VIDEOS} videos. They still get ${formatUsd(INVITED_BONUS_TOKENS)}.`;
      cta = "Get my invite link";
    } else {
      title = `Every friend you invite is ${bonus}`;
      body = `When a friend joins from your link and verifies ${REFERRAL_MIN_VIDEOS} videos, you get ${bonus} of AI credit and they get ${formatUsd(INVITED_BONUS_TOKENS)}. No Discord needed.`;
      cta = "Get my invite link";
    }
  } else if (open.variant === "watch_cta") {
    title = "Almost out of credit"; body = "Two quick videos add enough for several more messages."; cta = "Watch 2 videos"; dest = "/watch";
  } else {
    title = "Keep your chat going"; body = "Your balance is low. A short video tops it up so you can continue where you left off."; cta = "Top up with a video"; dest = "/watch";
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-[90] flex justify-center p-3 sm:bottom-6 sm:right-6 sm:left-auto sm:justify-end" role="dialog" aria-label={title}>
      <div className="panel w-full max-w-sm p-5 shadow-2xl animate-vt-rise">
        <div className="flex items-start justify-between gap-3">
          <div>
            {open.variant === "timed" && !expired && until && <p className="eyebrow text-primary">Ends in {fmtLeft(left)}</p>}
            <h3 className="mt-1 font-display text-[19px] font-semibold leading-tight">{title}</h3>
          </div>
          <button onClick={close} aria-label="Close" className="eyebrow hover:text-foreground">✕</button>
        </div>
        <p className="mt-2 text-[13px] leading-5 text-muted-foreground">{body}</p>
        <div className="mt-4 flex items-center gap-3">
          <button className="h-10 flex-1 bg-foreground px-4 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-card hover:bg-primary" onClick={() => go(dest)}>{cta}</button>
          <button className="eyebrow hover:text-foreground" onClick={close}>Later</button>
        </div>
      </div>
    </div>
  );
}
