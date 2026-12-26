import { createFileRoute } from "@tanstack/react-router";
import { MODELS, PREMIUM_UNLOCK_INVITES, PREMIUM_UNLOCK_ADS } from "@/lib/rules";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-request-id",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export const Route = createFileRoute("/api/public/v1/models")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: CORS }),
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const includeUpstream = url.searchParams.get("upstream") === "1";
        const q = (url.searchParams.get("q") ?? "").toLowerCase().trim();
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") ?? 120) || 120));

        const data = Object.entries(MODELS).map(([id, m]) => ({
          id,
          object: "model",
          name: m.label,
          owned_by: m.provider === "opencode" ? "opencode" : "videotron",
          pricing: { unit: "usd", multiplier: m.multiplier, note: "Billed against your dollar balance. cost_usd and remaining_usd are returned with every call." },
          description: m.desc,
          provider: m.provider,
          locked: "locked" in m ? !!m.locked : false,
          unlock: "locked" in m && m.locked ? { invites: PREMIUM_UNLOCK_INVITES, adsWatched: PREMIUM_UNLOCK_ADS } : null,
          capabilities: { vision: "vision" in m ? !!m.vision : false, chat: true },
          ...("fallback" in m && m.fallback ? { fallback: m.fallback } : {}),
        }));

        let upstream: unknown[] = [];
        if (includeUpstream) {
          const { opencodeModels } = await import("@/lib/api/opencode.server");
          const all = await opencodeModels();
          upstream = all
            .filter((m) => (q ? m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) : true))
            .slice(0, limit)
            .map((m) => ({
              id: m.id,
              object: "model",
              name: m.name,
              owned_by: m.provider,
              cost_per_call: null,
              description: `${m.family ?? "OpenCode model"}${m.context ? ` · ${m.context.toLocaleString()} ctx` : ""}`,
              provider: m.provider,
              upstream: true,
              capabilities: { vision: m.input.image, reasoning: m.reasoning, tools: m.toolcall },
            }));
        }

        return Response.json(
          {
            object: "list",
            data: [...data, ...upstream],
            videotron: {
              curated: data.length,
              upstream_count: upstream.length,
              upstream_endpoint: `${url.origin}/api/public/v1/models?upstream=1`,
            },
          },
          { headers: { ...CORS, "Cache-Control": "public, max-age=300" } },
        );
      },
    },
  },
});
