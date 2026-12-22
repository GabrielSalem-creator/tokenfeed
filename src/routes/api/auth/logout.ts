import { createFileRoute } from "@tanstack/react-router";
import { clearSessionCookie, sharedCookieDomain } from "@/lib/api/auth.server";

export const Route = createFileRoute("/api/auth/logout")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = new URL(request.url).origin;
        const headers = new Headers({
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        headers.append("set-cookie", clearSessionCookie(sharedCookieDomain(origin)));
        return new Response(JSON.stringify({ ok: true }), { headers });
      },
    },
  },
});
