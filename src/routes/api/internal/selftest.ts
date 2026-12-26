import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/lib/api/cf.server";
import { sha256 } from "@/lib/hash";
import { internalJson, isInternalRequest } from "@/lib/api/internal.server";
import { REWARD_TOKENS_PER_AD, billableTokens, reserveTokensForModel } from "@/lib/rules";

type Step = { name: string; ok: boolean; ms: number; detail?: string | undefined };

/**
 * End-to-end self test against the live database worker. It runs on a
 * throwaway `selftest@tokenfeed.local` account and removes every row it
 * creates. Guarded by INTERNAL_KEY so it can never be triggered by a browser.
 *
 * GET  /api/internal/selftest          -> ledger + watch-proof checks
 * GET  /api/internal/selftest?models=1 -> additionally asks one OpenCode model
 */
export const Route = createFileRoute("/api/internal/selftest")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isInternalRequest(request)) return internalJson({ ok: false, error: "forbidden" }, 403);
        const url = new URL(request.url);
        const testModels = url.searchParams.get("models") === "1";
        const steps: Step[] = [];
        const run = async (name: string, fn: () => Promise<string | void>) => {
          const t0 = Date.now();
          try {
            const detail = await fn();
            steps.push({ name, ok: true, ms: Date.now() - t0, detail: detail || undefined });
            return true;
          } catch (e) {
            steps.push({ name, ok: false, ms: Date.now() - t0, detail: e instanceof Error ? e.message : String(e) });
            return false;
          }
        };
        const assert = (cond: unknown, message: string) => {
          if (!cond) throw new Error(message);
        };

        let userId = "";
        try {
          const created = await db<{ userId: string }>("selftestUser");
          userId = created.userId;
          steps.push({ name: "create test account", ok: true, ms: 0 });

          let adId = "";
          await run("feed returns ads", async () => {
            const feed = await db<{ ads: { id: string }[] }>("feed", { userId, twitterOnly: false });
            assert(feed.ads.length > 0, "no ads in feed");
            adId = feed.ads[0]!.id;
            return `${feed.ads.length} ads`;
          });

          await run("blocked watch before proof", async () => {
            const s = await db<{ ok: boolean; sessionId: string; nonce: string; requiredMs: number }>("startWatch", {
              userId,
              adId,
              minSeconds: 10,
              signals: { ua: "selftest" },
            });
            assert(s.ok, "startWatch failed");
            const beat = await db<{ ok: boolean }>("heartbeat", {
              userId,
              sessionId: s.sessionId,
              nonce: s.nonce,
              seq: 1,
              visible: true,
              focused: true,
              playing: true,
              interactions: 1,
              signals: { ua: "selftest" },
            });
            assert(beat.ok, "heartbeat failed");
            const claim = await db<{ ok: boolean; error?: string }>("claim", {
              userId,
              sessionId: s.sessionId,
              nonce: s.nonce,
              text: "selftest should never be credited before enough server time",
              reward: 1000,
              dailyLimit: 50,
            });
            assert(!claim.ok && claim.error === "TOO_FAST", `claim should be TOO_FAST, got ${claim.error ?? "ok"}`);
            return "claim rejected as TOO_FAST";
          });

          await run("replay + bad nonce rejected", async () => {
            const s = await db<{ sessionId: string; nonce: string }>("startWatch", {
              userId,
              adId,
              minSeconds: 10,
              signals: { ua: "selftest" },
            });
            const good = await db<{ ok: boolean }>("heartbeat", {
              userId,
              sessionId: s.sessionId,
              nonce: s.nonce,
              seq: 5,
              visible: true,
              focused: true,
              playing: true,
              interactions: 0,
              signals: { ua: "selftest" },
            });
            assert(good.ok, "first beat failed");
            const replay = await db<{ ok: boolean; error?: string }>("heartbeat", {
              userId,
              sessionId: s.sessionId,
              nonce: s.nonce,
              seq: 5,
              visible: true,
              focused: true,
              playing: true,
              interactions: 0,
              signals: { ua: "selftest" },
            });
            assert(!replay.ok && replay.error === "REPLAY", "replayed seq was accepted");
            const badNonce = await db<{ ok: boolean; error?: string }>("heartbeat", {
              userId,
              sessionId: s.sessionId,
              nonce: crypto.randomUUID(),
              seq: 6,
              visible: true,
              focused: true,
              playing: true,
              interactions: 0,
              signals: { ua: "selftest" },
            });
            assert(!badNonce.ok && badNonce.error === "BAD_NONCE", "bad nonce was accepted");
            return "replay and forged nonce blocked";
          });

          await run("automation signals rejected", async () => {
            const s = await db<{ ok: boolean; error?: string }>("startWatch", {
              userId,
              adId,
              minSeconds: 10,
              signals: { webdriver: true, ua: "selftest" },
            });
            assert(!s.ok && s.error === "AUTOMATION", "headless start was accepted");
            return "webdriver blocked";
          });

          await run("watch claim pays configured tokens", async () => {
            const r = await db<{ ok: boolean; reward: number; paid: number; claim?: { error?: string } }>("selftestClaimReward", {
              userId,
              adId,
              reward: REWARD_TOKENS_PER_AD,
            });
            assert(
              r.ok && r.reward === REWARD_TOKENS_PER_AD && r.paid === REWARD_TOKENS_PER_AD,
              `expected ${REWARD_TOKENS_PER_AD} tokens, got ${r.paid} (${r.claim?.error ?? "ok"})`,
            );
            return `${r.paid} tokens paid`;
          });

          let keyId = "";
          const keyHash = await sha256(`tf_live_selftest_${crypto.randomUUID()}`);
          await run("create + find API key", async () => {
            const k = await db<{ ok: boolean; id: string }>("createKey", {
              userId,
              name: "selftest",
              keyHash,
              prefix: "selftest",
            });
            assert(k.ok, "createKey failed");
            keyId = k.id;
            const found = await db<{ id: string; userId: string; revoked: boolean } | null>("findKey", { keyHash });
            assert(found?.id === keyId, "findKey did not return the key");
            assert(!found?.revoked, "new key marked revoked");
            return "key created and resolved";
          });

          let usageId = "";
          await run("spend is atomic and idempotent", async () => {
            const requestId = `selftest-${crypto.randomUUID()}`;
            const first = await db<{ ok: boolean; usageId: string; remaining: number }>("spend", {
              userId,
              keyId,
              model: "selftest",
              cost: 7,
              requestId,
            });
            assert(first.ok, "spend failed");
            usageId = first.usageId;
            const again = await db<{ ok: boolean; duplicate?: boolean; usageId: string }>("spend", {
              userId,
              keyId,
              model: "selftest",
              cost: 7,
              requestId,
            });
            assert(again.duplicate && again.usageId === usageId, "duplicate request charged twice");
            return "charged once for a repeated request id";
          });

          await run("refund is idempotent", async () => {
            const a = await db<{ ok: boolean }>("refund", { usageId });
            assert(a.ok, "refund failed");
            const b = await db<{ ok: boolean; already?: boolean }>("refund", { usageId });
            assert(b.ok && b.already, "second refund was not a no-op");
            return "refunded once";
          });

          await run("rate limiter counts and blocks", async () => {
            const bucket = `selftest:${crypto.randomUUID()}`;
            const one = await db<{ ok: boolean; remaining: number }>("rate", { bucket, limit: 2, windowMs: 60_000 });
            const two = await db<{ ok: boolean }>("rate", { bucket, limit: 2, windowMs: 60_000 });
            const three = await db<{ ok: boolean; retryAfter: number }>("rate", { bucket, limit: 2, windowMs: 60_000 });
            assert(one.ok && two.ok, "first two hits should pass");
            assert(!three.ok && three.retryAfter > 0, "third hit should be blocked");
            return "blocked after limit";
          });

          await run("dashboard loads", async () => {
            const d = await db<{ profile: { credits: number }; keys: unknown[] }>("dashboard", { userId });
            assert(d?.profile, "no profile");
            return `${d.keys.length} keys`;
          });

          await run("referral pays both accounts only after first real ad", async () => {
            const r = await db<{ ok: boolean; reward: number; claim?: { ok?: boolean; error?: string } }>("selftestInvite");
            assert(r.ok, `invite claim failed: ${r.claim?.error ?? "not qualified"}`);
            return `${r.reward} tokens each`;
          });

          await run("private live chat is admin-gated per user", async () => {
            const before = await db<{ messages: unknown[] }>("chatMessages", { userId });
            assert(before.messages.length === 0, "chat readable before admin enabled it");
            const blocked = await db<{ ok: boolean; error?: string }>("sendChatMessage", { userId, text: "should be rejected" });
            assert(!blocked.ok && blocked.error === "CHAT_DISABLED", "user posted while chat was disabled");
            await db("adminToggleChatUser", { id: userId, enabled: true, actor: "selftest" });
            const fromAdmin = await db<{ ok: boolean }>("adminSendChatMessage", { userId, text: "admin hello", actor: "selftest" });
            const fromUser = await db<{ ok: boolean }>("sendChatMessage", { userId, text: "user hello" });
            assert(fromAdmin.ok && fromUser.ok, "chat message send failed");
            const room = await db<{ messages: { text: string; isAdmin: boolean }[] }>("chatMessages", { userId });
            assert(room.messages.length === 2 && room.messages[0]?.isAdmin === true && room.messages[1]?.isAdmin === false, "room did not contain both messages in order");
            const snapshot = await db<{ selectedUserId: string | null; messages: unknown[] }>("adminChatSnapshot", { userId });
            assert(snapshot.selectedUserId === userId && snapshot.messages.length === 2, "admin snapshot did not select the user's room");
            return "private room, admin-only open/close";
          });

          await run("agent snapshot computes", async () => {
            const s = await db<Record<string, unknown>>("agentSnapshot");
            assert(s && typeof s === "object" && "totals" in s && "integrity" in s, "snapshot shape is wrong");
            return "snapshot ok";
          });

          if (testModels) {
            await run("OpenCode model responds", async () => {
              const { opencodeChat } = await import("@/lib/api/opencode.server");
              const r = await opencodeChat("opencode/flint-v1.1-free", "Reply with the single word: pong", {
                timeoutMs: 45_000,
                retry: false,
              });
              assert(r.ok, r.ok ? "" : `${r.status}: ${r.error}`);
              return r.ok ? `reply ${JSON.stringify(r.text.slice(0, 40))}` : "";
            });

            await run("chat billing reconciles actual usage", async () => {
              const { opencodeChat } = await import("@/lib/api/opencode.server");
              const prompt = "Reply with the single word: pong";
              const r = await opencodeChat("opencode/big-pickle", prompt, { timeoutMs: 45_000, retry: false });
              if (!r.ok) throw new Error(`${r.status}: ${r.error}`);
              const estimate = reserveTokensForModel("big-pickle", [{ role: "user", content: prompt }], 2048, "opencode");
              const usage = r.usage;
              const billed = billableTokens(usage);
              assert(billed > 0, "provider returned no billable usage");
              const before = await db<{ user: { credits: number } }>("me", { userId });
              const start = Number(before.user.credits);
              const spend = await db<{ ok: boolean; usageId?: string }>("spend", {
                userId,
                keyId: null,
                model: "big-pickle",
                cost: Math.min(estimate, start),
                requestId: `selftest-chat-${crypto.randomUUID()}`,
              });
              assert(spend.ok && spend.usageId, "reserve spend failed");
              await db("recordUsage", {
                usageId: spend.usageId,
                tokensIn: usage.prompt_tokens,
                tokensOut: Number(usage.completion_tokens ?? 0) + Number(usage.reasoning_tokens ?? 0),
                latencyMs: 0,
                cost: billed,
              });
              const after = await db<{ user: { credits: number } }>("me", { userId });
              const paid = start - Number(after.user.credits);
              assert(paid === billed, `expected ${billed} charged, got ${paid}`);
              return `${billed} TK billed, ${estimate} TK reserved`;
            });

            await run("public API key chat works", async () => {
              const apiKey = `vt_live_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`.slice(0, 56);
              const keyHash = await sha256(apiKey);
              await db("createKey", {
                userId,
                name: "selftest-public",
                keyHash,
                prefix: apiKey.slice(0, 18),
              });
              // Invoke the real route handler in-process. A self-fetch to the
              // custom domain loops through Cloudflare and can time out (522).
              const { Route: PublicChatRoute } = await import("@/routes/api/public/v1/chat/completions");
              const request = new Request(`${url.origin}/api/public/v1/chat/completions`, {
                method: "POST",
                headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                  model: "big-pickle",
                  messages: [{ role: "user", content: "Reply with the single word: pong" }],
                  max_tokens: 128,
                }),
              });
              const post = (PublicChatRoute.options.server as any)?.handlers?.POST;
              assert(typeof post === "function", "public chat handler missing");
              const res = await post({ request });
              const raw = await res.text();
              let body: any = null;
              try { body = JSON.parse(raw); } catch { /* report raw below */ }
              assert(res.status === 200, `${res.status}: ${raw.slice(0, 200)}`);
              assert(body?.choices?.[0]?.message?.content, "public API returned no completion");
              return `${body?.videotron?.cost_tokens ?? "?"} TK via Bearer key`;
            });

            await run("alwaysllm API answers from keyless provider mesh", async () => {
              const alwaysKey = `vt_live_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`.slice(0, 56);
              await db("createKey", {
                userId, name: "selftest-alwaysllm", keyHash: await sha256(alwaysKey), prefix: alwaysKey.slice(0, 18),
              });
              const { Route: AlwaysRoute } = await import("@/routes/api/public/v1/alwaysllm");
              const request = new Request(`${url.origin}/api/public/v1/alwaysllm`, {
                method: "POST",
                headers: { Authorization: `Bearer ${alwaysKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({ prompt: "Say exactly ALWAYSLLM_OK", mode: "fast", model: "claude-opus-5-5" }),
              });
              const post = (AlwaysRoute.options.server as any)?.handlers?.POST;
              assert(typeof post === "function", "alwaysllm handler missing");
              const res = await post({ request });
              const raw = await res.text();
              let body: any = null;
              try { body = JSON.parse(raw); } catch { /* report raw below */ }
              assert(res.status === 200, `${res.status}: ${raw.slice(0, 200)}`);
              assert(body?.answer && body?.provider, "alwaysllm returned no answer");
              return `${body.provider} answered`;
            });

            await run("alwaysllm quality lane verifies identity and answers", async () => {
              const { alwaysllmAsk } = await import("@/lib/api/alwaysllm.server");
              const r = await alwaysllmAsk({ prompt: "Say exactly ALWAYSLLM_BEST_OK", mode: "best", model: "claude-opus-5-5" });
              assert(r.answer && r.provider, "quality lane returned no answer");
              return `${r.provider} answered`;
            });
          }
        } catch (e) {
          steps.push({ name: "setup", ok: false, ms: 0, detail: e instanceof Error ? e.message : String(e) });
        } finally {
          if (userId) {
            try {
              await db("selftestFinish", { userId });
            } catch (e) {
              steps.push({ name: "cleanup", ok: false, ms: 0, detail: e instanceof Error ? e.message : String(e) });
            }
          }
        }

        const ok = steps.every((s) => s.ok);
        return internalJson(
          {
            ok,
            checked_at: new Date().toISOString(),
            passed: steps.filter((s) => s.ok).length,
            failed: steps.filter((s) => !s.ok).length,
            steps,
          },
          ok ? 200 : 500,
        );
      },
    },
  },
});
