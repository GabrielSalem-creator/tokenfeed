import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth } from "@/lib/api/auth.middleware";
import type { SessionUser } from "@/lib/api/auth.server";
import { cfEnv, db } from "@/lib/api/cf.server";
import { parseAdUrl } from "@/lib/rules";

export type AdminDevice = {
  id: number;
  ip: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  isp: string | null;
  asn: number | null;
  is_vpn: boolean;
  user_agent: string | null;
  created_at: string;
  last_seen: string;
};

export type AdminUser = SessionUser & {
  devices: AdminDevice[];
  activeKeys: number;
};

export type AdminAd = {
  id: string;
  platform: string;
  embed_id: string;
  company: string;
  description: string | null;
  video_url: string | null;
  click_url: string | null;
  sponsored: boolean;
  active: boolean;
  source: string;
  impressions: number;
  max_views_per_user: number;
  created_at: string;
};

export type AdminActivity = {
  id: string;
  kind: "WATCH" | "SIGNUP" | "REFERRAL" | "BONUS" | "api" | string;
  email: string;
  detail: string;
  amount: number;
  at: string;
};

export type AdminData = {
  stats: {
    users: number;
    blocked: number;
    creditsOutstanding: number;
    adsWatched: number;
    apiCalls: number;
    ads: number;
    vpnHits: number;
    ownerLinkSignups?: number;
  };
  days: { day: string; signups: number; ownerSignups?: number; views: number }[];
  users: AdminUser[];
  activity: AdminActivity[];
  ads: AdminAd[];
  settings: { sponsorEveryN: number; lastXSync: number; adRewardTokens?: number };
  hasTwitter: boolean;
};

function assertAdmin(isAdmin: boolean | undefined) {
  if (!isAdmin) throw new Error("Forbidden");
}

export const getAdminData = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }): Promise<AdminData> => {
    assertAdmin(context.isAdmin);
    const data = await db<Omit<AdminData, "hasTwitter">>("adminData");
    return { ...data, hasTwitter: !!cfEnv().TWITTER_BEARER_TOKEN };
  });

export const setUserBlocked = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120), blocked: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminSetBlocked", { id: data.id, blocked: data.blocked });
    return { ok: true };
  });

export const setUserOwnerLink = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120), disabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminSetReferralRewardsDisabled", { id: data.id, disabled: data.disabled });
    return { ok: true };
  });

export const setUserExcluded = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120), excluded: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminSetExcluded", { id: data.id, excluded: data.excluded });
    return { ok: true };
  });

export const toggleChatUser = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120), enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminToggleChatUser", { id: data.id, enabled: data.enabled, actor: context.userId });
    return { ok: true };
  });

export type AdminChatMessage = {
  id: string;
  userId: string;
  name: string;
  email?: string | null;
  text: string;
  createdAt: string;
  isAdmin: boolean;
};

export type AdminChatRoom = {
  id: string;
  name: string;
  email: string;
  chatEnabled: boolean;
};

export type AdminChatSnapshot = {
  rooms: AdminChatRoom[];
  selectedUserId: string | null;
  messages: AdminChatMessage[];
};

export const getChatSnapshot = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ userId: z.string().min(1).max(120).optional() }).parse(d))
  .handler(async ({ data, context }): Promise<AdminChatSnapshot> => {
    assertAdmin(context.isAdmin);
    return await db<AdminChatSnapshot>("adminChatSnapshot", { userId: data.userId });
  });

export const adjustCredits = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120), delta: z.number().int().min(-10_000_000).max(10_000_000) }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminAdjustCredits", { id: data.id, delta: data.delta });
    return { ok: true };
  });

export const addAd = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) =>
    z
      .object({
        url: z.string().trim().url().max(1000),
        company: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).optional(),
        sponsored: z.boolean().default(false),
        clickUrl: z.string().trim().url().max(1000).optional().or(z.literal("")),
        maxViews: z.number().int().min(1).max(100).default(1),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    const parsed = parseAdUrl(data.url);
    const isVideoFile = /\.(mp4|webm|mov|m4v|ogg)(\?|#|$)/i.test(data.url);
    if (!parsed && !isVideoFile) return { ok: false as const, error: "Use a TikTok, X, YouTube or direct .mp4 link." };
    if (!/^https:\/\//i.test(data.url)) return { ok: false as const, error: "Use an https:// link." };
    const row = parsed && !isVideoFile
      ? { platform: parsed.platform, embed_id: parsed.id, video_url: null }
      : { platform: "video", embed_id: crypto.randomUUID(), video_url: data.url };
    const r = await db<{ ok: boolean; error?: string }>("adminAddAd", {
      ...row,
      company: data.company,
      description: data.description || null,
      sponsored: data.sponsored,
      click_url: data.clickUrl || null,
      max_views: data.sponsored ? data.maxViews : 1,
      source: "admin",
    });
    return r.ok ? ({ ok: true as const }) : ({ ok: false as const, error: r.error ?? "Could not add video" });
  });

export const updateAd = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) =>
    z.object({ id: z.string().min(1).max(120), active: z.boolean().optional(), maxViews: z.number().int().min(1).max(100).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminUpdateAd", { id: data.id, active: data.active, maxViews: data.maxViews });
    return { ok: true };
  });

export const saveSettings = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ sponsorEveryN: z.number().int().min(1).max(50), adRewardTokens: z.number().int().min(0).max(1_000_000).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("adminSaveSettings", { sponsorEveryN: data.sponsorEveryN, adRewardTokens: data.adRewardTokens });
    return { ok: true };
  });

export const syncFromX = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ hashtags: z.array(z.string().regex(/^[A-Za-z0-9_]{2,40}$/)).min(1).max(30) }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    const { syncHashtags } = await import("./xsync.server");
    const r = await syncHashtags(data.hashtags);
    return { ok: r.errors.length === 0, error: r.errors.join("\n") || undefined, added: r.added };
  });

export const adjustTokens = adjustCredits;

export type AdminAnalytics = {
  windowDays: number;
  generatedAt: string;
  overview: any; series: any; funnels: any; cohorts: any; avgRet: any; segments: any; watch: any; api: any; audience: any; traffic: any;
  insights: { severity: "high" | "medium" | "info"; area: string; title: string; evidence: string; fix: string }[];
  users: { id: string; segment: string; inactiveDays: number; starts: number; completes: number; claims: number; apiCalls: number; daysActive: number; device: string; source: string }[];
};

export const getAnalytics = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ days: z.number().int().min(7).max(90).default(30) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<AdminAnalytics> => {
    assertAdmin(context.isAdmin);
    return await db<AdminAnalytics>("adminAnalytics", { days: data.days });
  });

export const exportData = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ kind: z.enum(["users", "events", "sessions", "api"]) }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    return await db<{ filename: string; csv: string }>("adminExport", { kind: data.kind });
  });

export const getUserJourney = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ userId: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    return await db<{ row: Record<string, any> | null; events: { created_at: string; kind: string; path: string | null; props: string | null }[]; sessions: { started_at: string; watched_ms: number; required_ms: number; beats: number; completed: number; claimed: number; company: string | null; platform: string | null }[]; usage: { created_at: string; model: string; cost: number; refunded: number }[] }>("adminUserJourney", { userId: data.userId });
  });
