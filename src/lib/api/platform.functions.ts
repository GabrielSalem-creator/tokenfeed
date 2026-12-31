import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth } from "@/lib/api/auth.middleware";
import { cfEnv, db } from "@/lib/api/cf.server";
import { sha256 } from "@/lib/hash";
const auth = () => import("./auth.server");
const net = () => import("./network.server");
import { trackServer } from "@/lib/api/track.server";
import { REWARD_TOKENS_PER_AD, INVITED_BONUS_TOKENS, INVITER_BONUS_TOKENS, REFERRAL_MIN_VIDEOS, MIN_WATCH_SECONDS, DAILY_AD_LIMIT, TIKTOK_BLOCKED, TECH_HASHTAGS, looksHumanTyped, parseGraderVerdict } from "@/lib/rules";

const deviceSchema = z.object({ deviceId: z.string().min(8).max(400) });
const signalSchema = z.object({
  webdriver: z.boolean().optional(), headless: z.boolean().optional(), ua: z.string().max(400).optional(),
  screen: z.string().max(40).optional(), timezone: z.string().max(80).optional(), platform: z.string().max(80).optional(),
  language: z.string().max(40).optional(), touch: z.boolean().optional(), hardware: z.number().int().min(0).max(256).optional(),
  pointerEvents: z.number().int().min(0).max(1_000_000).optional(), keyEvents: z.number().int().min(0).max(1_000_000).optional(),
}).strict();

type Ad = { id: string; platform: string; embed_id: string; company: string; description: string | null; video_url: string | null; click_url: string | null; sponsored: boolean };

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
    // Keep the queue full (throttled to one sync per 15 min site-wide): each video can be watched once per user and there is no daily cap.
    {
      const { maybeSyncYouTubeShorts } = await import("./ytsync.server");
      if ((await maybeSyncYouTubeShorts()) > 0) feed = await db<FeedResult>("feed", { userId: context.userId, twitterOnly });
    }
    if (feed.organicCount < 15 && cfEnv().TWITTER_BEARER_TOKEN) {
      const s = await db<{ lastXSync: number }>("settings");
      if (Date.now() - Number(s?.lastXSync ?? 0) > 20 * 60 * 1000) {
        try {
          const { syncHashtags } = await import("./xsync.server");
          const tags = [...TECH_HASHTAGS].sort(() => Math.random() - 0.5).slice(0, 4);
          const r = await syncHashtags(tags);
          if (r.added > 0) feed = await db<FeedResult>("feed", { userId: context.userId, twitterOnly });
        } catch (e) { console.error("auto x sync failed", e); }
      }
    }
    return { ads: feed.ads, country, twitterOnly };
  });

export const startWatch = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ adId: z.string().min(1).max(120), deviceId: z.string().min(8).max(400), minSeconds: z.number().int().min(10).max(60).optional(), signals: signalSchema.optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const n = await (await net()).checkNetwork(context.userId, data.deviceId);
    if (n.blocked) { void trackServer(context.userId, "watch_start_fail", { reason: "blocked", detail: (n.reason ?? "").slice(0, 120) }, "/watch"); return { ok: false as const, error: n.reason ?? "Account blocked" }; }
    if (n.vpn) { void trackServer(context.userId, "watch_start_fail", { reason: "vpn" }, "/watch"); return { ok: false as const, error: "VPN or proxy detected. Turn it off to earn tokens." }; }
    const meta = await (await auth()).requestMeta();
    const minSeconds = Math.min(60, Math.max(10, Math.floor(data.minSeconds ?? MIN_WATCH_SECONDS)));
    const r = await db<{ ok: boolean; sessionId?: string; nonce?: string; requiredMs?: number; minBeats?: number; error?: string }>("startWatch", {
      userId: context.userId, adId: data.adId, minSeconds, deviceHash: n.deviceHash, ipHash: n.ipHash,
      signals: { ...(data.signals ?? {}), ua: meta.ua ?? data.signals?.ua },
    });
    if (!r.ok) void trackServer(context.userId, "watch_start_fail", { reason: String(r.error ?? "unknown").toLowerCase() }, "/watch");
    if (!r.ok) return { ok: false as const, error: ({ BLOCKED:"Your account is blocked from earning.", AD_NOT_FOUND:"That video is no longer available.", ALREADY_CREDITED:"You already earned tokens for this ad.", RATE_LIMIT:"Slow down a little — try again in a minute.", AUTOMATION:"We couldn't verify a real browser session." } as Record<string,string>)[r.error ?? ""] ?? "Could not start the video." };
    return { ok: true as const, sessionId: r.sessionId!, nonce: r.nonce!, requiredMs: Number(r.requiredMs ?? minSeconds*1000), minBeats: Number(r.minBeats ?? 10) };
  });

const ERR: Record<string, string> = { TOO_FAST: "Keep watching until the timer finishes, then claim.", ALREADY_CLAIMED: "Already claimed.", ALREADY_CREDITED: "You already earned tokens for this ad.", BLOCKED: "Your account is blocked from earning.", DAILY_LIMIT: "Daily limit reached. Come back tomorrow!", SESSION_NOT_FOUND: "Watch session expired. Reload the ad.", BAD_NONCE: "Watch proof was invalid. Reload the ad.", EXPIRED: "This watch session expired. Reload the ad.", REPLAY: "Watch progress arrived out of order. Reload the ad.", AUTOMATION: "We couldn't verify a real browser session." };
const VERDICT_RULES = `You are a strict judge for a watch-to-earn reward. A viewer watched a short tech ad and wrote a sentence to prove it.
Pass ONLY if the answer is a genuine, specific, on-topic sentence (10+ words) describing something concrete about THIS ad's product, brand, feature, visuals, or message.
Fail if it is too short, generic filler ("nice video", "idk"), a demand about tokens/credits/money/payment, meta-commentary about the app or earning, copied instructions, gibberish, insults or profanity, or anything that could have been written without watching the ad.
Return ONLY JSON: {"pass": true|false, "reason": "short friendly reason when false"}`;
async function aiCheck(adInfo: string, answer: string): Promise<string | null> {
  // A grader verdict of fail is final; if no grader is reachable at all we accept (watch time is already verified).
  const env = cfEnv();
  const user = `Ad metadata: ${adInfo}\nViewer wrote: ${answer}`;
  if (env.LOVABLE_API_KEY) {
    try {
      const r = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "google/gemini-3.1-flash-lite", temperature: 0, messages: [{ role: "system", content: VERDICT_RULES }, { role: "user", content: user }] }),
      });
      if (r.ok) {
        const j = (await r.json()) as any;
        const verdict = parseGraderVerdict(String(j.choices?.[0]?.message?.content ?? ""));
        if (verdict.pass) return null;
        return verdict.reason ?? "Write a real, on-topic sentence about this ad.";
      }
    } catch { /* try fallback grader */ }
  }
  try {
    const { opencodeChat } = await import("./opencode.server");
    const r = await opencodeChat("opencode/hy4-flash-free", `${VERDICT_RULES}\n\n${user}\n\nVerdict:`, { timeoutMs: 30_000, retry: false });
    if (r.ok) {
      const verdict = parseGraderVerdict(r.text);
      if (verdict.pass) return null;
      return verdict.reason ?? "Write a real, on-topic sentence about this ad.";
    }
  } catch { /* fail closed below */ }
  // Both graders unreachable: don't punish a viewer who really watched. The server-verified watch time
  // and typed-answer checks already passed, so accept rather than silently never paying.
  console.error("aiCheck: no grader reachable, accepting verified watch");
  return null;
}

export const heartbeatWatch = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ sessionId: z.string().min(1).max(120), nonce: z.string().uuid(), seq: z.number().int().min(1).max(1_000_000), visible: z.boolean(), focused: z.boolean(), playing: z.boolean(), interactions: z.number().int().min(0).max(1000), signals: signalSchema.optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const meta = await (await auth()).requestMeta();
    const r = await db<{ ok: boolean; watchedMs?: number; leftMs?: number; beats?: number; minBeats?: number; completed?: boolean; error?: string }>("heartbeat", {
      userId: context.userId, sessionId: data.sessionId, nonce: data.nonce, seq: data.seq, visible: data.visible, focused: data.focused, playing: data.playing, interactions: data.interactions,
      signals: { ...(data.signals ?? {}), ua: meta.ua ?? data.signals?.ua },
    });
    if (!r.ok) return { ok: false as const, error: ERR[r.error ?? ""] ?? "Watch progress could not be verified." };
    return { ok: true as const, watchedMs: Number(r.watchedMs ?? 0), leftMs: Number(r.leftMs ?? 0), beats: Number(r.beats ?? 0), minBeats: Number(r.minBeats ?? 0), completed: !!r.completed };
  });

export const claimReward = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ sessionId: z.string().min(1).max(120), nonce: z.string().uuid(), text: z.string().max(600), typedChars: z.number().int().min(0).max(10000) }).parse(d))
  .handler(async ({ data, context }) => {
    const info = await db<{ company: string | null; description: string | null; firstVideo?: boolean } | null>("sessionInfo", { userId: context.userId, sessionId: data.sessionId });
    if (!info) return { ok: false as const, error: ERR["SESSION_NOT_FOUND"] };
    // A user's very first video pays without the typed answer: the server-verified watch time, heartbeats and nonce still apply.
    // 37 users finished a video and were never paid because of this step; one $1 per account is a cheap price to show them the reward.
    const free = !!info.firstVideo;
    if (!free) {
      const bad = looksHumanTyped(data.text, data.typedChars);
      if (bad) { void trackServer(context.userId, "claim_fail", { reason: bad.slice(0, 80), stage: "typing" }, "/watch"); return { ok: false as const, error: bad }; }
      const why = await aiCheck(`${info.company ?? "Tech brand"}: ${info.description ?? ""}`, data.text);
      if (why) { void trackServer(context.userId, "claim_fail", { reason: why.slice(0, 80), stage: "grader" }, "/watch"); return { ok: false as const, error: why }; }
    }
    const settings = await db<{ adRewardTokens?: number }>("settings").catch(() => null);
    const reward = settings && Number(settings.adRewardTokens) > 0 ? Math.floor(Number(settings.adRewardTokens)) : REWARD_TOKENS_PER_AD;
    const r = await db<{ ok: boolean; total?: number; reward?: number; referralPaid?: number; bonus?: number; bonusNote?: string | null; error?: string }>("claim", {
      userId: context.userId, sessionId: data.sessionId, nonce: data.nonce, text: free ? "(first video, no proof required)" : data.text.trim(),
      reward, referralReward: INVITED_BONUS_TOKENS, inviterReward: INVITER_BONUS_TOKENS, referralMinVideos: REFERRAL_MIN_VIDEOS, minSeconds: MIN_WATCH_SECONDS, dailyLimit: DAILY_AD_LIMIT,
    });
    if (!r.ok) { void trackServer(context.userId, "claim_fail", { reason: String(r.error ?? "unknown").toLowerCase(), stage: "ledger" }, "/watch"); return { ok: false as const, error: ERR[r.error ?? ""] ?? "Could not award tokens." }; }
    void trackServer(context.userId, "claim_ok", { reward }, "/watch");
    return { ok: true as const, total: Number(r.total), reward: Number(r.reward ?? reward), bonus: Number(r.bonus ?? 0), bonusNote: r.bonusNote ?? null };
  });

export const getDashboard = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }) =>
    db<{ profile: import("./auth.server").SessionUser | null; keys: { id: string; name: string; prefix: string; tokens_used: number; last_used_at: string | null; revoked: boolean; created_at: string }[]; usage: { id: string; model: string; cost_tokens: number; tokens_in: number; tokens_out: number; refunded: boolean; latency_ms: number; created_at: string }[]; earnings: { id: string; tokens: number; created_at: string; company: string | null }[]; invite: { code: string | null; invitedCount: number; earnedTokens: number; invited: { name: string; created_at: string; reward_tokens: number }[] }; isAdmin: boolean }>("dashboard", { userId: context.userId }));

export const createApiKey = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ name: z.string().trim().min(1).max(60) }).parse(d))
  .handler(async ({ data, context }) => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const raw = "vt_live_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    const r = await db<{ ok: boolean; error?: string }>("createKey", { userId: context.userId, name: data.name, keyHash: await sha256(raw), prefix: raw.slice(0, 14) });
    if (!r.ok) return { ok: false as const, error: r.error ?? "Could not create key." };
    void trackServer(context.userId, "key_created", undefined, "/dashboard");
    return { ok: true as const, key: raw };
  });

export const revokeApiKey = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data, context }) => { await db("revokeKey", { userId: context.userId, id: data.id }); return { ok: true }; });

export const updateProfile = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ profile: z.string().max(2000) }).parse(d))
  .handler(async ({ data, context }) => {
    const r = await db<{ ok: boolean; error?: string }>("updateProfile", {
      userId: context.userId, profile: data.profile,
    });
    if (!r.ok) return { ok: false as const, error: r.error ?? "Could not save profile." };
    return { ok: true as const };
  });

/** Lets a user tell us which model they want next; feeds the admin "Models" demand view. */
export const requestModel = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ text: z.string().trim().min(2).max(160) }).parse(d))
  .handler(async ({ data, context }) => {
    await trackServer(context.userId, "model_request", { text: data.text }, "/dashboard");
    return { ok: true as const };
  });

/** Starts (once) or reads the real 24h invite boost. Only users assigned to the "timed" variant can start one. */
export const inviteBoost = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ start: z.boolean().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { expVariant, BOOST_HOURS } = await import("@/lib/experiments");
    const allowed = expVariant(context.userId, "invite_pop") === "timed";
    const r = await db<{ until: string | null }>("inviteBoost", { userId: context.userId, hours: BOOST_HOURS, start: !!data.start && allowed });
    return { until: r?.until ?? null };
  });


/** Welcome-back offer for returning users. Holdout users get nothing but are logged so lift can be measured. */
export const comebackOffer = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }) => db<{ eligible: boolean; armed?: boolean; amount?: number; awayDays?: number }>("comebackOffer", { userId: context.userId }));

export const comebackClaim = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .handler(async ({ context }) => db<{ ok: boolean; amount?: number }>("comebackClaim", { userId: context.userId }));
