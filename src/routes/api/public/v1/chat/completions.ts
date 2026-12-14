import { createFileRoute } from "@tanstack/react-router";
import { MODELS, messagesToPrompt, type ModelId } from "@/lib/rules";
import { sha256 } from "@/lib/hash";
import { cfEnv, db } from "@/lib/api/cf.server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });
const fail = (status: number, message: string) => json({ error: { message, type: "tokenfeed_error" } }, status);

export const Route = createFileRoute("/api/public/v1/chat/completions")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: CORS }),
      POST: async ({ request }) => {
        const auth = request.headers.get("authorization") ?? "";
        const key = auth.replace(/^Bearer\s+/i, "").trim();
        if (!/^tf_live_[a-f0-9]{48}$/.test(key)) return fail(401, "Invalid API key");
        type ChatBody = {
          model?: string;
          messages?: { role?: string; content?: unknown }[];
          temperature?: number;
          max_tokens?: number;
          stream?: boolean;
        };
        let body: ChatBody;
        try {
          body = (await request.json()) as ChatBody;
        } catch {
          return fail(400, "Body must be JSON");
        }
        const modelId = (body?.model ?? "big-pickle") as ModelId;
        const model = MODELS[modelId];
        if (!model) return fail(400, `Unknown model. Use one of: ${Object.keys(MODELS).join(", ")}`);
        if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > 100)
          return fail(400, "messages must be a non-empty array");
        if (JSON.stringify(body.messages).length > 200_000) return fail(413, "messages too large");

        const keyHash = await sha256(key);
        const k = await db<{ id: string; userId: string; revoked: boolean } | null>("findKey", { keyHash });
        if (!k || k.revoked) return fail(401, "Invalid or revoked API key");

        const spend = await db<{ ok: boolean; remaining?: number; usageId?: string; error?: string }>("spend", {
          userId: k.userId,
          keyId: k.id,
          model: modelId,
          cost: model.cost,
        });
        if (!spend.ok) {
          if (spend.error === "BLOCKED") return fail(403, "This account is blocked from spending tokens.");
          return fail(402, "Not enough tokens. Watch more ads at TokenFeed to earn more.");
        }

        const refund = async () => {
          if (spend.usageId) await db("refund", { usageId: spend.usageId });
        };
        const env = cfEnv();

        if (model.provider === "opencode") {
          try {
            const { opencodeChat } = await import("@/lib/api/opencode.server");
            const r = await opencodeChat(model.gateway, messagesToPrompt(body.messages));
            if (!r.ok) {
              await refund();
              return fail(502, "Model is busy or unavailable, try again shortly");
            }
            return json({
              id: "chatcmpl-" + crypto.randomUUID(),
              object: "chat.completion",
              created: Math.floor(Date.now() / 1000),
              model: modelId,
              choices: [{ index: 0, message: { role: "assistant", content: r.text }, finish_reason: "stop" }],
              usage: r.usage,
              tokenfeed: { cost: model.cost, remaining_credits: spend.remaining },
            });
          } catch (e) {
            console.error("opencode provider error", e);
            await refund();
            return fail(502, "Model provider error");
          }
        }

        if (!env.LOVABLE_API_KEY) {
          await refund();
          return fail(503, "This model provider is not configured yet.");
        }
        const gw = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${env.LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: model.gateway,
            messages: body.messages,
            ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
            ...(typeof body.max_tokens === "number" ? { max_tokens: Math.min(body.max_tokens, 8000) } : {}),
            ...(typeof body.stream === "boolean" ? { stream: body.stream } : {}),
          }),
        });
        if (!gw.ok) {
          await refund();
          const text = await gw.text();
          console.error("AI gateway error", gw.status, text.slice(0, 400));
          return fail(gw.status === 429 ? 429 : 502, gw.status === 429 ? "Rate limited, try again shortly" : "Model provider error");
        }
        const out = (await gw.json()) as Record<string, unknown>;
        return json({ ...out, model: modelId, tokenfeed: { cost: model.cost, remaining_credits: spend.remaining } });
      },
    },
  },
});
