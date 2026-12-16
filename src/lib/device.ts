// Stable-ish browser fingerprint used to stop one person making many accounts.
export async function getDeviceId(): Promise<string> {
  const KEY = "vt_did";
  let stored = localStorage.getItem(KEY);
  const parts: string[] = [
    navigator.userAgent, navigator.language, String(screen.width) + "x" + screen.height, String(screen.colorDepth),
    Intl.DateTimeFormat().resolvedOptions().timeZone, String(navigator.hardwareConcurrency ?? ""), navigator.platform ?? "",
  ];
  try {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    if (ctx) { ctx.textBaseline = "top"; ctx.font = "16px Arial"; ctx.fillStyle = "#f60"; ctx.fillRect(0, 0, 80, 20); ctx.fillStyle = "#069"; ctx.fillText("Videotron✓", 2, 2); parts.push(c.toDataURL()); }
    const gl = document.createElement("canvas").getContext("webgl");
    const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
    if (gl && dbg) parts.push(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)));
  } catch { /* ignore */ }
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  const hw = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (!stored) { stored = crypto.randomUUID(); localStorage.setItem(KEY, stored); }
  return hw; // hardware signature survives clearing storage / new Google account
}

/** Browser-side integrity signals checked by the server before awarding credits. */
export function browserSignals() {
  const nav = navigator as Navigator & { webdriver?: boolean; deviceMemory?: number };
  const ua = nav.userAgent ?? "";
  return {
    webdriver: nav.webdriver === true,
    headless: /headless|phantomjs|puppeteer|playwright|selenium|electron\/|jsdom/i.test(ua),
    ua: ua.slice(0, 400),
    screen: `${screen.width}x${screen.height}x${screen.colorDepth}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    platform: nav.platform ?? "",
    language: nav.language ?? "",
    touch: (nav.maxTouchPoints ?? 0) > 0,
    hardware: nav.hardwareConcurrency ?? 0,
  };
}
