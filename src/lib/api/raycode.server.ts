/**
 * RayCode: an OpenAI-compatible upstream (https://raycode.site/v1).
 * The API key lives only in the Worker secret RAYCODE_API_KEY; it is never
 * sent to the browser or written to the repo.
 */
import { cfEnv } from "./cf.server";

export const RAYCODE_DEFAULT_BASE = "https://raycode.site/v1";

export function raycodeConfigured(): boolean {
  return !!cfEnv().RAYCODE_API_KEY;
}

export type RaycodeOptions = {
  stream?: boolean;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  stop?: unknown;
  timeoutMs?: number;
};

/** Build the upstream body. Newer models only accept max_completion_tokens. */
export function raycodeBody(model: string, messages: unknown[], o: RaycodeOptions = {}) {
  const body: Record<string, unknown> = { model, messages, stream: !!o.stream };
  if (o.maxTokens && o.maxTokens > 0) body["max_completion_tokens"] = Math.min(32_000, Math.floor(o.maxTokens));
  if (typeof o.temperature === "number") body["temperature"] = o.temperature;
  if (typeof o.topP === "number") body["top_p"] = o.topP;
  if (o.stop !== undefined) body["stop"] = o.stop;
  if (o.stream) body["stream_options"] = { include_usage: true };
  return body;
}

/** Returns the raw upstream Response (caller reads JSON or the SSE stream). */
export async function raycodeFetch(model: string, messages: unknown[], o: RaycodeOptions = {}): Promise<Response> {
  const env = cfEnv();
  if (!env.RAYCODE_API_KEY) throw new Error("RAYCODE_API_KEY is not configured");
  const base = (env.RAYCODE_BASE_URL || RAYCODE_DEFAULT_BASE).replace(/\/$/, "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 120_000);
  try {
    return await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RAYCODE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(raycodeBody(model, messages, o)),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wraps an upstream SSE stream: forwards every byte untouched, remembers the
 * final `usage` chunk, and calls onDone(usage|null) when the stream ends so
 * the caller can settle the exact bill (or refund when nothing was produced).
 */
export function meterSse(
  upstream: ReadableStream<Uint8Array>,
  onDone: (usage: Record<string, unknown> | null, sawContent: boolean) => Promise<void> | void,
): ReadableStream<Uint8Array> {
  const reader = upstream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let usage: Record<string, unknown> | null = null;
  let sawContent = false;
  let finished = false;
  const scan = (text: string) => {
    buf += text;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const j = JSON.parse(data);
        if (j?.usage) usage = j.usage;
        if (j?.choices?.[0]?.delta?.content) sawContent = true;
      } catch { /* partial or non-JSON line */ }
    }
  };
  const finish = async () => {
    if (finished) return;
    finished = true;
    try { await onDone(usage, sawContent); } catch (e) { console.error("meterSse onDone failed", e); }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { await finish(); controller.close(); return; }
        scan(dec.decode(value, { stream: true }));
        controller.enqueue(value);
      } catch (e) {
        await finish();
        controller.error(e);
      }
    },
    async cancel(reason) {
      await finish();
      await reader.cancel(reason);
    },
  });
}
