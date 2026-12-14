import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/api/cf.server";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const started = Date.now();
        try {
          const stats = await db<{ users: number; ads: number }>("stats");
          return Response.json(
            { ok: true, db: "connected", ...stats, latencyMs: Date.now() - started },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (e) {
          return Response.json(
            { ok: false, db: "unreachable", error: e instanceof Error ? e.message : "unknown" },
            { status: 503, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
