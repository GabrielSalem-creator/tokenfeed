import { createFileRoute } from "@tanstack/react-router";
import { sha256 } from "@/lib/hash";
import { db } from "@/lib/api/cf.server";
import { MODELS } from "@/lib/rules";
import { usdFromTokens } from "@/lib/money";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

type Dashboard = {
  profile: { credits: number; ads_watched: number; blocked: boolean; display_name: string | null } | null;
  keys: { id: string; name: string; prefix: string; tokens_used: number; revoked: boolean }[];
  usage: { id: string; model: string; cost_tokens: number; refunded: boolean; created_at: string; tokens_in: number; tokens_out: number }[];
  invite?: { code: string | null; invitedCount: number; earnedTokens: number; earnedUsd: number };
};

export const Route = createFileRoute("/api/public/v1/account")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: CORS }),
      GET: async ({ request }) => {
        const key = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
        if (!/^vt_live_[a-f0-9]{48}$/.test(key) && !/^tf_live_[a-f0-9]{48}$/.test(key)) {
          return Response.json({ error: { message: "Invalid API key", type: "videotron_error" } }, { status: 401, headers: CORS });
        }
        const found = await db<{ id: string; userId: string; revoked: boolean; discordId?: string | null } | null>("findKey", { keyHash: await sha256(key) });
        if (!found || found.revoked) {
          return Response.json({ error: { message: "Invalid or revoked API key", type: "videotron_error" } }, { status: 401, headers: CORS });
        }
        if (!found.discordId) {
          return Response.json({ error: { message: "Connect Discord to use the API", type: "videotron_error" } }, { status: 403, headers: CORS });
        }
        const d = await db<Dashboard | null>("dashboard", { userId: found.userId });
        if (!d) {
          return Response.json({ error: { message: "Account not found", type: "videotron_error" } }, { status: 404, headers: CORS });
        }
        return Response.json(
          {
            object: "videotron.account",
            balance_tokens: Number(d.profile?.credits ?? 0),
            balance_usd: usdFromTokens(Number(d.profile?.credits ?? 0)),
            ads_watched: Number(d.profile?.ads_watched ?? 0),
            blocked: !!d.profile?.blocked,
            name: d.profile?.display_name ?? null,
            invite: d.invite ? { ...d.invite, earnedUsd: usdFromTokens(Number(d.invite.earnedTokens ?? 0)) } : null,
            keys: d.keys.map((k) => ({
              id: k.id,
              name: k.name,
              prefix: k.prefix,
              tokens_used: Number(k.tokens_used ?? 0),
              usd_used: usdFromTokens(Number(k.tokens_used ?? 0)),
              revoked: !!k.revoked,
              current: k.id === found.id,
            })),
            recent_usage: d.usage.slice(0, 10).map((u) => ({
              id: u.id,
              model: u.model,
              cost_tokens: Number(u.cost_tokens ?? 0),
              cost_usd: usdFromTokens(Number(u.cost_tokens ?? 0)),
              tokens_in: Number(u.tokens_in ?? 0),
              tokens_out: Number(u.tokens_out ?? 0),
              refunded: !!u.refunded,
              at: u.created_at,
            })),
            models: Object.keys(MODELS),
            limits: { requests_per_minute_per_key: 60, requests_per_minute_per_account: 120 },
          },
          { headers: { ...CORS, "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
