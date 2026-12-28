import { createFileRoute } from "@tanstack/react-router";
import { cfEnv, db } from "@/lib/api/cf.server";
import { sharedCookieDomain, signValue, OAUTH_COOKIE, parseCookies, verifyValue, refCookie, resolveRefCode } from "@/lib/api/auth.server";

function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export const Route = createFileRoute("/api/auth/discord/start")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const env = cfEnv();
        const next = safeNext(url.searchParams.get("next"));
        const rawInvite = url.searchParams.get("invite") ?? url.searchParams.get("ref");
        const ref = await resolveRefCode(request, rawInvite);
        const invite = ref.code;
        const info = invite ? await db<{ disabled: boolean } | null>("inviteInfo", { code: invite }).catch(() => null) : null;
        const noBonus = !!info?.disabled;
        const authQuery = new URLSearchParams({ error: "discord_not_configured", next });
        if (invite) authQuery.set("invite", invite);
        if (noBonus) authQuery.set("no_bonus", "1");

        // If logged in, link Discord to the current account instead of creating a separate one.
        const cookies = parseCookies(request.headers.get("cookie"));
        const session = await verifyValue<{ uid: string }>(cookies["tf_session"]).catch(() => null);
        const linkUserId = session?.uid ? String(session.uid) : null;

        if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) {
          return Response.redirect(`${url.origin}/auth?${authQuery.toString()}`, 302);
        }

        const nonce = crypto.randomUUID();
        const state = await signValue({ n: nonce, next, invite, noBonus, origin: url.origin, linkUserId }, 600);
        const redirectUri = env.DISCORD_REDIRECT_URI || `${url.origin}/api/auth/discord/callback`;
        const auth = new URL("https://discord.com/oauth2/authorize");
        auth.searchParams.set("response_type", "code");
        auth.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
        auth.searchParams.set("redirect_uri", redirectUri);
        auth.searchParams.set("scope", "identify email guilds guilds.join");
        auth.searchParams.set("state", state);
        auth.searchParams.set("prompt", "consent");

        const domain = sharedCookieDomain(url.origin);
        const domainAttr = domain ? ` Domain=${domain};` : "";
        const headers = new Headers({ location: auth.toString(), "cache-control": "no-store" });
        headers.append("set-cookie", `${OAUTH_COOKIE}=${nonce}; Path=/api/auth;${domainAttr} HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
        if (invite && !ref.locked) headers.append("set-cookie", await refCookie(invite, domain));
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
