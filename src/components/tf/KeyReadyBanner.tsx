import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { API_KEY_COOKIE } from "@/lib/auth-client";
import { track } from "@/lib/track";

/** Signing up creates an API key and keeps it in a 10 minute cookie. Show it on every page until it is seen, so it is not silently lost. */
export function KeyReadyBanner() {
  const [key, setKey] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${API_KEY_COOKIE}=([^;]*)`));
    if (m?.[1]) { setKey(decodeURIComponent(m[1])); track("key_banner_seen"); }
  }, []);
  if (!key || hidden || location.pathname.startsWith("/dashboard")) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[95] border-b border-primary/40 bg-card/95 px-4 py-2.5 backdrop-blur">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <span className="font-semibold">Your API key is ready.</span>
        <code className="max-w-[16rem] truncate border border-border bg-background px-2 py-1 font-mono text-[11px]">{key}</code>
        <button className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary hover:underline" onClick={() => { track("key_copied", { via: "banner" }); void navigator.clipboard.writeText(key); toast.success("Copied. It won't be shown again."); }}>Copy</button>
        <Link to="/dashboard" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground hover:text-foreground" onClick={() => track("key_banner_quickstart")}>Quick start →</Link>
        <button aria-label="Dismiss" className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => setHidden(true)}>✕</button>
      </div>
    </div>
  );
}
