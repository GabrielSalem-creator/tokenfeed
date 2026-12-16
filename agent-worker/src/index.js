/**
 * TokenFeed agent scheduler.
 *
 * A tiny Worker whose only job is to wake the main app on a schedule so the
 * autonomous analyst can inspect the ledger. It never touches credits or the
 * database directly: it calls the guarded internal endpoint with INTERNAL_KEY.
 *
 * Deploy:
 *   npx wrangler deploy --config agent-worker/wrangler.jsonc
 *   npx wrangler secret put INTERNAL_KEY --config agent-worker/wrangler.jsonc
 */
export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(tick(env, controller.cron));
  },

  // Manual trigger: curl -X POST -H "x-tf-internal: $INTERNAL_KEY" \
  //   https://tokenfeed-agents.<subdomain>.workers.dev/tick
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/tick" && url.pathname !== "/") {
      return Response.json({ ok: false, error: "not found" }, { status: 404 });
    }
    const got = request.headers.get("x-tf-internal") ?? "";
    if (!env.INTERNAL_KEY || got !== env.INTERNAL_KEY) {
      return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
    }
    const result = await tick(env, "manual", url.searchParams.get("force") === "1");
    return Response.json(result, { status: result.ok ? 200 : 502 });
  },
};

async function tick(env, cron = "manual", force = false) {
  const base = String(env.APP_URL ?? "").replace(/\/$/, "");
  if (!base) return { ok: false, error: "APP_URL is not configured" };
  const target = `${base}/api/internal/agent/tick${force ? "?force=1" : ""}`;
  const started = Date.now();
  try {
    const res = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", "x-tf-internal": env.INTERNAL_KEY ?? "" },
      body: JSON.stringify({ cron }),
    });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text.slice(0, 500) };
    }
    if (!res.ok) {
      console.error("agent tick failed", res.status, text.slice(0, 500));
      return { ok: false, status: res.status, body, ms: Date.now() - started };
    }
    return { ok: true, status: res.status, body, ms: Date.now() - started };
  } catch (e) {
    console.error("agent tick transport error", e);
    return { ok: false, error: e instanceof Error ? e.message : "fetch failed", ms: Date.now() - started };
  }
}
