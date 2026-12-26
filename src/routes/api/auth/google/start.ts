import { createFileRoute } from "@tanstack/react-router";
import { cfEnv, db } from "@/lib/api/cf.server";
import { sharedCookieDomain, signValue, OAUTH_COOKIE, refCookie, resolveRefCode } from "@/lib/api/auth.server";

function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/watch";
}

export const Route = createFileRoute("/api/auth/google/start")({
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
        const authQuery = new URLSearchParams({ error: "google_not_configured", next });
        if (invite) authQuery.set("invite", invite);
        if (noBonus) authQuery.set("no_bonus", "1");
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
          return Response.redirect(`${url.origin}/auth?${authQuery.toString()}`, 302);
        }
        const nonce = crypto.randomUUID();
        const state = await signValue({ n: nonce, next, invite, noBonus, origin: url.origin }, 600);
        const redirectUri = `${url.origin}/api/auth/google/callback`;
        const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
        auth.searchParams.set("redirect_uri", redirectUri);
        auth.searchParams.set("response_type", "code");
        auth.searchParams.set("scope", "openid email profile");
        auth.searchParams.set("state", state);
        auth.searchParams.set("prompt", "select_account");
        auth.searchParams.set("include_granted_scopes", "true");
        const domain = sharedCookieDomain(url.origin);
        const domainAttr = domain ? ` Domain=${domain};` : "";
        const headers = new Headers({
          location: auth.toString(),
          "cache-control": "no-store",
        });
        headers.append("set-cookie", `${OAUTH_COOKIE}=${nonce}; Path=/api/auth;${domainAttr} HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
        if (invite && !ref.locked) headers.append("set-cookie", await refCookie(invite, domain));
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
