import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { fetchMe, signOut } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Logo } from "./Logo";
import { LogOut } from "lucide-react";

export function SiteHeader({ credits }: { credits?: number | null }) {
  const [signedIn, setSignedIn] = useState(false);
  const nav = useNavigate();
  useEffect(() => {
    let alive = true;
    fetchMe().then((me) => {
      if (alive) setSignedIn(!!me.user);
    });
    return () => {
      alive = false;
    };
  }, []);
  const link = "rounded-full px-3 py-1.5 text-sm text-muted-foreground transition hover:text-foreground";
  const active = { className: "rounded-full px-3 py-1.5 text-sm bg-secondary text-foreground" };
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Logo />
        <nav className="hidden items-center gap-1 md:flex">
          <Link to="/watch" className={link} activeProps={active}>Watch</Link>
          <Link to="/dashboard" className={link} activeProps={active}>Dashboard</Link>
          <Link to="/docs" className={link} activeProps={active}>Docs</Link>
        </nav>
        <div className="flex items-center gap-2">
          {typeof credits === "number" && (
            <div className="rounded-full glass px-3 py-1.5 font-mono text-sm"><span className="text-primary">◆</span> {credits.toLocaleString()}</div>
          )}
          {signedIn ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Sign out"
              onClick={async () => {
                await signOut();
                nav({ to: "/" });
              }}
            >
              <LogOut />
            </Button>
          ) : (
            <Button variant="hero" size="sm" asChild><Link to="/auth">Sign in</Link></Button>
          )}
        </div>
      </div>
      <nav className="flex justify-center gap-1 pb-2 md:hidden">
        <Link to="/watch" className={link} activeProps={active}>Watch</Link>
        <Link to="/dashboard" className={link} activeProps={active}>Dashboard</Link>
        <Link to="/docs" className={link} activeProps={active}>Docs</Link>
      </nav>
    </header>
  );
}
