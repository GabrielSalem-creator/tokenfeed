import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/api/cf.server";
import { refCookie, resolveRefCode, sharedCookieDomain } from "@/lib/api/auth.server";

/** Locks the first-touch referral code into a signed HttpOnly cookie. */
export const Route = createFileRoute("/api/ref")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const ref = await resolveRefCode(request, url.searchParams.get("code") ?? url.searchParams.get("ref") ?? url.searchParams.get("invite"));
        const params = new URLSearchParams();
        if (ref.code) {
          params.set("invite", ref.code);
          const info = await db<{ disabled: boolean } | null>("inviteInfo", { code: ref.code }).catch(() => null);
          if (info?.disabled) params.set("no_bonus", "1");
        }
        const location = ref.code ? `/auth?${params.toString()}&next=%2Fdashboard` : "/auth";
        const headers = new Headers({ location, "cache-control": "no-store" });
        if (ref.code && !ref.locked) {
          headers.append("set-cookie", await refCookie(ref.code, sharedCookieDomain(url.origin)));
        }
        return new Response(null, { status: 302, headers });
      },
    },
  },
});
