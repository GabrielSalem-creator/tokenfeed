import { db } from "./cf.server";
import { opencodeChat } from "./opencode.server";

export type AgentConfig = {
  enabled: boolean;
  cadenceMinutes: number;
  model: string;
  lastRunAt: number;
  nextRunAt: number;
  lastError: string;
  ticks: number;
};

export type AgentInsightInput = {
  severity: "info" | "watch" | "critical";
  category: string;
  title: string;
  detail: string;
  recommendation: string;
  action?: { type: string; [k: string]: unknown } | null;
};

export type AgentSnapshot = {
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
};

export type AgentRunSummary = {
  runId?: string;
  status: "success" | "fallback" | "error" | "skipped";
  skipped?: string;
  summary?: string;
  insights?: number;
  tokens?: number;
  durationMs?: number;
  nextRunAt?: number;
};

const SYSTEM = `You are the autonomous operations analyst for TokenFeed, a product where people watch 60-second tech ads to earn AI API credits.

You receive a JSON snapshot of the live ledger. Analyse the funnel, API usage, integrity signals and content performance. Be concrete and quantitative. Never invent a metric that is not in the snapshot. Prefer a few high-value findings over many vague ones.

Return ONLY valid JSON with this exact shape:
{
  "summary": "one short paragraph describing the state of the product",
  "health": "healthy" | "watch" | "critical",
  "insights": [
    {
      "severity": "info" | "watch" | "critical",
      "category": "growth" | "funnel" | "integrity" | "api" | "content" | "reliability",
      "title": "short imperative title",
      "detail": "what the data shows, with numbers",
      "recommendation": "the exact next action an operator should take",
      "action": null | {"type":"set_sponsor_every_n","value":3} | {"type":"disable_ad","adId":"..."} | {"type":"set_agent_cadence","value":15}
    }
  ]
}

Rules:
- 3 to 6 insights.
- If the product is brand new with no traffic, say so and focus on launch readiness instead of inventing problems.
- Use "critical" only for a clear loss of money, security or availability.
- Actions are optional and must use only the three action types above.
- The snapshot's integrity block is authoritative: weakClaims > 0 or fastClaims > 0 is a critical exploit signal.`;

function extractJson(text: string): unknown {
  const raw = String(text ?? "").trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced?.[1] ?? raw;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeInsights(value: unknown): { summary: string; health: string; insights: AgentInsightInput[] } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { summary?: unknown; health?: unknown; insights?: unknown };
  if (!Array.isArray(v.insights)) return null;
  const insights: AgentInsightInput[] = [];
  for (const raw of v.insights.slice(0, 8)) {
    if (!raw || typeof raw !== "object") continue;
    const i = raw as Record<string, unknown>;
    const title = String(i["title"] ?? "").trim();
    if (!title) continue;
    const sev = String(i["severity"] ?? "info").toLowerCase();
    let action: AgentInsightInput["action"] = null;
    const rawAction = i["action"];
    if (rawAction && typeof rawAction === "object") {
      const a = rawAction as Record<string, unknown>;
      const type = String(a["type"] ?? "");
      if (["set_sponsor_every_n", "disable_ad", "set_agent_cadence"].includes(type)) {
        action = { ...a, type };
      }
    }
    insights.push({
      severity: sev === "critical" ? "critical" : sev === "watch" ? "watch" : "info",
      category: String(i["category"] ?? "general").slice(0, 40),
      title: title.slice(0, 160),
      detail: String(i["detail"] ?? "").slice(0, 2000),
      recommendation: String(i["recommendation"] ?? "").slice(0, 2000),
      action,
    });
  }
  if (!insights.length) return null;
  return {
    summary: String(v.summary ?? "").slice(0, 2000),
    health: ["healthy", "watch", "critical"].includes(String(v.health)) ? String(v.health) : "watch",
    insights,
  };
}

/** Deterministic findings used when the model is unavailable or returns junk. */
export function fallbackInsights(s: AgentSnapshot): { summary: string; health: string; insights: AgentInsightInput[] } {
  const insights: AgentInsightInput[] = [];
  const t = s.totals;
  const d = s.last24h;
  const i = s.integrity;
  const users = Number(t.users ?? 0);
  const calls = Number(d.apiCalls ?? 0);
  const claims = Number(d.claims ?? 0);
  const sessions = Number(d.watchSessions ?? 0);
  const rate = Number(d.completionRate ?? 0);

  if (Number(i.weakClaims ?? 0) > 0 || Number(i.fastClaims ?? 0) > 0) {
    insights.push({
      severity: "critical",
      category: "integrity",
      title: "A credited watch bypassed the server timer",
      detail: `weakClaims=${i.weakClaims ?? 0}, fastClaims=${i.fastClaims ?? 0}. This should be zero after the hardening deploy.`,
      recommendation: "Inspect watch_sessions and block the accounts involved before paying out more credits.",
      action: null,
    });
  }
  if (users === 0) {
    insights.push({
      severity: "info",
      category: "growth",
      title: "No users yet — launch readiness is the priority",
      detail: "The ledger is empty, so there is no funnel signal to optimise. Verify Google sign-in, the watch loop and one live API call before inviting users.",
      recommendation: "Run the internal selftest, sign in with a real Google account, watch one ad and call /api/public/v1/chat/completions.",
      action: null,
    });
  } else if (sessions > 0 && rate < 0.5) {
    insights.push({
      severity: "watch",
      category: "funnel",
      title: "More watch sessions are starting than completing",
      detail: `${sessions} sessions started and ${claims} claims completed in 24h (${Math.round(rate * 100)}% completion).`,
      recommendation: "Shorten the answer prompt, check the player autoplay on mobile, and confirm the 60s timer is visible above the fold.",
      action: null,
    });
  }
  if (calls === 0 && users > 0) {
    insights.push({
      severity: "watch",
      category: "api",
      title: "Credits are being earned but the API is idle",
      detail: `${users} users hold ${Number(t.creditsOutstanding ?? 0)} credits, but there were ${calls} API calls in 24h.`,
      recommendation: "Put a copy-paste curl example and the OpenAI SDK base URL on the dashboard, then test one key end to end.",
      action: null,
    });
  }
  if (Number(d.errors ?? 0) > 0) {
    insights.push({
      severity: Number(d.errors ?? 0) >= 10 ? "critical" : "watch",
      category: "reliability",
      title: "Provider errors are being logged",
      detail: `${d.errors} API/provider errors were recorded in the last 24h.`,
      recommendation: "Open the provider error events and confirm the OpenCode VPS and the hosted gateway are reachable.",
      action: null,
    });
  }
  if ((s.stalledAds ?? []).length) {
    insights.push({
      severity: "info",
      category: "content",
      title: "Some ads get impressions but never complete",
      detail: `${s.stalledAds.length} active ads have impressions but no credited views. Top: ${s.stalledAds.slice(0, 3).map((a) => `${a.company} (${a.impressions})`).join(", ")}.`,
      recommendation: "Preview those ads on mobile; disable any that fail to autoplay or are too short to hold attention.",
      action: null,
    });
  }
  if (!insights.length) {
    insights.push({
      severity: "info",
      category: "funnel",
      title: "The funnel is stable",
      detail: `${users} users, ${claims} claims and ${calls} API calls in the last 24h across ${Number(t.activeAds ?? 0)} active ads.`,
      recommendation: "Keep the current cadence and watch for changes in completion rate or provider errors.",
      action: null,
    });
  }
  return {
    summary: `Snapshot: ${users} users, ${claims} claims, ${calls} API calls in 24h. Integrity signals: ${Number(i.weakClaims ?? 0)} weak claims, ${Number(d.automationSignals ?? 0)} automation signals.`,
    health: insights.some((x) => x.severity === "critical") ? "critical" : insights.some((x) => x.severity === "watch") ? "watch" : "healthy",
    insights,
  };
}

export async function runAgentTick(opts: { force?: boolean; source?: string } = {}): Promise<AgentRunSummary> {
  const cfg = await db<AgentConfig>("agentConfig");
  const now = Date.now();
  if (!opts.force && !cfg.enabled) return { status: "skipped", skipped: "disabled" };
  if (!opts.force && Number(cfg.nextRunAt) > now) {
    return { status: "skipped", skipped: "not_due", nextRunAt: Number(cfg.nextRunAt) };
  }

  const snapshot = await db<AgentSnapshot>("agentSnapshot");
  try {
    await db("agentSaveSnapshot", { payload: snapshot });
  } catch {
    /* snapshot retention is best-effort */
  }

  const model = /^[a-z0-9_-]+\/[a-z0-9._-]+$/i.test(cfg.model) ? cfg.model : "opencode/big-pickle";
  const prompt = `${SYSTEM}\n\nSNAPSHOT:\n${JSON.stringify(snapshot).slice(0, 24_000)}`;
  const begin = await db<{ runId: string }>("agentBeginRun", {
    kind: "analyst",
    model,
    source: opts.source ?? "cron",
    prompt,
  });
  const started = Date.now();
  let output = "";
  let status: AgentRunSummary["status"] = "success";
  let error = "";
  let tokens = 0;
  let parsed = null as ReturnType<typeof normalizeInsights>;

  try {
    const r = await opencodeChat(model, prompt, { timeoutMs: 90_000, retry: false });
    if (r.ok) {
      tokens = r.usage.total_tokens;
      output = r.text;
      parsed = normalizeInsights(extractJson(r.text));
      if (!parsed) {
        status = "fallback";
        error = "Model returned no valid JSON; deterministic analysis used.";
      }
    } else {
      status = "fallback";
      error = r.error;
    }
  } catch (e) {
    status = "fallback";
    error = String((e as Error)?.message ?? e);
  }

  if (!parsed) parsed = fallbackInsights(snapshot);
  const finish = await db<{ ok: boolean; runId: string; insights: number }>("agentFinishRun", {
    runId: begin.runId,
    status,
    output: `${parsed.summary}\n\n${output}`.slice(0, 30_000),
    error,
    insights: parsed.insights,
    tokens,
    durationMs: Date.now() - started,
  });
  if (error) {
    try {
      await db("logEvent", { kind: "agent_error", detail: error.slice(0, 1000) });
    } catch {
      /* ignore */
    }
  }
  return {
    runId: finish.runId,
    status,
    summary: parsed.summary,
    insights: finish.insights,
    tokens,
    durationMs: Date.now() - started,
    nextRunAt: Date.now() + cfg.cadenceMinutes * 60_000,
  };
}
