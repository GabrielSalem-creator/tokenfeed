import { OPENCODE_BASE_URL } from "@/lib/rules";
import { cfEnv } from "./cf.server";

type Result =
  | { ok: true; text: string; usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } }
  | { ok: false; status: number; error: string };

/** Sends one prompt to the OpenCode server and returns its reply text. */
export async function opencodeChat(model: string, prompt: string): Promise<Result> {
  const key = cfEnv().OPENCODE_VPS_KEY;
  try {
    const r = await fetch(`${OPENCODE_BASE_URL}/v1/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ prompt, model, timeoutMs: 120000, retry: true }),
    });
    const raw = await r.text();
    type Reply = { ok?: boolean; error?: string; text?: string; reply?: { text?: string; tokens?: Record<string, unknown> } };
    let j: Reply | null = null;
    try {
      j = JSON.parse(raw) as Reply;
    } catch {
      /* not json */
    }
    if (!r.ok || !j?.ok) {
      console.error("OpenCode error", r.status, raw.slice(0, 500));
      return { ok: false, status: r.status, error: String(j?.error ?? "Model provider error") };
    }
    const t = j.reply?.tokens ?? {};
    const input = Number(t["input"] ?? 0);
    const output = Number(t["output"] ?? 0);
    return {
      ok: true,
      text: String(j.text ?? j.reply?.text ?? ""),
      usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output },
    };
  } catch (e) {
    console.error("OpenCode request failed", e);
    return { ok: false, status: 502, error: "Model provider unreachable" };
  }
}
