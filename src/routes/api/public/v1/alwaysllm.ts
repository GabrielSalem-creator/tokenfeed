import { createFileRoute } from "@tanstack/react-router";
import { estimatePromptTokens, estimateTokens, messagesToPrompt, reserveTokensForModel } from "@/lib/rules";
import { formatUsd, usdFromTokens } from "@/lib/money";
import { sha256 } from "@/lib/hash";
import { db } from "@/lib/api/cf.server";
import { alwaysllmAsk, modelsInfo, rankTable, statsInfo, type AskOptions } from "@/lib/api/alwaysllm.server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-request-id, idempotency-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": "x-request-id, x-videotron-cost-tokens, x-videotron-remaining-tokens, x-videotron-cost-usd, x-videotron-remaining-usd, x-alwaysllm-provider, retry-after",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS, ...extra } });
const fail = (status: number, message: string, type = "videotron_error", extra: Record<string, string> = {}) =>
  json({ error: { message, type } }, status, extra);

type Msg = { role?: string; content?: unknown };
type AlwaysBody = {
  prompt?: string;
  messages?: Msg[];
  model?: string;
  mode?: "best" | "fast";
  fast?: boolean;
  provider?: string;
  via_proxy?: boolean;
  fresh?: boolean;
  simulate_block?: boolean;
  stream?: boolean;
};
const ROLES = new Set(["system", "developer", "user", "assistant", "tool"]);
const ALLOWED_MODELS = new Set([
  "claude-opus-5-5", "claude-fable-5-1", "claude-fable-5-2", "claude-opus-4-8",
  "gpt-6-luna", "gpt-6-3-astra", "gpt-6-2-astra", "gpt-6-2-astra-pro", "gpt-6-2-sol-pro",
  "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-argon",
  "grok-4", "gpt-5-4", "gpt-5-mini", "gpt-5-nano", "gpt-oss-120b", "qwen3-7", "glm-5-2",
]);

function sseChunk(id: string, created: number, model: string, delta: Record<string, unknown>, finish: string | null = null) {
  return `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

export const Route = createFileRoute("/api/public/v1/alwaysllm")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: CORS }),
      GET: async ({ request }) => {
        const info = new URL(request.url).searchParams.get("info") ?? "rank";
        if (info === "rank") return json({ object: "alwaysllm.rank", data: await rankTable(await db("alwaysllmState")) });
        if (info === "stats") return json({ object: "alwaysllm.stats", data: await statsInfo() });
        if (info === "models") return json({ object: "alwaysllm.models", data: await modelsInfo() });
        return fail(400, "info must be rank, stats, or models");
      },
      POST: async ({ request }) => {
        const started = Date.now();
        const requestId = (request.headers.get("idempotency-key") || request.headers.get("x-request-id") || "").trim().slice(0, 160);
        const auth = request.headers.get("authorization") ?? "";
        const key = auth.replace(/^Bearer\s+/i, "").trim();
        if (!/^vt_live_[a-f0-9]{48}$/.test(key) && !/^tf_live_[a-f0-9]{48}$/.test(key)) {
          return fail(401, "Invalid API key. Expected Authorization: Bearer vt_live_...");
        }

        let body: AlwaysBody;
        try { body = (await request.json()) as AlwaysBody; } catch { return fail(400, "Body must be JSON"); }
        const prompt = typeof body.prompt === "string" ? body.prompt.trim()
          : Array.isArray(body.messages) ? messagesToPrompt(body.messages as any).trim() : "";
        if (!prompt || prompt.length > 20_000) return fail(400, "Provide a non-empty prompt or messages (max 20,000 chars)");
        if (body.messages !== undefined) {
          if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 100)
            return fail(400, "messages must be a non-empty array (max 100)");
          if (body.messages.some((m) => !m || typeof m !== "object" || !ROLES.has(String(m.role ?? ""))))
            return fail(400, "Every message needs a valid role (system, developer, user, assistant, tool)");
        }
        const model = ALLOWED_MODELS.has(String(body.model)) ? String(body.model) : "claude-opus-5-5";
        const mode = body.mode === "fast" || body.fast ? "fast" : "best";
        const force = body.provider && (ALLOWED_MODELS.has(body.provider) || ["freeai", "vireonix", "polli", "kilo", "vlmrun", "blockrun", "grex", "ovh", "aiff"].includes(body.provider))
          ? body.provider : null;
        const opts: AskOptions = {
          prompt, model, mode, force,
          viaProxy: !!body.via_proxy,
          fresh: !!body.fresh,
          simulateBlock: !!body.simulate_block,
        };

        const keyHash = await sha256(key);
        const k = await db<{ id: string; userId: string; revoked: boolean; discordId?: string | null } | null>("findKey", { keyHash });
        if (!k || k.revoked) return fail(401, "Invalid or revoked API key");
        if (!k.discordId) return fail(403, "Connect Discord to use the API", "discord_required");

        const ip = request.headers.get("cf-connecting-ip") ?? "";
        for (const lim of [
          { bucket: `alwaysllm:key:${k.id}`, limit: 20, windowMs: 60_000 },
          { bucket: `alwaysllm:user:${k.userId}`, limit: 40, windowMs: 60_000 },
          { bucket: `api:ip:${ip ? (await sha256(ip)).slice(0, 32) : "noip"}`, limit: 600, windowMs: 60_000 },
        ]) {
          const r = await db<{ ok: boolean; retryAfter: number }>("rate", lim);
          if (!r?.ok) return fail(429, "Rate limit reached. Retry shortly.", "rate_limit", { "Retry-After": String(Math.max(1, r?.retryAfter ?? 60)) });
        }

        // Bill as "big-pickle" (multiplier 1) on measured/prompt estimate.
        const me = await db<{ user?: { credits: number } } | null>("me", { userId: k.userId }).catch(() => null);
        const balance = Math.max(0, Number(me?.user?.credits ?? 0));
        const estimated = reserveTokensForModel("big-pickle", body.messages ?? [{ role: "user", content: prompt }], 2048, "opencode");
        const reserved = Math.min(estimated, balance);
        if (reserved < 1) {
          return fail(402, `No balance available for this call. You have ${formatUsd(balance)}. Watch an ad or invite a friend to top up.`);
        }
        const spend = await db<{ ok: boolean; remaining?: number; usageId?: string; error?: string; duplicate?: boolean }>("spend", {
          userId: k.userId, keyId: k.id, model: "alwaysllm", cost: reserved, requestId: requestId || null,
        });
        if (!spend.ok || spend.duplicate) {
          if (spend.duplicate) return fail(409, "This Idempotency-Key was already used. Send a new key for a new request.", "duplicate_request");
          return fail(402, "Could not reserve balance. Try again.");
        }
        const usageId = spend.usageId;
        const refund = async () => { if (usageId) try { await db("refund", { usageId, tokensIn: 0, tokensOut: 0, latencyMs: Date.now() - started }); } catch {} };
        const settle = async (answer: string) => {
          const tokensIn = body.messages ? estimatePromptTokens(body.messages as any) : Math.max(1, Math.ceil(prompt.length / 4));
          const tokensOut = Math.max(1, estimateTokens(answer));
          const cost = Math.min(reserved, tokensIn + tokensOut);
          if (usageId) await db("recordUsage", { usageId, tokensIn, tokensOut, latencyMs: Date.now() - started, cost });
          const after = await db<{ user?: { credits: number } } | null>("me", { userId: k.userId }).catch(() => null);
          return { cost, remaining: Number(after?.user?.credits ?? Math.max(0, balance - reserved)) };
        };

        try {
          const result = await alwaysllmAsk(opts);
          const { cost, remaining } = await settle(result.answer);
          const headers = {
            "x-request-id": requestId || "alwaysllm-" + crypto.randomUUID(),
            "x-alwaysllm-provider": result.provider,
            "x-videotron-cost-tokens": String(cost),
            "x-videotron-remaining-tokens": String(remaining),
            "x-videotron-cost-usd": String(usdFromTokens(cost)),
            "x-videotron-remaining-usd": String(usdFromTokens(remaining)),
          };
          const meta = { cost_tokens: cost, cost_usd: usdFromTokens(cost), remaining_tokens: remaining, remaining_usd: usdFromTokens(remaining), provider: result.provider, proxy: result.proxy, model, request_id: headers["x-request-id"] };

          if (body.messages === undefined) {
            return json({ provider: result.provider, proxy: result.proxy, model, prompt, answer: result.answer, videotron: meta }, 200, headers);
          }
          const responseId = "chatcmpl-" + crypto.randomUUID();
          const created = Math.floor(Date.now() / 1000);
          if (body.stream) {
            const sse = sseChunk(responseId, created, model, { role: "assistant", content: result.answer })
              + sseChunk(responseId, created, model, {}, "stop") + "data: [DONE]\n\n";
            return new Response(sse, { headers: { ...CORS, ...headers, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" } });
          }
          return json({
            id: responseId, object: "chat.completion", created, model,
            choices: [{ index: 0, message: { role: "assistant", content: result.answer }, finish_reason: "stop" }],
            usage: { prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)), completion_tokens: Math.max(1, estimateTokens(result.answer)), total_tokens: cost },
            videotron: meta,
          }, 200, headers);
        } catch (e) {
          await refund();
          return fail(502, `alwaysllm failed: ${String((e as Error)?.message ?? e).slice(0, 180)}`, "provider_error");
        }
      },
    },
  },
});
