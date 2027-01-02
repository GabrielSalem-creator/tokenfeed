import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth } from "@/lib/api/auth.middleware";
import { trackServer } from "@/lib/api/track.server";
import { cfEnv, db } from "@/lib/api/cf.server";
import { billableTokens, capHiddenPrompt, estimateTokens, MODELS, messagesToPrompt, reserveTokensForModel, resolveModelId, tokenCostForModel, modelUnlockProgress, PREMIUM_UNLOCK_INVITES, PREMIUM_UNLOCK_ADS } from "@/lib/rules";

const Msg = z.object({ role: z.enum(["system", "user", "assistant"]), content: z.string().min(1).max(12000) });

export type ChatMessageRow = {
  id: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
  isAdmin: boolean;
};

export type ChatMessagesResult = {
  messages: ChatMessageRow[];
};

export const chatCompletion = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ model: z.string().default("big-pickle"), messages: z.array(Msg).min(1).max(40) }).parse(d))
  .handler(async ({ data, context }) => {
    const modelId = resolveModelId(data.model) ?? "big-pickle";
    const model = MODELS[modelId];
    if ("locked" in model && model.locked) {
      const progress = await db<{ invitedCount: number; adsWatched: number }>("modelUnlock", { userId: context.userId });
      const gate = modelUnlockProgress(progress?.invitedCount, progress?.adsWatched);
      if (!gate.unlocked) {
        void trackServer(context.userId, "model_locked", { model: modelId, via: "chat", invites: gate.invites, ads: gate.ads }, "/chat");
        return {
          ok: false as const,
          error: `Unlock ${model.label} after ${PREMIUM_UNLOCK_INVITES} invites and ${PREMIUM_UNLOCK_ADS} watched ads (${gate.invites}/${PREMIUM_UNLOCK_INVITES} invites, ${gate.ads}/${PREMIUM_UNLOCK_ADS} ads).`,
          locked: true,
          ...gate,
        };
      }
    }
    const freshCredits = async (): Promise<number> => {
      const me = await db<{ user?: { credits: number } } | null>("me", { userId: context.userId }).catch(() => null);
      return Number(me?.user?.credits ?? context.user?.credits ?? 0);
    };
    const balance = Math.max(0, await freshCredits());
    const estimate = reserveTokensForModel(modelId, data.messages as any, 2048, model.provider);
    const reserved = Math.min(estimate, balance);
    const promptEstimate = Math.max(1, tokenCostForModel(modelId, Math.max(0, Math.ceil(messagesToPrompt(data.messages as any).length / 4))));

    if (reserved < 1) {
      void trackServer(context.userId, "insufficient_balance", { via: "chat", model: modelId }, "/chat");
      return {
        ok: false as const,
        error: `No tokens available for this call. You have ${balance.toLocaleString("en-US")}. A typical call uses about ${estimate.toLocaleString("en-US")}. Watch an ad or invite a friend to top up.`,
        requiredTokens: estimate,
        balanceTokens: balance,
      };
    }

    const spend = await db<{ ok: boolean; remaining?: number; usageId?: string; error?: string }>("spend", {
      userId: context.userId,
      keyId: null,
      model: modelId,
      cost: reserved,
      requestId: `web_${crypto.randomUUID()}`,
    });
    if (!spend.ok) {
      const live = Math.max(0, await freshCredits());
      const reason = spend.error === "INSUFFICIENT"
        ? `No tokens available for this call. You have ${live.toLocaleString("en-US")}. A typical call uses about ${estimate.toLocaleString("en-US")}. Watch an ad or invite a friend to top up.`
        : "Could not reserve tokens. Try again.";
      return { ok: false as const, error: reason, requiredTokens: estimate, balanceTokens: live };
    }

    const usageId = spend.usageId as string | undefined;
    const refund = async () => {
      if (!usageId) return;
      try { await db("refund", { usageId, tokensIn: 0, tokensOut: 0, latencyMs: 0 }); } catch { /* best effort */ }
    };
    let viaOpenCode = model.provider === "opencode";
    const settle = async (rawUsage: Record<string, unknown>): Promise<number> => {
      const usage = viaOpenCode ? (capHiddenPrompt(rawUsage as any, data.messages as any) as Record<string, unknown>) : rawUsage;
      const tokensIn = Math.max(0, Number(usage["prompt_tokens"] ?? 0));
      const reasoning = Math.max(0, Number(usage["reasoning_tokens"] ?? 0));
      const tokensOut = Math.max(0, Number(usage["completion_tokens"] ?? 0)) + reasoning;
      const measured = billableTokens(usage as any);
      // Never keep the full reservation when the provider reports no usage:
      // bill only the prompt-estimate floor so a short reply can't erase a
      // whole balance. When the provider reports usage, reconcile to exactly
      // what was measured (refunds the unused reservation).
      const billed = measured > 0 ? tokenCostForModel(modelId, measured) : Math.min(reserved, promptEstimate);
      if (usageId) {
        // Never swallow reconciliation: if it fails the whole call is rolled
        // back so tokens can't silently disappear.
        await db("recordUsage", { usageId, tokensIn, tokensOut, latencyMs: 0, cost: billed });
      }
      return billed;
    };

    const prompt = messagesToPrompt(data.messages as any);
    try {
      const { opencodeChat } = await import("./opencode.server");

      // Hosted gateway first when configured for hosted models.
      if (model.provider === "lovable" && cfEnv().LOVABLE_API_KEY) {
        const upstream = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${cfEnv().LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model: model.gateway, messages: data.messages, max_tokens: 2048 }),
        });
        if (upstream.ok) {
          const j = (await upstream.json()) as any;
          const usage = (j?.usage ?? {}) as Record<string, unknown>;
          const billed = await settle(usage);
          return { ok: true as const, text: String(j?.choices?.[0]?.message?.content ?? ""), model: modelId, costTokens: billed, remainingTokens: await freshCredits() };
        }
        // fall through to the OpenCode fallback
      }

      if (model.provider === "raycode" || model.provider === "kimi") {
        const up = model.provider;
        const { raycodeFetch, raycodeConfigured } = await import("./raycode.server");
        if (!raycodeConfigured(up)) {
          await refund();
          return { ok: false as const, error: "This model is not available right now. Try another one.", remainingTokens: await freshCredits() };
        }
        let j: any = null;
        try {
          const upstream = await raycodeFetch(model.gateway, data.messages as any, { maxTokens: 2048 }, up);
          if (upstream.ok) j = await upstream.json().catch(() => null);
        } catch { /* handled below */ }
        const text = String(j?.choices?.[0]?.message?.content ?? "");
        if (!text) {
          await refund();
          return { ok: false as const, error: "Model is busy or unavailable. Try again.", remainingTokens: await freshCredits() };
        }
        const billed = await settle((j?.usage ?? {}) as Record<string, unknown>);
        return { ok: true as const, text, model: modelId, costTokens: billed, remainingTokens: await freshCredits() };
      }

      if (model.provider === "alwaysllm") {
        const { alwaysllmAsk } = await import("./alwaysllm.server");
        let answer: string;
        try {
          answer = (await alwaysllmAsk({ prompt, model: model.gateway, mode: "best" })).answer;
        } catch {
          await refund();
          return { ok: false as const, error: "Model is busy or unavailable. Try again.", remainingTokens: await freshCredits() };
        }
        const billed = await settle({
          prompt_tokens: Math.max(1, Math.ceil(prompt.length / 4)),
          completion_tokens: Math.max(1, estimateTokens(answer)),
        });
        return { ok: true as const, text: answer, model: modelId, costTokens: billed, remainingTokens: await freshCredits() };
      }

      viaOpenCode = true;
      const gateway = model.provider === "opencode" ? model.gateway : ((model as any).fallback || "opencode/big-pickle");
      const r = await opencodeChat(gateway, prompt, { timeoutMs: 120_000, retry: true });
      if (!r.ok) {
        await refund();
        return { ok: false as const, error: "Model is busy or unavailable. Try again.", remainingTokens: await freshCredits() };
      }
      const billed = await settle(r.usage as unknown as Record<string, unknown>);
      return { ok: true as const, text: r.text, model: modelId, costTokens: billed, remainingTokens: await freshCredits() };
    } catch (e) {
      await refund();
      return { ok: false as const, error: "Model provider error.", remainingTokens: await freshCredits() };
    }
  });

/** Loads the signed-in user's own private chat room. */
export const getChatMessages = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }) => {
    return await db<ChatMessagesResult>("chatMessages", { userId: context.userId });
  });

/** Loads a specific user's private room (admin only). */
export const getAdminChatRoom = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ userId: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    if (!context.isAdmin) throw new Error("Forbidden");
    return await db<ChatMessagesResult>("adminChatMessages", { userId: data.userId });
  });

/**
 * Users post to their own room. Admins pass `userId` to reply inside that
 * user's private room.
 */
export const postChatMessage = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ text: z.string().min(1).max(600), userId: z.string().min(1).max(120).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const text = String(data.text ?? "").trim();
    if (!text) return { ok: false as const, error: "EMPTY_MESSAGE" };
    const targetUserId = context.isAdmin && data.userId ? data.userId : context.userId;
    const isAdminToUser = targetUserId !== context.userId;
    const r = await db<{ ok: boolean; error?: string; id?: string; createdAt?: string }>(
      isAdminToUser ? "adminSendChatMessage" : "sendChatMessage",
      { userId: targetUserId, text, actor: context.userId },
    );
    if (!r.ok) return { ok: false as const, error: r.error ?? "Could not send message." };
    return { ok: true as const, id: r.id, createdAt: r.createdAt };
  });
