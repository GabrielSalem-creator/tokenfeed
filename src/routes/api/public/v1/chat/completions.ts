import { createFileRoute } from "@tanstack/react-router";
import {
  MODELS,
  billableTokens,
  capHiddenPrompt,
  REWARD_TOKENS_PER_AD,
  resolveModelId,
  messagesToPrompt,
  estimateTokens,
  reserveTokensForModel,
  tokenCostForModel,
  modelUnlockProgress,
  PREMIUM_UNLOCK_INVITES,
  PREMIUM_UNLOCK_ADS,
} from "@/lib/rules";
import { formatUsd, usdFromTokens } from "@/lib/money";
import { sha256 } from "@/lib/hash";
import { cfEnv, db } from "@/lib/api/cf.server";
import { trackServer } from "@/lib/api/track.server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, x-request-id, idempotency-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "x-request-id, x-videotron-cost-tokens, x-videotron-remaining-tokens, x-videotron-cost-usd, x-videotron-remaining-usd, retry-after",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS, ...extra } });
const fail = (status: number, message: string, type = "videotron_error", extra: Record<string, string> = {}) =>
  json({ error: { message, type } }, status, extra);

type Msg = { role?: string; content?: unknown };
type ChatBody = {
  model?: string;
  messages?: Msg[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  stop?: string | string[];
  stream?: boolean;
};
const ROLES = new Set(["system", "developer", "user", "assistant", "tool"]);

function sseChunk(id: string, created: number, model: string, delta: Record<string, unknown>, finish: string | null = null) {
  return `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

export const Route = createFileRoute("/api/public/v1/chat/completions")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { headers: CORS }),
      POST: async ({ request }) => {
        const started = Date.now();
        const requestId = (request.headers.get("idempotency-key") || request.headers.get("x-request-id") || "").trim().slice(0, 160);
        const auth = request.headers.get("authorization") ?? "";
        const key = auth.replace(/^Bearer\s+/i, "").trim();
        if (!/^vt_live_[a-f0-9]{48}$/.test(key) && !/^tf_live_[a-f0-9]{48}$/.test(key)) {
          return fail(401, "Invalid API key. Expected Authorization: Bearer vt_live_...");
        }

        let body: ChatBody;
        try { body = (await request.json()) as ChatBody; } catch { return fail(400, "Body must be JSON"); }
        const requestedModel = String(body?.model ?? "big-pickle");
        const modelId = resolveModelId(requestedModel);
        const model = modelId ? MODELS[modelId] : null;
        if (!modelId || !model) return fail(400, `Unknown model. Use one of: ${Object.keys(MODELS).join(", ")}`);
        if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > 100)
          return fail(400, "messages must be a non-empty array (max 100)");
        if (body.messages.some((m) => !m || typeof m !== "object" || !ROLES.has(String(m.role ?? ""))))
          return fail(400, "Every message needs a valid role (system, developer, user, assistant, tool)");
        if (JSON.stringify(body.messages).length > 200_000) return fail(413, "messages too large");

        const keyHash = await sha256(key);
        const k = await db<{ id: string; userId: string; revoked: boolean; discordId?: string | null } | null>("findKey", { keyHash });
        if (!k || k.revoked) return fail(401, "Invalid or revoked API key");
        if (!k.discordId) { void trackServer(k.userId, "discord_required", { via: "api" }); }
        if (!k.discordId) return fail(403, "Connect Discord to use the API", "discord_required");
        if ("locked" in model && model.locked) {
          const progress = await db<{ invitedCount: number; adsWatched: number }>("modelUnlock", { userId: k.userId });
          const gate = modelUnlockProgress(progress?.invitedCount, progress?.adsWatched);
          if (!gate.unlocked) {
            void trackServer(k.userId, "model_locked", { model: modelId, via: "api", invites: gate.invites, ads: gate.ads });
            return fail(403, `Model ${model.label} is locked. Invite at least ${PREMIUM_UNLOCK_INVITES} people and watch at least ${PREMIUM_UNLOCK_ADS} ads to unlock (${gate.invites}/${PREMIUM_UNLOCK_INVITES} invites, ${gate.ads}/${PREMIUM_UNLOCK_ADS} ads).`, "model_locked");
          }
        }

        const env = cfEnv();
        const ip = request.headers.get("cf-connecting-ip") ?? "";
        const ipHash = ip ? (await sha256((env.SESSION_SECRET ?? "") + "ip:" + ip)).slice(0, 32) : "noip";
        for (const lim of [
          { bucket: `api:key:${k.id}`, limit: 60, windowMs: 60_000 },
          { bucket: `api:user:${k.userId}`, limit: 120, windowMs: 60_000 },
          { bucket: `api:ip:${ipHash}`, limit: 600, windowMs: 60_000 },
        ]) {
          const r = await db<{ ok: boolean; retryAfter: number }>("rate", lim);
          if (!r?.ok) return fail(429, "Rate limit reached. Retry shortly.", "rate_limit", { "Retry-After": String(Math.max(1, r?.retryAfter ?? 60)), "x-request-id": requestId || crypto.randomUUID() });
        }

        const requestedMax = Number(body.max_completion_tokens ?? body.max_tokens ?? 2048);
        const me = await db<{ user?: { credits: number } } | null>("me", { userId: k.userId }).catch(() => null);
        const balance = Math.max(0, Number(me?.user?.credits ?? 0));
        const estimatedCost = reserveTokensForModel(modelId, body.messages as any, requestedMax, model.provider);
        const reservedCost = Math.min(estimatedCost, balance);
        const promptEstimate = Math.max(1, tokenCostForModel(modelId, Math.max(0, Math.ceil(messagesToPrompt(body.messages as any).length / 4))));
        if (reservedCost < 1) {
          void trackServer(k.userId, "insufficient_balance", { via: "api", model: modelId });
          return fail(402, `No balance available for this call. You have ${formatUsd(balance)}. A typical call uses about ${formatUsd(estimatedCost)}. Each video at https://videotron.dev/watch adds ${formatUsd(REWARD_TOKENS_PER_AD)}, so ${Math.max(1, Math.ceil((estimatedCost - balance) / REWARD_TOKENS_PER_AD))} more would cover it.`);
        }
        const spend = await db<{ ok: boolean; remaining?: number; usageId?: string; error?: string; duplicate?: boolean }>("spend", {
          userId: k.userId, keyId: k.id, model: modelId, cost: reservedCost, requestId: requestId || null,
        });
        if (!spend.ok) {
          if (spend.error === "BLOCKED") return fail(403, "This account is blocked from spending.");
          if (spend.error === "BAD_KEY") return fail(401, "Invalid or revoked API key");
          if (spend.error === "INSUFFICIENT") {
            return fail(402, `No balance available for this call. You have ${formatUsd(balance)}. A typical call uses about ${formatUsd(estimatedCost)}. Watch an ad or invite a friend to top up.`);
          }
          return fail(402, "Could not reserve balance. Try again.");
        }
        if (spend.duplicate) return fail(409, "This Idempotency-Key was already used. Send a new key for a new request.", "duplicate_request", { "x-request-id": requestId });

        const usageId = spend.usageId;
        const remaining = Number(spend.remaining ?? 0);
        type UsageLike = {
          prompt_tokens?: number; completion_tokens?: number; total_tokens?: number;
          reasoning_tokens?: number; cache_read_tokens?: number; cache_write_tokens?: number;
        };
        const refund = async (tokensIn = 0, tokensOut = 0) => { if (usageId) try { await db("refund", { usageId, tokensIn, tokensOut, latencyMs: Date.now() - started }); } catch (e) { console.error("refund failed", e); } };
        const freshBalance = async () => {
          const after = await db<{ user?: { credits: number } } | null>("me", { userId: k.userId }).catch(() => null);
          return Number(after?.user?.credits ?? Math.max(0, balance - reservedCost));
        };
        let viaOpenCode = model.provider === "opencode";
        const record = async (rawUsage: UsageLike = {}) => {
          if (!usageId) return reservedCost;
          const usage = viaOpenCode ? (capHiddenPrompt(rawUsage, body.messages as any) as UsageLike) : rawUsage;
          const tokensIn = Math.max(0, Number(usage.prompt_tokens ?? 0));
          const reasoning = Math.max(0, Number(usage.reasoning_tokens ?? 0));
          const tokensOut = Math.max(0, Number(usage.completion_tokens ?? 0)) + reasoning;
          const measured = billableTokens(usage);
          // Never keep the full reservation when the provider reports no usage:
          // bill only the prompt-estimate floor so a short reply can't erase a
          // whole balance. When usage is reported, reconcile to exactly what
          // was measured (refunds the unused reservation).
          // The multiplier is part of the price: reserve and settle use the same rate.
          const actualCost = measured > 0 ? tokenCostForModel(modelId, measured) : Math.min(reservedCost, promptEstimate);
          await db("recordUsage", { usageId, tokensIn, tokensOut, latencyMs: Date.now() - started, cost: actualCost });
          return actualCost;
        };
        const logEvent = (kind: string, detail: string) => { void db("logEvent", { kind, detail }).catch(() => undefined); };

        const responseId = "chatcmpl-" + crypto.randomUUID();
        const created = Math.floor(Date.now() / 1000);
        const prompt = messagesToPrompt(body.messages as any);
        const responseMeta = { cost_tokens: reservedCost, cost_usd: usdFromTokens(reservedCost), remaining_tokens: remaining, remaining_usd: usdFromTokens(remaining), multiplier: model.multiplier, provider: model.provider, request_id: requestId || responseId };

        const callOpenCode = async (gateway: string) => {
          viaOpenCode = true;
          const { opencodeChat, opencodeStream } = await import("@/lib/api/opencode.server");
          if (body.stream) {
            let upstream: Response;
            try { upstream = await opencodeStream(gateway, prompt, { timeoutMs: 120_000, retry: true }); }
            catch (e) { await refund(); logEvent("provider_error", `opencode stream: ${String((e as Error)?.message ?? e)}`); return fail(502, "Model is busy or unavailable, try again shortly"); }
            // Convert OpenCode SSE to OpenAI SSE
            const reader = (upstream.body as ReadableStream<Uint8Array>).getReader();
            const decoder = new TextDecoder();
            const encoder = new TextEncoder();
            let buffer = "";
            let done = false;
            const stream = new ReadableStream<Uint8Array>({
              async pull(controller) {
                if (done) return;
                const { done: rd, value } = await reader.read();
                if (rd) {
                  if (!done) { done = true; controller.enqueue(encoder.encode(sseChunk(responseId, created, modelId, {}, "stop"))); controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); await record({}); }
                  return;
                }
                buffer += decoder.decode(value, { stream: true });
                const blocks = buffer.split("\n\n"); buffer = blocks.pop() ?? "";
                for (const block of blocks) {
                  let event = "message"; const data: string[] = [];
                  for (const line of block.split("\n")) { if (line.startsWith("event:")) event = line.slice(6).trim(); else if (line.startsWith("data:")) data.push(line.slice(5).trimStart()); }
                  if (!data.length) continue;
                  let payload: any = null; try { payload = JSON.parse(data.join("\n")); } catch { continue; }
                  if (event === "delta") {
                    const text = String(payload?.text ?? ""); if (text) controller.enqueue(encoder.encode(sseChunk(responseId, created, modelId, { content: text })));
                  } else if (event === "error") {
                    done = true; await refund(); logEvent("provider_error", `opencode stream error: ${String(payload?.error ?? payload?.message ?? "error")}`);
                    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: { message: "Model provider error", type: "provider_error" } })}\n\n`));
                    controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); try { await reader.cancel(); } catch {} return;
                  } else if (event === "done") {
                    done = true; controller.enqueue(encoder.encode(sseChunk(responseId, created, modelId, {}, "stop"))); controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); await record({}); try { await reader.cancel(); } catch {} return;
                  }
                }
              },
              async cancel() { done = true; try { await reader.cancel(); } catch {} await refund(); }
            });
            return new Response(stream, { headers: { ...CORS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "x-request-id": responseMeta.request_id, "x-videotron-cost-tokens": String(reservedCost), "x-videotron-remaining-tokens": String(remaining), "x-videotron-cost-usd": String(usdFromTokens(reservedCost)), "x-videotron-remaining-usd": String(usdFromTokens(remaining)) } });
          }
          const r = await opencodeChat(gateway, prompt, { timeoutMs: 120_000, retry: true });
          if (!r.ok) { await refund(); logEvent("provider_error", `opencode chat failed (${r.status}) for ${modelId}`); return fail(502, "Model is busy or unavailable, try again shortly"); }
          const billed = await record(r.usage || {});
          const remainingAfter = await freshBalance();
          return json({ id: responseId, object: "chat.completion", created, model: modelId, choices: [{ index: 0, message: { role: "assistant", content: r.text }, finish_reason: "stop" }], usage: r.usage, videotron: { ...responseMeta, cost_tokens: billed, cost_usd: usdFromTokens(billed), remaining_tokens: remainingAfter, remaining_usd: usdFromTokens(remainingAfter), upstream_model: gateway, session_id: r.sessionId } }, 200, { "x-request-id": responseMeta.request_id, "x-videotron-cost-tokens": String(billed), "x-videotron-remaining-tokens": String(remainingAfter), "x-videotron-cost-usd": String(usdFromTokens(billed)), "x-videotron-remaining-usd": String(usdFromTokens(remainingAfter)) });
        };

        try {
          if (model.provider === "raycode") {
            const { raycodeFetch, raycodeConfigured, meterSse } = await import("@/lib/api/raycode.server");
            if (!raycodeConfigured()) {
              await refund(); logEvent("provider_error", `raycode not configured for ${modelId}`);
              return fail(503, "This model is not available right now. Try another model.");
            }
            const opts = {
              stream: !!body.stream,
              maxTokens: Number(body.max_completion_tokens ?? body.max_tokens ?? 0),
              ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
              ...(typeof body.top_p === "number" ? { topP: body.top_p } : {}),
              ...(body.stop !== undefined ? { stop: body.stop } : {}),
            };
            let upstream: Response;
            try { upstream = await raycodeFetch(model.gateway, body.messages as any, opts); }
            catch (e) { await refund(); logEvent("provider_error", `raycode ${modelId}: ${String((e as Error)?.message ?? e)}`); return fail(502, "Model is busy or unavailable, try again shortly"); }
            if (!upstream.ok || !upstream.body && body.stream) {
              await refund();
              logEvent("provider_error", `raycode ${upstream.status} for ${modelId}`);
              return fail(upstream.status === 429 ? 429 : 502, upstream.status === 429 ? "This model is rate limited right now. Retry shortly." : "Model is busy or unavailable, try again shortly");
            }
            const baseHeaders = (billed: number, left: number) => ({ "x-request-id": responseMeta.request_id, "x-videotron-cost-tokens": String(billed), "x-videotron-remaining-tokens": String(left), "x-videotron-cost-usd": String(usdFromTokens(billed)), "x-videotron-remaining-usd": String(usdFromTokens(left)) });
            if (body.stream) {
              const metered = meterSse(upstream.body!, async (usage, sawContent) => {
                if (usage || sawContent) await record((usage ?? {}) as UsageLike);
                else await refund();
              });
              return new Response(metered, { headers: { ...CORS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", ...baseHeaders(reservedCost, remaining) } });
            }
            const data = (await upstream.json().catch(() => null)) as any;
            if (!data?.choices?.length) { await refund(); logEvent("provider_error", `raycode empty reply for ${modelId}`); return fail(502, "Model returned an empty reply, try again"); }
            const billed = await record(data.usage || {});
            const remainingAfter = await freshBalance();
            return json({ ...data, model: modelId, videotron: { ...responseMeta, cost_tokens: billed, cost_usd: usdFromTokens(billed), remaining_tokens: remainingAfter, remaining_usd: usdFromTokens(remainingAfter), upstream_model: model.gateway } }, 200, baseHeaders(billed, remainingAfter));
          }

          if (model.provider === "alwaysllm") {
            const { alwaysllmAsk } = await import("@/lib/api/alwaysllm.server");
            let result: { answer: string; provider: string; proxy: string | null };
            try {
              result = await alwaysllmAsk({ prompt, model: model.gateway, mode: "best" });
            } catch (e) {
              await refund();
              logEvent("provider_error", `alwaysllm failed for ${modelId}: ${String((e as Error)?.message ?? e)}`);
              return await callOpenCode((model as any).fallback || "opencode/big-pickle");
            }
            const usage = {
              prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)),
              completion_tokens: Math.max(1, estimateTokens(result.answer)),
            };
            const billed = await record(usage);
            const remainingAfter = await freshBalance();
            if (body.stream) {
              const sse = sseChunk(responseId, created, modelId, { role: "assistant", content: result.answer })
                + sseChunk(responseId, created, modelId, {}, "stop") + "data: [DONE]\n\n";
              return new Response(sse, { headers: { ...CORS, "x-request-id": responseMeta.request_id, "x-alwaysllm-provider": result.provider, "x-videotron-cost-tokens": String(billed), "x-videotron-remaining-tokens": String(remainingAfter), "x-videotron-cost-usd": String(usdFromTokens(billed)), "x-videotron-remaining-usd": String(usdFromTokens(remainingAfter)) } });
            }
            return json({
              id: responseId, object: "chat.completion", created, model: modelId,
              choices: [{ index: 0, message: { role: "assistant", content: result.answer }, finish_reason: "stop" }],
              usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
              videotron: { ...responseMeta, cost_tokens: billed, cost_usd: usdFromTokens(billed), remaining_tokens: remainingAfter, remaining_usd: usdFromTokens(remainingAfter), upstream_model: result.provider, alwaysllm_proxy: result.proxy },
            }, 200, { "x-request-id": responseMeta.request_id, "x-alwaysllm-provider": result.provider, "x-videotron-cost-tokens": String(billed), "x-videotron-remaining-tokens": String(remainingAfter), "x-videotron-cost-usd": String(usdFromTokens(billed)), "x-videotron-remaining-usd": String(usdFromTokens(remainingAfter)) });
          }

          if (model.provider === "opencode") return await callOpenCode(model.gateway);

          // Hosted Lovable gateway first; fall back to OpenCode if missing/fails.
          if (env.LOVABLE_API_KEY) {
            try {
              const upstreamBody: any = { model: model.gateway, messages: body.messages, stream: !!body.stream };
              if (typeof body.temperature === "number") upstreamBody.temperature = body.temperature;
              if (typeof body.top_p === "number") upstreamBody.top_p = body.top_p;
              if (body.stop !== undefined) upstreamBody.stop = body.stop;
              const max = Number(body.max_completion_tokens ?? body.max_tokens ?? 0);
              if (max > 0) upstreamBody.max_tokens = Math.min(16000, Math.floor(max));
              const upstream = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${env.LOVABLE_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(upstreamBody) });
              if (upstream.ok && body.stream) {
                // pass through but we can't meter exact tokens from SSE here; keep reserved charge.
                return new Response(upstream.body, { headers: { ...CORS, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "x-request-id": responseMeta.request_id, "x-videotron-cost-tokens": String(reservedCost), "x-videotron-remaining-tokens": String(remaining), "x-videotron-cost-usd": String(usdFromTokens(reservedCost)), "x-videotron-remaining-usd": String(usdFromTokens(remaining)) } });
              }
              if (upstream.ok) {
                const data = (await upstream.json()) as any;
                const billed = await record(data?.usage || {});
                const remainingAfter = await freshBalance();
                return json({ ...data, model: modelId, videotron: { ...responseMeta, cost_tokens: billed, cost_usd: usdFromTokens(billed), remaining_tokens: remainingAfter, remaining_usd: usdFromTokens(remainingAfter), upstream_model: model.gateway } }, 200, { "x-request-id": responseMeta.request_id, "x-videotron-cost-tokens": String(billed), "x-videotron-remaining-tokens": String(remainingAfter), "x-videotron-cost-usd": String(usdFromTokens(billed)), "x-videotron-remaining-usd": String(usdFromTokens(remainingAfter)) });
              }
              // fall through to OpenCode fallback on non-auth upstream error
              if (upstream.status === 401 || upstream.status === 403) {
                await refund(); logEvent("provider_error", `lovable auth ${upstream.status}`);
                return fail(503, "Hosted model provider is not configured. Try an OpenCode model.");
              }
              logEvent("provider_error", `lovable ${upstream.status} fallback to opencode`);
            } catch (e) {
              logEvent("provider_error", `lovable exception fallback: ${String((e as Error)?.message ?? e)}`);
            }
          }
          // Fallback to OpenCode for hosted models
          const fallback = (model as any).fallback || "opencode/big-pickle";
          return await callOpenCode(fallback);
        } catch (e) {
          console.error("chat error", e);
          await refund();
          logEvent("provider_error", `chat exception: ${String((e as Error)?.message ?? e)}`);
          return fail(502, "Model provider error");
        }
      },
    },
  },
});
