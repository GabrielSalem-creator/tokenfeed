import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth } from "@/lib/api/auth.server";
import { cfEnv, db } from "@/lib/api/cf.server";
import { MODELS, resolveModelId, messagesToPrompt, reserveTokensForModel, tokenCostForModel } from "@/lib/rules";

const Msg = z.object({ role: z.enum(["system", "user", "assistant"]), content: z.string().min(1).max(12000) });
export const chatCompletion = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ model: z.string().default("big-pickle"), messages: z.array(Msg).min(1).max(40) }).parse(d))
  .handler(async ({ data, context }) => {
    const modelId = resolveModelId(data.model) ?? "big-pickle";
    const model = MODELS[modelId];
    const reserved = reserveTokensForModel(modelId, data.messages as any, 2048);
    const spend = await db<{ ok: boolean; remaining?: number; usageId?: string; error?: string }>("spend", {
      userId: context.userId, keyId: null, model: modelId, cost: reserved, requestId: `web_${crypto.randomUUID()}`,
    });
    if (!spend.ok) return { ok: false as const, error: spend.error === "INSUFFICIENT" ? "Not enough tokens. Watch ads or invite a friend to earn more." : "Could not spend tokens." };
    const usageId = spend.usageId;
    const refund = async () => { if (usageId) try { await db("refund", { usageId, tokensIn: 0, tokensOut: 0, latencyMs: 0 }); } catch {} };
    const prompt = messagesToPrompt(data.messages as any);
    try {
      const { opencodeChat } = await import("./opencode.server");
      const gateway = model.provider === "opencode" ? model.gateway : ((model as any).fallback || "opencode/big-pickle");
      // Prefer Lovable if configured for hosted models
      if (model.provider === "lovable" && cfEnv().LOVABLE_API_KEY) {
        const upstream = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${cfEnv().LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: model.gateway, messages: data.messages, max_tokens: 2048 }),
        });
        if (upstream.ok) {
          const j = await upstream.json() as any;
          const text = String(j?.choices?.[0]?.message?.content ?? "");
          const usage = j?.usage || {};
          const total = Number(usage.total_tokens ?? (Number(usage.prompt_tokens ?? 0) + Number(usage.completion_tokens ?? 0)));
          const billed = total > 0 ? tokenCostForModel(modelId, total) : reserved;
          if (usageId) await db("recordUsage", { usageId, tokensIn: Number(usage.prompt_tokens ?? 0), tokensOut: Number(usage.completion_tokens ?? 0), latencyMs: 0, cost: billed }).catch(() => {});
          return { ok: true as const, text, model: modelId, costTokens: billed, remainingTokens: Math.max(0, Number(spend.remaining ?? 0) + reserved - billed) };
        }
        // fall through to opencode fallback
      }
      const r = await opencodeChat(gateway, prompt, { timeoutMs: 120_000, retry: true });
      if (!r.ok) { await refund(); return { ok: false as const, error: "Model is busy or unavailable. Try again." }; }
      const usage = r.usage || {};
      const total = Number((usage as any).total_tokens ?? (Number((usage as any).prompt_tokens ?? 0) + Number((usage as any).completion_tokens ?? 0)));
      const billed = total > 0 ? tokenCostForModel(modelId, total) : reserved;
      if (usageId) await db("recordUsage", { usageId, tokensIn: Number((usage as any).prompt_tokens ?? 0), tokensOut: Number((usage as any).completion_tokens ?? 0), latencyMs: 0, cost: billed }).catch(() => {});
      return { ok: true as const, text: r.text, model: modelId, costTokens: billed, remainingTokens: Math.max(0, Number(spend.remaining ?? 0) + reserved - billed) };
    } catch (e) {
      await refund();
      return { ok: false as const, error: "Model provider error." };
    }
  });
