import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAuth } from "@/lib/api/auth.middleware";
import { db } from "@/lib/api/cf.server";
import { MODELS } from "@/lib/rules";

export type AgentConfigView = {
  enabled: boolean;
  cadenceMinutes: number;
  model: string;
  lastRunAt: number;
  nextRunAt: number;
  lastError: string;
  ticks: number;
};

export type AgentRunView = {
  id: string;
  kind: string;
  status: string;
  model: string;
  source: string;
  output: string | null;
  error: string | null;
  insights: number;
  tokens: number;
  duration_ms: number;
  created_at: string;
  finished_at: string | null;
};

export type AgentInsightView = {
  id: string;
  run_id: string;
  severity: "info" | "watch" | "critical";
  category: string;
  title: string;
  detail: string;
  recommendation: string;
  action: { type: string; value?: number; adId?: string } | null;
  status: string;
  created_at: string;
  applied_at: string | null;
};

export type AgentDashboard = {
  config: AgentConfigView;
  runs: AgentRunView[];
  insights: AgentInsightView[];
  snapshot: {
    capturedAt: string;
    totals: {
      users: number;
      blocked: number;
      activeUsers24h: number;
      vpnUsers: number;
      activeKeys: number;
      activeAds: number;
      creditsOutstanding: number;
      adsWatched: number;
      apiCalls7d: number;
    };
    last24h: {
      signups: number;
      watchSessions: number;
      claims: number;
      completionRate: number;
      creditsEarned: number;
      apiCalls: number;
      creditsSpent: number;
      errors: number;
      automationSignals: number;
    };
    integrity: { weakClaims: number; fastClaims: number; duplicateDevices: number; duplicateIps: number };
    topModels: { model: string; calls: number; cost: number }[];
    topAds: { company: string; views: number }[];
    stalledAds: { company: string; impressions: number }[];
    days: { day: string; signups: number; views: number; calls: number; spent: number }[];
    recentEvents: { kind: string; detail: string; created_at: string }[];
  } | null;
  events: { kind: string; detail: string; created_at: string }[];
  models: { id: string; label: string; desc: string }[];
};

function assertAdmin(isAdmin: boolean | undefined) {
  if (!isAdmin) throw new Error("Forbidden");
}

export const getAgentDashboard = createServerFn({ method: "GET" })
  .middleware([requireAuth])
  .handler(async ({ context }): Promise<AgentDashboard> => {
    assertAdmin(context.isAdmin);
    const data = await db<Omit<AgentDashboard, "models">>("agentDashboard");
    return {
      ...data,
      models: Object.entries(MODELS)
        .filter(([, m]) => m.provider === "opencode")
        .map(([id, m]) => ({ id: m.gateway, label: m.label, desc: m.desc })),
    };
  });

export const setAgentConfig = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) =>
    z
      .object({
        enabled: z.boolean().optional(),
        cadenceMinutes: z.number().int().min(3).max(180).optional(),
        model: z.string().max(120).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    if (data.model && !Object.values(MODELS).some((m) => m.provider === "opencode" && m.gateway === data.model)) {
      return { ok: false as const, error: "Pick a model from the OpenCode catalog." };
    }
    const config = await db<AgentConfigView>("agentSetConfig", { ...data, actor: context.user.email });
    return { ok: true as const, config };
  });

export const runAgentsNow = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .handler(async ({ context }) => {
    assertAdmin(context.isAdmin);
    const { runAgentTick } = await import("./agents.server");
    const result = await runAgentTick({ force: true, source: `manual:${context.user.email}` });
    return result;
  });

export const applyAgentInsight = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    return db<{ ok: boolean; message?: string; error?: string }>("agentApplyInsight", {
      id: data.id,
      actor: context.user.email,
    });
  });

export const ackAgentInsight = createServerFn({ method: "POST" })
  .middleware([requireAuth])
  .inputValidator((d) => z.object({ id: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    assertAdmin(context.isAdmin);
    await db("agentAckInsight", { id: data.id });
    return { ok: true };
  });
