import { OPENCODE_BASE_URL } from "@/lib/rules";
import { cfEnv } from "./cf.server";

export type ChatUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  reasoning_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
};
export type ChatOptions = {
  timeoutMs?: number;
  retry?: boolean;
  agent?: string;
  sessionId?: string;
  title?: string;
};

export type ChatResult =
  | {
      ok: true;
      text: string;
      usage: ChatUsage;
      sessionId: string | null;
      instance: string | null;
      model: unknown;
    }
  | { ok: false; status: number; error: string };

function headers(): Record<string, string> {
  const key = cfEnv().OPENCODE_VPS_KEY;
  return { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}

function usageOf(tokens: Record<string, unknown>): ChatUsage {
  const input = Number(tokens["input"] ?? 0);
  const output = Number(tokens["output"] ?? 0);
  const reasoning = Number(tokens["reasoning"] ?? 0);
  const cache = (tokens["cache"] ?? {}) as Record<string, unknown>;
  const cacheRead = Number(cache["read"] ?? 0);
  const cacheWrite = Number(cache["write"] ?? 0);
  return {
    prompt_tokens: input,
    completion_tokens: output,
    reasoning_tokens: reasoning,
    cache_read_tokens: cacheRead,
    cache_write_tokens: cacheWrite,
    total_tokens: Number(tokens["total"] ?? input + output + reasoning + cacheRead + cacheWrite),
  };
}

/** Sends one prompt to OpenCode and returns its final reply text. */
export async function opencodeChat(model: string, prompt: string, opts: ChatOptions = {}): Promise<ChatResult> {
  const started = Date.now();
  try {
    const r = await fetch(`${OPENCODE_BASE_URL}/v1/chat`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        prompt,
        model,
        timeoutMs: Math.max(5000, Math.min(180_000, opts.timeoutMs ?? 120_000)),
        retry: opts.retry ?? true,
        ...(opts.agent ? { agent: opts.agent } : {}),
        ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
        ...(opts.title ? { title: opts.title } : {}),
      }),
    });
    const raw = await r.text();
    type Reply = {
      ok?: boolean;
      error?: string;
      text?: string;
      sessionId?: string;
      instance?: string;
      reply?: { text?: string; tokens?: Record<string, unknown>; model?: unknown };
    };
    let j: Reply | null = null;
    try {
      j = JSON.parse(raw) as Reply;
    } catch {
      /* not json */
    }
    if (!r.ok || !j?.ok) {
      console.error("OpenCode error", r.status, raw.slice(0, 400));
      return { ok: false, status: r.status || 502, error: String(j?.error ?? "Model provider error") };
    }
    return {
      ok: true,
      text: String(j.text ?? j.reply?.text ?? ""),
      usage: usageOf(j.reply?.tokens ?? {}),
      sessionId: j.sessionId ?? null,
      instance: j.instance ?? null,
      model: j.reply?.model ?? model,
    };
  } catch (e) {
    console.error("OpenCode request failed", e, Date.now() - started, "ms");
    return { ok: false, status: 502, error: "Model provider unreachable" };
  }
}

/** Opens the OpenCode SSE stream. The caller owns the body / cancellation. */
export async function opencodeStream(model: string, prompt: string, opts: ChatOptions = {}): Promise<Response> {
  const r = await fetch(`${OPENCODE_BASE_URL}/v1/chat/stream`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      prompt,
      model,
      timeoutMs: Math.max(5000, Math.min(180_000, opts.timeoutMs ?? 120_000)),
      retry: opts.retry ?? true,
      ...(opts.agent ? { agent: opts.agent } : {}),
      ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
      ...(opts.title ? { title: opts.title } : {}),
    }),
  });
  if (!r.ok) throw new Error(`OpenCode stream failed (${r.status})`);
  return r;
}

export type UpstreamModel = {
  id: string;
  provider: string;
  name: string;
  family: string | null;
  context: number | null;
  output: number | null;
  input: { text: boolean; image: boolean; audio: boolean; video: boolean; pdf: boolean };
  reasoning: boolean;
  toolcall: boolean;
};

/**
 * The upstream catalog is huge (10k+ entries). It is cached in KV for an hour
 * and only used for discovery — the curated MODELS map is what the public API
 * exposes and prices.
 */
export async function opencodeModels(): Promise<UpstreamModel[]> {
  const cache = cfEnv().CACHE;
  const key = "opencode:models:v1";
  try {
    const hit = await cache?.get(key, "json");
    if (Array.isArray(hit)) return hit as UpstreamModel[];
  } catch {
    /* ignore cache */
  }
  try {
    const r = await fetch(`${OPENCODE_BASE_URL}/v1/models`, { headers: headers() });
    if (!r.ok) return [];
    const j = (await r.json()) as {
      all?: {
        id?: string;
        models?: Record<string, {
          id?: string;
          name?: string;
          family?: string;
          capabilities?: {
            reasoning?: boolean;
            toolcall?: boolean;
            input?: Record<string, boolean>;
          };
          limit?: { context?: number; output?: number };
        }>;
      }[];
    };
    const out: UpstreamModel[] = [];
    for (const p of j.all ?? []) {
      const provider = String(p.id ?? "");
      for (const [id, m] of Object.entries(p.models ?? {})) {
        const input = m.capabilities?.input ?? {};
        out.push({
          id: `${provider}/${id}`,
          provider,
          name: m.name ?? id,
          family: m.family ?? null,
          context: Number(m.limit?.context ?? 0) || null,
          output: Number(m.limit?.output ?? 0) || null,
          input: {
            text: input["text"] !== false,
            image: !!input["image"],
            audio: !!input["audio"],
            video: !!input["video"],
            pdf: !!input["pdf"],
          },
          reasoning: !!m.capabilities?.reasoning,
          toolcall: !!m.capabilities?.toolcall,
        });
      }
    }
    try {
      await cache?.put(key, JSON.stringify(out), { expirationTtl: 3600 });
    } catch {
      /* ignore */
    }
    return out;
  } catch {
    return [];
  }
}
