import { createFileRoute } from "@tanstack/react-router";
import { cfEnv, db } from "@/lib/api/cf.server";
import { API_KEY_COOKIE } from "@/lib/auth-client";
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

function safeReturnOrigin(value: unknown, fallback: string): string {
  const origin = String(value ?? "");
  if (/^https:\/\/(www\.)?videotron\.dev$/.test(origin)) return origin;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return fallback;
}

type DiscordTokens = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
type DiscordUser = { id?: string; username?: string; global_name?: string | null; avatar?: string | null; email?: string; verified?: boolean };

type ApiResult<T> = { ok: boolean; status: number; data: T | null };

/** Discord can rate-limit aggressively; respect retry_after without logging secrets. */
async function discordApi<T>(url: string, init: RequestInit, label: string): Promise<ApiResult<T>> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, init);
    if (response.status === 429 && attempt < 2) {
      const body = (await response.json().catch(() => null)) as { retry_after?: number } | null;
      const seconds = Math.min(5, Math.max(1, Number(body?.retry_after) || 1));
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      continue;
    }
    const data = (await response.json().catch(() => null)) as T | null;
    if (!response.ok) console.error(`discord ${label} failed`, response.status);
    return { ok: response.ok, status: response.status, data };
  }
  return { ok: false, status: 429, data: null };
}

function avatarUrl(id: string, avatar: string | null | undefined): string {
  return avatar ? `https://cdn.discordapp.com/avatars/${id}/${avatar}.png` : "https://cdn.discordapp.com/embed/avatars/0.png";
}

async function newApiKey(userId: string): Promise<string | null> {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const raw = "vt_live_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const result = await db<{ ok: boolean } | null>("createKey", {
    userId,
    name: "Discord signup",
    keyHash: await sha256(raw),
    prefix: raw.slice(0, 14),
  });
  return result?.ok ? raw : null;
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

export const Route = createFileRoute("/api/auth/discord/callback")({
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

        if (oauthError === "access_denied") return fail(origin, "cancelled", "/watch");
        if (oauthError) return fail(origin, "discord_cancelled", "/watch");
        if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
          return fail(origin, "discord_not_configured", "/watch");
        }
        if (!code || !state) return fail(origin, "missing_code", "/watch");

        const decoded = await verifyValue<{ n: string; next: string; invite?: string | null; noBonus?: boolean; origin?: string | null; linkUserId?: string | null }>(state);
        const nonce = parseCookies(request.headers.get("cookie"))[OAUTH_COOKIE];
        const locked = await resolveRefCode(request);
        const invite = locked.locked ? locked.code : (decoded?.invite ?? null);
        noBonus = !!decoded?.noBonus;
        if (invite && !locked.locked) {
          const info = await db<{ disabled: boolean } | null>("inviteInfo", { code: invite }).catch(() => null);
          noBonus = !!info?.disabled;
        }
        if (!decoded || !nonce || decoded.n !== nonce) return fail(origin, "bad_state", "/watch", invite, noBonus);
        const landingOrigin = safeReturnOrigin(decoded.origin, origin);
        const next = safeNext(decoded.next);
        const redirectUri = env.DISCORD_REDIRECT_URI || `${origin}/api/auth/discord/callback`;

        const basic = btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`);
        const tokenResult = await discordApi<DiscordTokens>("https://discord.com/api/oauth2/token", {
          method: "POST",
          headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
          }),
        }, "token exchange");
        const accessToken = tokenResult.data?.access_token;
        if (!tokenResult.ok || !accessToken) return fail(landingOrigin, "discord_token_failed", next, invite, noBonus);

        const userResult = await discordApi<DiscordUser>("https://discord.com/api/users/@me", {
          headers: { authorization: `Bearer ${accessToken}` },
        }, "user");
        const d = userResult.data;
        if (!userResult.ok || !d?.id || !d.email) return fail(landingOrigin, "discord_account_error", next, invite, noBonus);
        if (d.verified === false) return fail(landingOrigin, "discord_email_not_verified", next, invite, noBonus);

        let joinedGuild = false;
        if (!env.DISCORD_GUILD_ID || !env.DISCORD_BOT_TOKEN) {
          // Previously silent: the user was never added and nobody could tell why.
          const missing = [!env.DISCORD_GUILD_ID && "DISCORD_GUILD_ID", !env.DISCORD_BOT_TOKEN && "DISCORD_BOT_TOKEN"].filter(Boolean).join(",");
          console.error("discord guild join skipped, missing", missing);
          void db("logEvent", { kind: "discord_join_skipped", detail: `missing ${missing}` }).catch(() => undefined);
        }
        if (env.DISCORD_GUILD_ID && env.DISCORD_BOT_TOKEN) {
          const join = await discordApi<unknown>(
            `https://discord.com/api/guilds/${encodeURIComponent(env.DISCORD_GUILD_ID)}/members/${encodeURIComponent(d.id)}`,
            {
              method: "PUT",
              headers: {
                authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
                "content-type": "application/json",
              },
              body: JSON.stringify({ access_token: accessToken }),
            },
            "guild join",
          );
          joinedGuild = join.ok;
          if (!join.ok) {
            const body = (join.data ?? {}) as { code?: number; message?: string };
            const detail = `status ${join.status} code ${body.code ?? "?"} ${String(body.message ?? "").slice(0, 120)}`;
            console.error("discord guild join failed:", detail);
            void db("logEvent", { kind: "discord_join_fail", detail }).catch(() => undefined);
          } else {
            void db("logEvent", { kind: "discord_join_ok", detail: `status ${join.status}` }).catch(() => undefined);
          }
        }

        // Already in the server (joined by invite earlier, or the bot is not set up)?
        // The user's own token can tell us with the `guilds` scope.
        if (!joinedGuild && env.DISCORD_GUILD_ID) {
          const g = await discordApi<{ id?: string }[]>("https://discord.com/api/users/@me/guilds", { headers: { authorization: `Bearer ${accessToken}` } }, "guild list");
          if (g.ok && Array.isArray(g.data) && g.data.some((x) => x?.id === env.DISCORD_GUILD_ID)) {
            joinedGuild = true;
            void db("logEvent", { kind: "discord_already_member", detail: "detected via guilds scope" }).catch(() => undefined);
          }
        }

        const meta = await requestMeta(request);
        const info = await lookupIp(meta.ip);
        const salt = env.SESSION_SECRET ?? "";
        const ipHash = meta.ip ? await sha256(salt + "ip:" + meta.ip) : null;
        const displayName = String(d.global_name || d.username || d.email.split("@")[0]);

        try {
          const result = await db<{ user: { id: string; blocked: boolean } | null; created?: boolean; ok?: boolean; error?: string }>("auth", {
            provider: "discord",
            sub: d.id,
            discordId: d.id,
            discordUsername: displayName,
            email: String(d.email).toLowerCase().trim(),
            name: displayName,
            picture: avatarUrl(d.id, d.avatar),
            country: meta.country,
            joinedGuild,
            linkUserId: decoded.linkUserId ?? null,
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
          if (result?.error === "DISCORD_ALREADY_LINKED") return fail(landingOrigin, "discord_already_linked", next, invite, noBonus);
          if (!result?.user?.id) return fail(landingOrigin, "account_error", next, invite, noBonus);

          const session = await signValue({ uid: result.user.id }, 60 * 60 * 24 * 30);
          const cookieDomain = sharedCookieDomain(landingOrigin);
          const domainAttr = cookieDomain ? ` Domain=${cookieDomain};` : "";
          const headers = new Headers({ location: `${landingOrigin}${next}`, "cache-control": "no-store" });
          headers.append("set-cookie", sessionCookie(session, 60 * 60 * 24 * 30, cookieDomain));
          headers.append("set-cookie", `${OAUTH_COOKIE}=; Path=/api/auth;${domainAttr} HttpOnly; Secure; SameSite=Lax; Max-Age=0`);

          if (result.created) {
            try {
              const raw = await newApiKey(result.user.id);
              if (raw) {
                headers.append("set-cookie", `${API_KEY_COOKIE}=${encodeURIComponent(raw)}; Path=/;${domainAttr} Secure; SameSite=Lax; Max-Age=600`);
              }
            } catch (e) {
              console.error("discord api key creation failed", e);
            }
          }
          return new Response(null, { status: 302, headers });
        } catch (e) {
          console.error("discord sign-in failed", e);
          return fail(landingOrigin, "database_error", next, invite, noBonus);
        }
      },
    },
  },
});
