import { createFileRoute } from "@tanstack/react-router";
import { cfEnv, db } from "@/lib/api/cf.server";
import {
  OAUTH_COOKIE,
  parseCookies,
  requestMeta,
  sessionCookie,
  sharedCookieDomain,
  signValue,
  verifyValue,
  resolveRefCode,
} from "@/lib/api/auth.server";
import { lookupIp } from "@/lib/api/network.server";
import { sha256 } from "@/lib/hash";
import { INVITED_BONUS_TOKENS, SIGNUP_BONUS_TOKENS } from "@/lib/rules";

function safeNext(next: string | null | undefined): string {
  return next && String(next).startsWith("/") && !String(next).startsWith("//") ? String(next) : "/watch";
}

type GoogleClaims = {
  aud?: string;
  iss?: string;
  exp?: number;
  email?: string;
  sub?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
};

function decodeJwt(token: string): GoogleClaims | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const pad = payload.length % 4 ? "=".repeat(4 - (payload.length % 4)) : "";
    return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/") + pad)) as GoogleClaims;
  } catch {
    return null;
  }
}

function safeReturnOrigin(value: unknown, fallback: string): string {
  const origin = String(value ?? "");
  if (/^https:\/\/(www\.)?videotron\.dev$/.test(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return fallback;
}

function fail(origin: string, reason: string, next: string, invite?: string | null, noBonus = false) {
  const params = new URLSearchParams({ error: reason, next });
  if (invite) params.set("invite", invite);
  if (noBonus) params.set("no_bonus", "1");
  const domainAttr = sharedCookieDomain(origin) ? " Domain=videotron.dev;" : "";
  const headers = new Headers({
    location: `${origin}/auth?${params.toString()}`,
    "cache-control": "no-store",
  });
  headers.append("set-cookie", `${OAUTH_COOKIE}=; Path=/api/auth;${domainAttr} HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return new Response(null, { status: 302, headers });
}

export const Route = createFileRoute("/api/auth/google/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const origin = url.origin;
        const env = cfEnv();
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const oauthError = url.searchParams.get("error");
        let noBonus = false;

        if (oauthError) return fail(origin, oauthError, "/watch");
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return fail(origin, "google_not_configured", "/watch");
        if (!code || !state) return fail(origin, "missing_code", "/watch");

        const decoded = await verifyValue<{ n: string; next: string; invite?: string | null; noBonus?: boolean; origin?: string | null }>(state);
        const nonce = parseCookies(request.headers.get("cookie"))[OAUTH_COOKIE];
        const locked = await resolveRefCode(request);
        const invite = locked.locked ? locked.code : (decoded?.invite ?? null);
        noBonus = !!decoded?.noBonus;
        if (invite && !locked.locked) {
          const info = await db<{ disabled: boolean } | null>("inviteInfo", { code: invite }).catch(() => null);
          noBonus = !!info?.disabled;
        }
        if (!decoded || !nonce || decoded.n !== nonce) return fail(origin, "bad_state", "/watch", invite, noBonus);
        const landingOrigin = safeReturnOrigin(decoded?.origin, origin);
        const next = safeNext(decoded.next);

        let tokens: { id_token?: string; access_token?: string } | null = null;
        try {
          const body = new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: `${origin}/api/auth/google/callback`,
            grant_type: "authorization_code",
          });
          const r = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body,
          });
          const j = (await r.json()) as { id_token?: string; access_token?: string; error?: string; error_description?: string };
          if (!r.ok || !j?.id_token) {
            console.error("google token exchange failed", r.status, j);
            return fail(landingOrigin, "token_exchange_failed", next, invite, noBonus);
          }
          tokens = j;
        } catch (e) {
          console.error("google token exchange error", e);
          return fail(landingOrigin, "google_unreachable", next, invite, noBonus);
        }

        const claims = decodeJwt(tokens.id_token!);
        if (!claims) return fail(landingOrigin, "bad_id_token", next, invite, noBonus);
        const aud = String(claims.aud ?? "");
        const iss = String(claims.iss ?? "");
        const exp = Number(claims.exp ?? 0);
        const email = String(claims.email ?? "").toLowerCase();
        const sub = String(claims.sub ?? "");
        const emailVerified = claims.email_verified === true || claims.email_verified === "true";
        if (String(aud ?? "") !== env.GOOGLE_CLIENT_ID) return fail(landingOrigin, "audience_mismatch", next, invite, noBonus);
        if (!["https://accounts.google.com", "accounts.google.com"].includes(iss)) return fail(landingOrigin, "bad_issuer", next, invite, noBonus);
        if (exp * 1000 < Date.now()) return fail(landingOrigin, "expired_token", next, invite, noBonus);
        if (!email || !sub) return fail(landingOrigin, "no_email", next, invite, noBonus);
        if (!emailVerified) return fail(landingOrigin, "email_not_verified", next, invite, noBonus);

        const meta = await requestMeta(request);
        const info = await lookupIp(meta.ip);
        const salt = env.SESSION_SECRET ?? "";
        const ipHash = meta.ip ? await sha256(salt + "ip:" + meta.ip) : null;

        try {
          const result = await db<{ user: { id: string; blocked: boolean } | null }>("auth", {
            sub,
            email,
            name: String(claims.name ?? email.split("@")[0]),
            picture: String(claims.picture ?? ""),
            country: meta.country,
            signupBonusTokens: SIGNUP_BONUS_TOKENS,
            inviteCode: invite,
            inviteRewardTokens: INVITED_BONUS_TOKENS,
            fp: {
              ip: meta.ip,
              ipHash,
              deviceHash: null,
              city: info.city,
              region: info.region,
              country: info.country,
              isp: info.isp,
              asn: info.asn,
              isVpn: info.vpn,
              ua: meta.ua,
            },
          });
          if (!result?.user?.id) return fail(landingOrigin, "account_error", next, invite, noBonus);
          const token = await signValue({ uid: result.user.id }, 60 * 60 * 24 * 30);
          const cookieDomain = sharedCookieDomain(landingOrigin);
          const domainAttr = cookieDomain ? ` Domain=${cookieDomain};` : "";
          const headers = new Headers({ location: `${landingOrigin}${next}`, "cache-control": "no-store" });
          headers.append("set-cookie", sessionCookie(token, 60 * 60 * 24 * 30, cookieDomain));
          headers.append("set-cookie", `${OAUTH_COOKIE}=; Path=/api/auth;${domainAttr} HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
          return new Response(null, { status: 302, headers });
        } catch (e) {
          console.error("sign-in failed", e);
          return fail(landingOrigin, "database_error", next, invite, noBonus);
        }
      },
    },
  },
});
