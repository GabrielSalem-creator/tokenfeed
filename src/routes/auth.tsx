import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { GoogleButton } from "@/components/tf/GoogleButton";
import { DiscordButton } from "@/components/tf/DiscordButton";
import { Logo } from "@/components/tf/Logo";
import { fetchMe, safeNext } from "@/lib/auth-client";
import { SIGNUP_BONUS_TOKENS } from "@/lib/rules";
import { formatUsd } from "@/lib/money";
import { updateProfile } from "@/lib/api/platform.functions";

const SURVEY_KEY = "videotron_survey";

export const Route = createFileRoute("/auth")({
  validateSearch: z.object({ next: z.string().optional(), error: z.string().optional(), invite: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Sign in — Videotron" },
      { name: "description", content: "Sign in with Discord or Google to earn cash on Videotron." },
      { property: "og:title", content: "Sign in — Videotron" },
      { property: "og:description", content: "Sign in with Discord to start earning cash." },
    ],
  }),
  component: AuthPage,
});

const ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in is almost ready — the OAuth client hasn't been added yet.",
  bad_state: "Your sign-in link expired. Please try again.",
  missing_code: "The sign-in didn't return a code. Please try again.",
  token_exchange_failed: "We couldn't verify your Google account. Please try again.",
  audience_mismatch: "This Google client is not allowed for this site. Check the OAuth settings.",
  email_not_verified: "Your Google email isn't verified, so we can't create an account.",
  account_error: "We couldn't create your account. Try again in a moment.",
  database_error: "Our database is waking up. Try again in a few seconds.",
  access_denied: "You cancelled the sign-in.",
  cancelled: "You cancelled the sign-in.",
  discord_not_configured: "Discord sign-in is being set up. Try Google for now.",
  discord_token_failed: "Discord didn't confirm the sign-in. Please try again.",
  discord_account_error: "We couldn't read your Discord profile. Please try again.",
  discord_email_not_verified: "Verify your email on Discord first, then try again.",
  discord_already_linked: "That Discord account is already linked to another Videotron account.",
  discord_cancelled: "You cancelled the Discord sign-in.",
  google_unreachable: "Google didn't respond. Please try again.",
  bad_id_token: "We couldn't verify the sign-in. Please try again.",
  expired_token: "That sign-in expired. Please try again.",
  no_email: "We need an email address to create an account.",
};

function AuthPage() {
  const { next, error, invite } = Route.useSearch();
  useEffect(() => { if (invite) localStorage.setItem("videotron_invite", invite.trim().toUpperCase()); }, [invite]);
  const nav = useNavigate();
  const target = safeNext(next);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const me = await fetchMe();
      if (!alive) return;
      if (me.user) {
        // Sync any onboarding survey filled on the landing page into the profile.
        try {
          const raw = localStorage.getItem(SURVEY_KEY);
          if (raw && !syncing) {
            setSyncing(true);
            try {
              await updateProfile({ data: { profile: raw } });
              localStorage.removeItem(SURVEY_KEY);
            } catch { /* best effort */ } finally {
              setSyncing(false);
            }
          }
        } catch { /* ignore */ }
        nav({ to: target });
      }
    })();
    return () => { alive = false; };
  }, [nav, target, syncing]);

  return (
    <div className="grid min-h-screen place-items-center bg-hero px-5 py-12">
      <div className="w-full max-w-md border border-border bg-card p-8 shadow-card">
        <Logo />
        <p className="mt-9 font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Access / Discord</p>
        <h1 className="mt-3 font-display text-3xl font-bold uppercase leading-tight">Sign in to earn.</h1>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
          One account per person. Join the Discord server, watch ads, and get paid. You start with
          {" "}{formatUsd(SIGNUP_BONUS_TOKENS)}.
        </p>

        {invite && (
          <p className="mt-5 border-l-2 border-primary bg-background px-4 py-3 font-mono text-xs text-primary">
            Invite code {invite.trim().toUpperCase()} will be applied after sign-in.
          </p>
        )}

        {error && (
          <div className="mt-5 border-l-2 border-hot bg-background px-4 py-3 text-sm text-hot">
            {ERRORS[error] ?? "Sign-in failed. Please try again."}
          </div>
        )}

        <div className="mt-8 space-y-3">
          <DiscordButton next={target} invite={invite ?? undefined} />
          <GoogleButton next={target} invite={invite ?? undefined} />
        </div>

        <dl className="mt-8 divide-y border-y border-border font-mono text-xs">
          <div className="flex gap-4 py-3"><dt className="w-16 shrink-0 uppercase tracking-widest text-muted-foreground">Login</dt><dd>Discord first. Google still works.</dd></div>
          <div className="flex gap-4 py-3"><dt className="w-16 shrink-0 uppercase tracking-widest text-muted-foreground">Checks</dt><dd>Device and network signals stop duplicate accounts.</dd></div>
          <div className="flex gap-4 py-3"><dt className="w-16 shrink-0 uppercase tracking-widest text-muted-foreground">Data</dt><dd>Name, email, avatar. We never post for you.</dd></div>
        </dl>
      </div>
    </div>
  );
}
