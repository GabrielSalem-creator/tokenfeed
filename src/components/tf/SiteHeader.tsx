import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { fetchMe, signOut } from "@/lib/auth-client";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { formatUsd } from "@/lib/money";

export function SiteHeader({ credits, tokens }: { credits?: number | null; tokens?: number | null }) {
  const [signedIn, setSignedIn] = useState(false);
  const nav = useNavigate();

  useEffect(() => {
    let alive = true;
    fetchMe().then((me) => { if (alive) setSignedIn(!!me.user); });
    return () => { alive = false; };
  }, []);

  const link = "border-b-2 border-transparent px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground transition-colors duration-100 hover:text-foreground sm:py-1.5";
  const active = { className: "border-b-2 border-primary px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.18em] text-foreground sm:py-1.5" };
  const value = tokens ?? credits ?? null;

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background/92 backdrop-blur-md">
      <div className="mx-auto max-w-6xl px-5">
        <div className="flex h-14 items-center justify-between gap-3">
          <Logo />
          <nav className="hidden items-center gap-1 sm:flex" aria-label="Main navigation">
            <Link to="/watch" className={link} activeProps={active}>Watch</Link>
            <Link to="/chat" className={link} activeProps={active}>Chat</Link>
            <Link to="/dashboard" className={link} activeProps={active}>Account</Link>
            <Link to="/docs" className={link} activeProps={active}>Docs</Link>
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            <ThemeToggle />
            {value !== null && (
              <Link
                to="/dashboard"
                className="aperture flex h-8 items-center px-3 font-mono text-[11px] font-medium tabular text-signal transition-colors hover:border-signal"
                aria-label={`Balance ${formatUsd(Number(value))}`}
              >
                {formatUsd(Number(value))}
              </Link>
            )}
            {signedIn ? (
              <button
                onClick={async () => { await signOut(); nav({ to: "/" } as any); }}
                className="hidden h-8 items-center px-2 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground transition-colors hover:text-foreground sm:inline-flex"
              >
                Sign out
              </button>
            ) : (
              <Link
                to="/auth"
                search={{ next: "/watch" }}
                className="flex h-8 items-center bg-foreground px-3.5 font-mono text-[10px] uppercase tracking-[0.18em] text-card transition-colors duration-100 hover:bg-primary"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
        <nav className="-mb-px flex items-center gap-0.5 overflow-x-auto sm:hidden" aria-label="Main navigation mobile">
          <Link to="/watch" className={link} activeProps={active}>Watch</Link>
          <Link to="/chat" className={link} activeProps={active}>Chat</Link>
          <Link to="/dashboard" className={link} activeProps={active}>Account</Link>
          <Link to="/docs" className={link} activeProps={active}>Docs</Link>
          {signedIn && (
            <button
              onClick={async () => { await signOut(); nav({ to: "/" } as any); }}
              className="ml-auto shrink-0 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground"
            >
              Sign out
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
