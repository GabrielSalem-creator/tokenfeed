// Client-side behaviour tracking: page views, engagement pings and product events.
// Everything is best-effort, batched, and swallowed on failure — it can never break the UI.
import { trackEvents } from "@/lib/api/track.functions";

type Props = Record<string, string | number | boolean | null>;
type Ev = { kind: string; path?: string | undefined; props?: Props | undefined };
type Attribution = { referrer?: string | undefined; landing?: string | undefined; utm_source?: string | undefined; utm_medium?: string | undefined; utm_campaign?: string | undefined };

const ANON_KEY = "vt_anon";
const FT_KEY = "vt_ft";
let queue: Ev[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let lastInteraction = Date.now();
let started = false;

function anonId(): string {
  try {
    let id = localStorage.getItem(ANON_KEY);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(ANON_KEY, id); }
    return id;
  } catch { return "anon-" + Math.random().toString(36).slice(2, 12); }
}

function attribution(): Attribution {
  try {
    const stored = localStorage.getItem(FT_KEY);
    if (stored) return JSON.parse(stored) as Attribution;
    const q = new URLSearchParams(location.search);
    const ref = document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer.slice(0, 300) : undefined;
    const a: Attribution = { referrer: ref, landing: (location.pathname + location.search).slice(0, 200), utm_source: q.get("utm_source") ?? q.get("ref") ?? undefined, utm_medium: q.get("utm_medium") ?? undefined, utm_campaign: q.get("utm_campaign") ?? undefined };
    localStorage.setItem(FT_KEY, JSON.stringify(a));
    return a;
  } catch { return {}; }
}

export function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length || typeof window === "undefined") return;
  const events = queue.splice(0, 25);
  const clean = events.map((e) => ({ kind: e.kind, path: e.path, props: e.props }));
  trackEvents({ data: { anonId: anonId(), events: clean, attribution: attribution() } }).catch(() => { /* ignore */ });
  if (queue.length) timer = setTimeout(flush, 500);
}

export function track(kind: string, props?: Props, path?: string) {
  if (typeof window === "undefined") return;
  queue.push({ kind, path: path ?? location.pathname, props });
  if (queue.length >= 10) flush();
  else if (!timer) timer = setTimeout(flush, 2500);
}

/** Starts page-level tracking once per tab: engagement pings (60s, only while visible and recently used). */
export function startTracking() {
  if (started || typeof window === "undefined") return;
  started = true;
  const bump = () => { lastInteraction = Date.now(); };
  for (const ev of ["pointerdown", "keydown", "touchstart", "scroll"]) window.addEventListener(ev, bump, { passive: true });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  window.addEventListener("pagehide", flush);
  setInterval(() => {
    if (document.visibilityState === "visible" && Date.now() - lastInteraction < 90_000) track("ping");
  }, 60_000);
}
