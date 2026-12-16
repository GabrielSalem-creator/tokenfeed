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
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4">
        <Logo />
        <nav className="flex items-center gap-0.5 overflow-x-auto" aria-label="Main navigation">
          <Link to="/watch" className={link} activeProps={active}>Watch</Link>
          <Link to="/chat" className={link} activeProps={active}>Chat</Link>
          <Link to="/dashboard" className={link} activeProps={active}>Account</Link>
          <Link to="/docs" className={link} activeProps={active}>Docs</Link>
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          {value !== null && (
            <Link to="/dashboard" className="hidden border border-border bg-card px-3 py-1.5 font-mono text-xs tabular text-primary hover:border-primary sm:block">
              {Number(value).toLocaleString()} TK
            </Link>
          )}
          {signedIn ? (
            <Button size="sm" variant="ghost" className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground" onClick={async () => { await signOut(); nav({ to: "/" }); }}>
              Sign out
            </Button>
          ) : (
            <Button size="sm" asChild><Link to="/auth" search={{ next: "/watch" }}>Sign in</Link></Button>
          )}
        </div>
      </div>
    </header>
  );
}
