import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "zod";
import { GoogleButton } from "@/components/tf/GoogleButton";
import { Logo } from "@/components/tf/Logo";
import { fetchMe, safeNext } from "@/lib/auth-client";
import { ShieldCheck, Lock, Eye } from "lucide-react";

export const Route = createFileRoute("/auth")({
  validateSearch: z.object({ next: z.string().optional(), error: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Sign in — TokenFeed" },
      { name: "description", content: "Sign in with Google to start earning AI API tokens on TokenFeed." },
      { property: "og:title", content: "Sign in — TokenFeed" },
      { property: "og:description", content: "Sign in with Google to start earning AI API tokens." },
    ],
  }),
  component: AuthPage,
});

const ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in is almost ready — the OAuth client hasn't been added yet.",
  bad_state: "Your sign-in link expired. Please try again.",
  missing_code: "Google didn't return a code. Please try again.",
  token_exchange_failed: "We couldn't verify your Google account. Please try again.",
  audience_mismatch: "This Google client is not allowed for this site. Check the OAuth settings.",
  email_not_verified: "Your Google email isn't verified, so we can't create an account.",
  account_error: "We couldn't create your account. Try again in a moment.",
  database_error: "Our database is waking up. Try again in a few seconds.",
  access_denied: "You cancelled the Google sign-in.",
};

function AuthPage() {
  const { next, error } = Route.useSearch();
  const nav = useNavigate();
  const target = safeNext(next);

  useEffect(() => {
    let alive = true;
    fetchMe().then((me) => {
      if (alive && me.user) nav({ to: target });
    });
    return () => {
      alive = false;
    };
  }, [nav, target]);

  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden bg-hero px-4">
      <div className="pointer-events-none absolute inset-0 grid-lines opacity-60" />
      <div className="relative w-full max-w-md animate-tf-rise rounded-3xl glass p-8 shadow-card">
        <Logo />
        <h1 className="mt-8 text-3xl font-bold leading-tight">
          Watch. Type. <span className="text-gradient-primary">Earn tokens.</span>
        </h1>
        <p className="mt-3 text-muted-foreground">One Google account per person. Each ad you watch adds 1,000 tokens to your API balance.</p>

        {error && (
          <div className="mt-6 rounded-2xl border border-hot/40 bg-hot/10 p-4 text-sm text-hot">
            {ERRORS[error] ?? "Sign-in failed. Please try again."}
          </div>
        )}

        <div className="mt-8">
          <GoogleButton next={target} />
        </div>

        <div className="mt-8 space-y-3 rounded-2xl bg-secondary/60 p-4 text-xs text-muted-foreground">
          <p className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            Google is the only way in. No passwords, no throwaway emails.
          </p>
          <p className="flex items-start gap-3">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            We check your device, network and VPN signals to stop duplicate-account farming.
          </p>
          <p className="flex items-start gap-3">
            <Eye className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            We only read your name, email and profile photo. We never post for you.
          </p>
        </div>
      </div>
    </div>
  );
}
