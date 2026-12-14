import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth } from "@/lib/api/auth.server";
import { cfEnv, db } from "@/lib/api/cf.server";
import { sha256 } from "@/lib/hash";
const net = () => import("./network.server");
import { REWARD_PER_AD, MIN_WATCH_SECONDS, TIKTOK_BLOCKED, TECH_HASHTAGS, looksHumanTyped } from "@/lib/rules";

const deviceSchema = z.object({ deviceId: z.string().min(8).max(400) });

type Ad = {
  id: string;
  platform: string;
  embed_id: string;
  company: string;
  description: string | null;
  video_url: string | null;
  click_url: string | null;
  sponsored: boolean;
};

export const registerDevice = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => deviceSchema.parse(d))
  .handler(async ({ data, context }) => (await net()).checkNetwork(context.userId, data.deviceId));

type FeedResult = { ads: Ad[]; organicCount: number; twitterOnly: boolean; sponsorEveryN: number };

export const getFeed = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }) => {
    const n = await net();
    const country = await n.clientCountry();
    const twitterOnly = !!country && TIKTOK_BLOCKED.includes(country);
    let feed = await db<FeedResult>("feed", { userId: context.userId, twitterOnly });
    let refreshed = false;

    // Auto-collect fresh X posts when the unseen pool runs low (at most every 20 min).
    const env = cfEnv();
    if (feed.organicCount < 15 && env.TWITTER_BEARER_TOKEN) {
      const s = await db<{ lastXSync: number }>("settings");
      if (Date.now() - Number(s?.lastXSync ?? 0) > 20 * 60 * 1000) {
        try {
          const { syncHashtags } = await import("./xsync.server");
          const tags = [...TECH_HASHTAGS].sort(() => Math.random() - 0.5).slice(0, 4);
          const r = await syncHashtags(tags);
          if (r.added > 0) {
            feed = await db<FeedResult>("feed", { userId: context.userId, twitterOnly });
            refreshed = true;
          }
        } catch (e) {
          console.error("auto x sync failed", e);
        }
      }
    }

    return { ads: feed.ads, country, twitterOnly, refreshed };
  });

export const startWatch = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ adId: z.string().min(1).max(120), deviceId: z.string().min(8).max(400) }).parse(d))
  .handler(async ({ data, context }) => {
    const n = await (await net()).checkNetwork(context.userId, data.deviceId);
    if (n.blocked) return { ok: false as const, error: n.reason ?? "Account blocked" };
    if (n.vpn) return { ok: false as const, error: "VPN or proxy detected. Turn it off to earn tokens." };
    const r = await db<{ ok: boolean; sessionId?: string; error?: string }>("startWatch", {
      userId: context.userId,
      adId: data.adId,
    });
    if (!r.ok) {
      const map: Record<string, string> = {
        BLOCKED: "Your account is blocked from earning.",
        AD_NOT_FOUND: "That video is no longer available.",
        RATE_LIMIT: "Slow down a little — try again in a minute.",
        SESSION_NOT_FOUND: "Please sign in again.",
      };
      return { ok: false as const, error: map[r.error ?? ""] ?? "Could not start the video." };
    }
    return { ok: true as const, sessionId: r.sessionId! };
  });

const ERR: Record<string, string> = {
  TOO_FAST: `You need to watch for at least ${MIN_WATCH_SECONDS} seconds.`,
  ALREADY_CLAIMED: "Already claimed.",
  ALREADY_CREDITED: "You already earned tokens for this ad.",
  BLOCKED: "Your account is blocked from earning.",
  DAILY_LIMIT: "Daily limit reached (50 ads). Come back tomorrow!",
  SESSION_NOT_FOUND: "Watch session expired. Reload the ad.",
};

async function aiCheck(adInfo: string, answer: string): Promise<string | null> {
  const key = cfEnv().LOVABLE_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-3.1-flash-lite",
        messages: [
          {
            role: "system",
            content:
              "You judge whether a viewer genuinely watched a short tech product ad and wrote a real sentence about it. Reply with exactly one line: PASS, or FAIL: <short friendly reason for the viewer>. FAIL when: gibberish, keyboard mashing, random words, lorem ipsum, copied instructions, filler with no content (e.g. 'nice video good product i like it very much'), or clearly unrelated to the ad. PASS when it mentions anything plausible about the product, brand, feature, visuals or message, even with typos or another language.",
          },
          { role: "user", content: `Ad: ${adInfo}\nViewer wrote: ${answer}` },
        ],
      }),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    const out = String(j.choices?.[0]?.message?.content ?? "PASS").trim();
    if (out.toUpperCase().startsWith("FAIL")) return out.replace(/^FAIL:?\s*/i, "") || "Your answer doesn't seem to be about this ad.";
    return null;
  } catch {
    return null;
  }
}

export const claimReward = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) =>
    z
      .object({
        sessionId: z.string().min(1).max(120),
        text: z.string().min(1).max(600),
        typedChars: z.number().int().min(0).max(10000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const bad = looksHumanTyped(data.text, data.typedChars);
    if (bad) return { ok: false as const, error: bad };
    const info = await db<{ company: string | null; description: string | null } | null>("sessionInfo", {
      userId: context.userId,
      sessionId: data.sessionId,
    });
    if (!info) return { ok: false as const, error: ERR["SESSION_NOT_FOUND"] };
    const why = await aiCheck(`${info.company ?? "Tech brand"}: ${info.description ?? ""}`, data.text);
    if (why) return { ok: false as const, error: why };
    const r = await db<{ ok: boolean; total?: number; reward?: number; error?: string }>("claim", {
      userId: context.userId,
      sessionId: data.sessionId,
      text: data.text.trim(),
      reward: REWARD_PER_AD,
      minSeconds: MIN_WATCH_SECONDS,
      dailyLimit: 50,
    });
    if (!r.ok) return { ok: false as const, error: ERR[r.error ?? ""] ?? "Could not award tokens." };
    return { ok: true as const, total: Number(r.total), reward: Number(r.reward ?? REWARD_PER_AD) };
  });

export const getDashboard = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }) =>
    db<{
      profile: import("./auth.server").SessionUser | null;
      keys: { id: string; name: string; prefix: string; credits_used: number; last_used_at: string | null; revoked: boolean; created_at: string }[];
      usage: { id: string; model: string; cost: number; created_at: string }[];
      earnings: { id: string; credits: number; created_at: string; company: string | null }[];
      isAdmin: boolean;
    }>("dashboard", { userId: context.userId }),
  );

export const createApiKey = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ name: z.string().trim().min(1).max(60) }).parse(d))
  .handler(async ({ data, context }) => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const raw = "tf_live_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    const r = await db<{ ok: boolean; error?: string }>("createKey", {
      userId: context.userId,
      name: data.name,
      keyHash: await sha256(raw),
      prefix: raw.slice(0, 14),
    });
    if (!r.ok) return { ok: false as const, error: r.error ?? "Could not create key." };
    return { ok: true as const, key: raw };
  });

export const revokeApiKey = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    await db("revokeKey", { userId: context.userId, id: data.id });
    return { ok: true };
  });
