import { createMiddleware } from "@tanstack/react-start";
import { db, cfEnv } from "./cf.server";

// `@tanstack/react-start/server` is imported lazily inside the handlers: a
// top-level import would be pulled into the client bundle by the server-function
// modules that share this file, which the import-protection plugin rejects.
async function serverRequest(): Promise<Request | null> {
  const mod = await import("@tanstack/react-start/server");
  try {
    return mod.getRequest();
  } catch {
    return null;
  }
}

export type SessionUser = {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  credits: number;
  ads_watched: number;
  blocked: boolean;
  block_reason: string | null;
  country: string | null;
  is_vpn: boolean;
  discord_id?: string | null;
  joined_guild?: boolean;
  chat_enabled?: boolean;
  created_at: string;
  last_seen_at: string;
};

export type Session = { user: SessionUser; isAdmin: boolean };

const SESSION_COOKIE = "tf_session";
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string): Uint8Array {
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function hmac(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return b64url(new Uint8Array(sig));
}

export async function signValue(payload: Record<string, unknown>, ttlSeconds: number): Promise<string> {
  const secret = cfEnv().SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const body = b64url(enc.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })));
  return `${body}.${await hmac(body, secret)}`;
}

export async function verifyValue<T = Record<string, unknown>>(token: string | null | undefined): Promise<(T & { exp: number }) | null> {
  if (!token) return null;
  const secret = cfEnv().SESSION_SECRET;
  if (!secret) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = await hmac(body, secret);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(unb64url(body))) as T & { exp: number };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** Cookies set on the apex callback must survive on www.videotron.dev. */
export function sharedCookieDomain(origin: string | null | undefined): string | null {
  try {
    const host = new URL(String(origin ?? "")).hostname;
    return host === "videotron.dev" || host === "www.videotron.dev" ? "videotron.dev" : null;
  } catch {
    return null;
  }
}

function domainAttr(domain: string | null | undefined): string {
  return domain ? ` Domain=${domain};` : "";
}

export function sessionCookie(token: string, maxAge = 60 * 60 * 24 * 30, domain?: string | null): string {
  return `${SESSION_COOKIE}=${token}; Path=/;${domainAttr(domain)} HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export function clearSessionCookie(domain?: string | null): string {
  return `${SESSION_COOKIE}=; Path=/;${domainAttr(domain)} HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
export const OAUTH_COOKIE = "tf_oauth";
export const REF_COOKIE = "tf_ref";
const REF_TTL = 60 * 60 * 24 * 180;

export function cleanRefCode(value: unknown): string | null {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9-]{4,32}$/.test(code) ? code : null;
}

/** Signed, HttpOnly first-touch referral cookie shared across apex and www. */
export async function refCookie(code: string, domain?: string | null, maxAge = REF_TTL): Promise<string> {
  const token = await signValue({ code }, maxAge);
  return `${REF_COOKIE}=${encodeURIComponent(token)}; Path=/;${domainAttr(domain)} HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export function clearRefCookie(domain?: string | null): string {
  return `${REF_COOKIE}=; Path=/;${domainAttr(domain)} HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/**
 * First-touch wins: an already locked cookie always beats a later ?ref= or
 * ?invite= parameter. The code itself is validated server-side against the DB.
 */
export async function resolveRefCode(request: Request | null | undefined, candidate?: unknown): Promise<{
  code: string | null;
  locked: boolean;
  fromCookie: boolean;
}> {
  const cookies = parseCookies(request?.headers?.get("cookie"));
  const claims = await verifyValue<{ code: string }>(cookies[REF_COOKIE]).catch(() => null);
  const locked = cleanRefCode(claims?.code);
  if (locked) return { code: locked, locked: true, fromCookie: true };
  return { code: cleanRefCode(candidate), locked: false, fromCookie: false };
}

/** Reads + verifies the signed session cookie from the current request. */
export async function currentSession(): Promise<Session | null> {
  const req = await serverRequest();
  const cookies = parseCookies(req?.headers?.get("cookie"));
  const claims = await verifyValue<{ uid: string }>(cookies[SESSION_COOKIE]);
  if (!claims?.uid) return null;
  const data = await db<Session | null>("me", { userId: claims.uid });
  if (!data?.user) return null;
  return data;
}

export const requireAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const session = await currentSession();
  if (!session) throw new Error("Unauthorized");
  return next({ context: { user: session.user, userId: session.user.id, isAdmin: session.isAdmin } });
});

/** Network + device signals Cloudflare gives us for free. */
export async function requestMeta(req?: Request | null) {
  const request = req ?? (await serverRequest());
  const headers = request?.headers;
  const cf = ((request as unknown as { cf?: Record<string, unknown> } | null)?.cf ?? {}) as {
    country?: string;
    city?: string;
    region?: string;
    asn?: number;
    asOrganization?: string;
    colo?: string;
  };
  const ip = headers?.get("cf-connecting-ip") ?? headers?.get("x-real-ip") ?? headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  return {
    ip,
    country: cf.country || headers?.get("cf-ipcountry") || null,
    city: cf.city || null,
    region: cf.region || null,
    asn: cf.asn || null,
    isp: cf.asOrganization || null,
    colo: cf.colo || null,
    ua: headers?.get("user-agent")?.slice(0, 300) ?? null,
  };
}

export function isAdminEmail(email: string | null | undefined): boolean {
  const list = String(cfEnv().ADMIN_EMAILS ?? "gsal4066@gmail.com")
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.includes(String(email ?? "").toLowerCase());
}
