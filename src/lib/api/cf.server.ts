/**
 * Cloudflare bindings + the internal client for the TokenFeed database worker.
 * Server-only: never import this from a React component.
 */

export type CacheKv = {
  get(key: string, type?: "text" | "json"): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
};

export type CfEnv = {
  DB: { fetch(input: string, init?: RequestInit): Promise<Response> };
  CACHE?: CacheKv;
  INTERNAL_KEY: string;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  DISCORD_GUILD_ID?: string;
  DISCORD_REDIRECT_URI?: string;
  DISCORD_BOT_TOKEN?: string;
  LOVABLE_API_KEY?: string;
  OPENCODE_VPS_KEY?: string;
  RAYCODE_API_KEY?: string;
  RAYCODE_BASE_URL?: string;
  KIMI_API_KEY?: string;
  KIMI_BASE_URL?: string;
  ALWAYSLLM_URL?: string;
  TWITTER_BEARER_TOKEN?: string;
  ADMIN_EMAILS?: string;
  DB_URL?: string;
};

type Globals = typeof globalThis & { __env__?: CfEnv };

export function cfEnv(): CfEnv {
  const fromWorker = (globalThis as Globals).__env__;
  if (fromWorker?.DB) return fromWorker;
  // Local `vite dev` fallback: talk to a running db worker over HTTP.
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const env = proc?.env ?? {};
  return {
    ...(fromWorker ?? {}),
    ...env,
    INTERNAL_KEY: env["INTERNAL_KEY"] ?? fromWorker?.INTERNAL_KEY ?? "",
    SESSION_SECRET: env["SESSION_SECRET"] ?? fromWorker?.SESSION_SECRET ?? "",
    DB_URL: env["DB_URL"] ?? fromWorker?.DB_URL,
  } as unknown as CfEnv;
}

/** Calls the private database worker. Throws only on transport errors. */
export async function db<T = unknown>(op: string, payload: Record<string, unknown> = {}): Promise<T> {
  const env = cfEnv();
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json", "x-tf-internal": env.INTERNAL_KEY ?? "" },
    body: JSON.stringify({ op, payload }),
  };
  let res: Response;
  if (env.DB) {
    res = await env.DB.fetch("https://tokenfeed-db.internal/rpc", init);
  } else if (env.DB_URL) {
    res = await fetch(env.DB_URL.replace(/\/$/, "") + "/rpc", init);
  } else {
    throw new Error("Database binding is not configured (DB / DB_URL).");
  }
  const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
  if (!body.ok) throw new Error(body.error ?? "Database error");
  return body.data as T;
}
