import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { fetchMe, signOut } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Logo } from "./Logo";

export function SiteHeader({ credits, tokens }: { credits?: number | null; tokens?: number | null }) {
  const [signedIn, setSignedIn] = useState(false);
  const nav = useNavigate();

  useEffect(() => {
    let alive = true;
    fetchMe().then((me) => { if (alive) setSignedIn(!!me.user); });
    return () => { alive = false; };
  }, []);

  const link = "border-b-2 border-transparent px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:text-foreground";
  const active = { className: "border-b-2 border-primary px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-foreground" };
  const value = tokens ?? credits ?? null;

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur-sm">
      <div className="mx-auto max-w-6xl px-4">
        <div className="flex h-14 items-center justify-between gap-3">
          <Logo />
          <nav className="hidden items-center gap-0.5 sm:flex" aria-label="Main navigation">
            <Link to="/watch" className={link} activeProps={active}>Watch</Link>
            <Link to="/chat" className={link} activeProps={active}>Chat</Link>
            <Link to="/dashboard" className={link} activeProps={active}>Account</Link>
            <Link to="/docs" className={link} activeProps={active}>Docs</Link>
          </nav>
          <div className="flex shrink-0 items-center gap-2">
            {value !== null && (
              <Link to="/dashboard" className="border border-border bg-card px-2.5 py-1.5 font-mono text-[11px] tabular text-primary hover:border-primary sm:px-3 sm:text-xs">
                {Number(value).toLocaleString()} <span className="text-muted-foreground">TK</span>
              </Link>
            )}
            {signedIn ? (
              <Button size="sm" variant="ghost" className="hidden font-mono text-[11px] uppercase tracking-widest text-muted-foreground sm:inline-flex" onClick={async () => { await signOut(); nav({ to: "/" } as any); }}>
                Sign out
              </Button>
            ) : (
              <Button size="sm" className="h-9 px-3 font-mono text-[11px] uppercase tracking-widest" asChild><Link to="/auth" search={{ next: "/watch" }}>Sign in</Link></Button>
            )}
          </div>
        </div>
        <nav className="flex items-center gap-1 overflow-x-auto pb-2 sm:hidden" aria-label="Main navigation mobile">
          <Link to="/watch" className={link} activeProps={active}>Watch</Link>
          <Link to="/chat" className={link} activeProps={active}>Chat</Link>
          <Link to="/dashboard" className={link} activeProps={active}>Account</Link>
          <Link to="/docs" className={link} activeProps={active}>Docs</Link>
        </nav>
      </div>
    </header>
  );
}
