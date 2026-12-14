import { createFileRoute } from "@tanstack/react-router";
import { MODELS } from "@/lib/rules";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

export const Route = createFileRoute("/api/public/v1/models")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: CORS }),
      GET: async () =>
        Response.json(
          {
            object: "list",
            data: Object.entries(MODELS).map(([id, m]) => ({
              id,
              object: "model",
              name: m.label,
              owned_by: m.provider === "opencode" ? "opencode" : "tokenfeed",
              cost_per_call: m.cost,
              description: m.desc,
            })),
          },
          { headers: CORS },
        ),
    },
  },
});
