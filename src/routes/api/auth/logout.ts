import { createFileRoute } from "@tanstack/react-router";
import { clearSessionCookie } from "@/lib/api/auth.server";

export const Route = createFileRoute("/api/auth/logout")({
  server: {
    handlers: {
      POST: async () => {
        const headers = new Headers({
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        headers.append("set-cookie", clearSessionCookie());
        return new Response(JSON.stringify({ ok: true }), { headers });
      },
    },
  },
});
