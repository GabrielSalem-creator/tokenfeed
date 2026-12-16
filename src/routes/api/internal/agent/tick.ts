import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/api/cf.server";
import { internalJson, isInternalRequest } from "@/lib/api/internal.server";

/**
 * Machine-only endpoint for the `tokenfeed-agents` cron Worker.
 * The cron Worker holds INTERNAL_KEY and calls this on a schedule; the same
 * code path also powers the "Run now" button on the admin dashboard.
 */
export const Route = createFileRoute("/api/internal/agent/tick")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isInternalRequest(request)) return internalJson({ ok: false, error: "forbidden" }, 403);
        const [config, dashboard] = await Promise.all([
          db("agentConfig"),
          db<{ runs: unknown[]; insights: unknown[] }>("agentDashboard"),
        ]);
        return internalJson({
          ok: true,
          config,
          latestRun: dashboard?.runs?.[0] ?? null,
          openInsights: (dashboard?.insights ?? []).filter((i) => (i as { status?: string }).status === "open").length,
        });
      },
      POST: async ({ request }) => {
        if (!isInternalRequest(request)) return internalJson({ ok: false, error: "forbidden" }, 403);
        const url = new URL(request.url);
        const force = url.searchParams.get("force") === "1";
        const { runAgentTick } = await import("@/lib/api/agents.server");
        try {
          const result = await runAgentTick({ force, source: "cron" });
          return internalJson({ ok: true, result });
        } catch (e) {
          const message = e instanceof Error ? e.message : "agent tick failed";
          try {
            await db("logEvent", { kind: "agent_error", detail: message.slice(0, 1000) });
          } catch {
            /* ignore */
          }
          return internalJson({ ok: false, error: message }, 500);
        }
      },
    },
  },
});
