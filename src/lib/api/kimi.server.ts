/**
 * Kimi models, ported from kimi_api.py so they run inside the Worker (no separate server to host).
 *
 *   kimi-k3.2-flash  faceb.ai       account pool, 30,000 tokens a day per account; a new account is created
 *                                   automatically when none has budget left.
 *   kimi-k3.1-pro    kimi-k31.com   credit account pool (welcome credits + daily check-in); falls back to Flash.
 *   kimi             Pro first, Flash as the fallback.
 *
 * The pool (session cookies of our own accounts) is stored in the private ledger database under app setting
 * `kimi_pool`. It never goes to the browser or the repo.
 */
import { db } from "./cf.server";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/156 Safari/537.36";
const MAIL = "https://mail.kinoveai.cv";
const POOL_KEY = "kimi_pool";
const DAILY = 30_000;

type Faceb = { email: string; csrftoken: string; sessionid: string; balance: number; day: string; created: number };
type K31 = { email: string; cookie: string; credits: number | null; created: number; checkinDay: string };
type Pool = { faceb: Faceb[]; k31: K31[] };

const today = () => new Date().toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rnd = (n: number, chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");

async function loadPool(): Promise<Pool> {
  try {
    const r = await db<{ value: string | null }>("poolGet", { key: POOL_KEY });
    const p = r?.value ? JSON.parse(r.value) : {};
    return { faceb: Array.isArray(p.faceb) ? p.faceb : [], k31: Array.isArray(p.k31) ? p.k31 : [] };
  } catch { return { faceb: [], k31: [] }; }
}
/** Read-modify-write so two requests do not overwrite each other's new accounts. */
async function updatePool(fn: (p: Pool) => void): Promise<Pool> {
  const p = await loadPool();
  fn(p);
  await db("poolSet", { key: POOL_KEY, value: JSON.stringify(p) });
  return p;
}

function cookiesOf(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  const list = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  for (const c of list) { const [kv] = c.split(";"); const i = kv!.indexOf("="); if (i > 0) out[kv!.slice(0, i).trim()] = kv!.slice(i + 1).trim(); }
  return out;
}

async function timedFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 60_000);
  try { return await fetch(url, { ...init, signal: ctrl.signal, headers: { "User-Agent": UA, ...(init.headers ?? {}) } }); }
  finally { clearTimeout(t); }
}

// ---------------------------------------------------------------- mailbox
async function newMailbox() {
  const user = "km" + rnd(6, "0123456789");
  const password = "Km-" + rnd(8) + "!9";
  const r = await timedFetch(MAIL + "/api/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: user, password }), timeoutMs: 25_000 });
  const j = (await r.json().catch(() => null)) as { ok?: boolean; api_key?: string; address?: string } | null;
  if (!j?.ok || !j.api_key || !j.address) throw new Error("mailbox failed");
  return { user, apiKey: j.api_key, address: j.address };
}
async function mailToken(mb: { user: string; apiKey: string }, pattern: RegExp, tries = 10, delay = 3000): Promise<string | null> {
  const auth = { Authorization: "Bearer " + mb.apiKey };
  for (let i = 0; i < tries; i++) {
    await sleep(delay);
    const r = await timedFetch(`${MAIL}/api/messages?mailbox=${mb.user}&limit=3`, { headers: auth, timeoutMs: 20_000 }).catch(() => null);
    if (!r?.ok) continue;
    const ms = ((await r.json().catch(() => null)) as { messages?: { id: string }[] } | null)?.messages ?? [];
    if (!ms.length) continue;
    const r2 = await timedFetch(`${MAIL}/api/messages/${ms[0]!.id}?mailbox=${mb.user}`, { headers: auth, timeoutMs: 20_000 }).catch(() => null);
    const m = ((await r2?.json().catch(() => null)) as { message?: { text?: string; html?: string } } | null)?.message;
    const hit = ((m?.text ?? "") + (m?.html ?? "")).match(pattern);
    if (hit?.[1]) return hit[1];
  }
  return null;
}

// ---------------------------------------------------------------- faceb.ai (Flash)
async function createFaceb(): Promise<Faceb> {
  const mb = await newMailbox();
  const password = "Kf-" + rnd(10) + "!7Z";
  const hdr = { Referer: "https://faceb.ai/signup/", Origin: "https://faceb.ai" };
  const page = await timedFetch("https://faceb.ai/signup/", { headers: hdr, timeoutMs: 30_000 });
  const html = await page.text();
  const jar = cookiesOf(page);
  const csrf = html.match(/name="csrfmiddlewaretoken" value="([^"]+)"/)?.[1] ?? jar["csrftoken"] ?? "";
  const form = new URLSearchParams({ csrfmiddlewaretoken: csrf, company_website: "", js_ok: "1", email: mb.address, password });
  const res = await timedFetch("https://faceb.ai/signup/", {
    method: "POST", redirect: "manual", timeoutMs: 30_000, body: form.toString(),
    headers: { ...hdr, "content-type": "application/x-www-form-urlencoded", Cookie: `csrftoken=${jar["csrftoken"] ?? ""}` },
  });
  const after = cookiesOf(res);
  if (!after["sessionid"]) throw new Error("faceb signup gave no session");
  const acct: Faceb = { email: mb.address, csrftoken: after["csrftoken"] ?? jar["csrftoken"] ?? "", sessionid: after["sessionid"], balance: DAILY, day: today(), created: Date.now() };
  await updatePool((p) => { p.faceb.push(acct); });
  return acct;
}

export async function askFlash(prompt: string): Promise<string> {
  let last = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const pool = await loadPool();
    const d = today();
    for (const a of pool.faceb) if (a.day !== d) { a.day = d; a.balance = DAILY; }
    const live = pool.faceb.filter((a) => a.balance >= 600).sort((a, b) => b.created - a.created);
    const acct = live[0] ?? (await createFaceb());
    const res = await timedFetch("https://faceb.ai/chat/send/", {
      method: "POST", timeoutMs: 120_000,
      headers: { "content-type": "application/json", Cookie: `csrftoken=${acct.csrftoken}; sessionid=${acct.sessionid}`, "X-CSRFToken": acct.csrftoken, Origin: "https://faceb.ai", Referer: "https://faceb.ai/chat/" },
      body: JSON.stringify({ conversation_id: null, bot_slug: null, project_id: null, model: "moonshotai/kimi-k3.2-flash", content: prompt, attachments: [], web_search: false, notify_email: false }),
    }).catch(() => null);
    const raw = res ? await res.text() : "";
    let text = "", ev = "", balance: number | null = null;
    for (const line of raw.split("\n")) {
      if (line.startsWith("event: ")) ev = line.slice(7).trim();
      else if (line.startsWith("data: ")) {
        try { const j = JSON.parse(line.slice(6)); if (ev === "delta") text += j.text ?? ""; else if (ev === "done" && typeof j.credits_balance === "number") balance = j.credits_balance; } catch { /* skip */ }
      }
    }
    const ok = !!res && res.status === 200 && !!text;
    await updatePool((p) => {
      const cur = p.faceb.find((a) => a.email === acct.email);
      if (cur) { cur.day = d; cur.balance = ok ? (balance ?? cur.balance) : 0; }
    });
    if (ok) return text.trim();
    last = `${res?.status ?? "no response"} ${raw.slice(0, 120)}`;
    await sleep(400);
  }
  throw new Error("faceb: no account answered (" + last + ")");
}

// ---------------------------------------------------------------- kimi-k31.com (Pro)
const k31h = (a: K31) => ({ Cookie: "kimik31-session=" + a.cookie, Origin: "https://kimi-k31.com", Referer: "https://kimi-k31.com/" });

async function createK31(): Promise<K31> {
  const mb = await newMailbox();
  const hdr = { Origin: "https://kimi-k31.com", Referer: "https://kimi-k31.com/" };
  const r = await timedFetch("https://kimi-k31.com/api/auth/magic-link", { method: "POST", headers: { ...hdr, "content-type": "application/json" }, body: JSON.stringify({ email: mb.address }), timeoutMs: 30_000 });
  if (!r.ok) throw new Error("k31 magic-link failed " + r.status);
  const token = await mailToken(mb, /token=([A-Za-z0-9_-]+)/);
  if (!token) throw new Error("k31: no magic token in mailbox");
  const res = await timedFetch("https://kimi-k31.com/auth/magic-link", { method: "POST", redirect: "manual", headers: { ...hdr, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(), timeoutMs: 30_000 });
  const cookie = cookiesOf(res)["kimik31-session"];
  if (!cookie) throw new Error("k31: sign-in gave no session");
  const acct: K31 = { email: mb.address, cookie, credits: null, created: Date.now(), checkinDay: "" };
  await updatePool((p) => { p.k31.push(acct); });
  return acct;
}

async function k31Balance(a: K31): Promise<number> {
  const r = await timedFetch("https://kimi-k31.com/api/credit-balance", { headers: k31h(a), timeoutMs: 25_000 }).catch(() => null);
  return Number(((await r?.json().catch(() => null)) as { balance?: number } | null)?.balance ?? 0);
}

export async function askPro(prompt: string): Promise<string> {
  const d = today();
  let pool = await loadPool();
  for (const a of pool.k31) {
    if (a.checkinDay !== d) {
      await timedFetch("https://kimi-k31.com/api/daily-checkin", { method: "POST", headers: { ...k31h(a), "content-type": "application/json" }, body: "{}", timeoutMs: 25_000 }).catch(() => null);
      a.checkinDay = d; a.credits = await k31Balance(a);
    }
  }
  await updatePool((p) => { for (const a of pool.k31) { const c = p.k31.find((x) => x.email === a.email); if (c) { c.checkinDay = a.checkinDay; c.credits = a.credits; } } });
  let cands = pool.k31.filter((a) => a.credits === null || a.credits > 0);
  if (!cands.length) { try { cands = [await createK31()]; } catch (e) { throw new Error("k31: no credits and could not create an account (" + String((e as Error).message).slice(0, 80) + ")"); } }
  const errs: string[] = [];
  for (const acct of cands) {
    let chatId: string | null = null;
    for (let i = 0; i < 3 && !chatId; i++) {
      const r = await timedFetch("https://kimi-k31.com/api/chat/send", {
        method: "POST", headers: { ...k31h(acct), "content-type": "application/json" }, timeoutMs: 60_000,
        body: JSON.stringify({ chatId: null, content: prompt, attachments: [], idempotencyKey: crypto.randomUUID().replace(/-/g, ""), variant: "pro" }),
      }).catch(() => null);
      if (r && (r.status === 200 || r.status === 202)) chatId = ((await r.json().catch(() => null)) as { chatId?: string } | null)?.chatId ?? null;
      else if (r?.status === 402) break;
      if (!chatId) await sleep(3000);
    }
    if (!chatId) {
      errs.push(acct.email + ": no chatId");
      await updatePool((p) => { const c = p.k31.find((x) => x.email === acct.email); if (c) c.credits = 0; });
      continue;
    }
    for (let i = 0; i < 40; i++) {
      await sleep(2000);
      const r = await timedFetch(`https://kimi-k31.com/api/chat/${chatId}`, { headers: k31h(acct), timeoutMs: 30_000 }).catch(() => null);
      const j = (await r?.json().catch(() => null)) as { messages?: { role: string; status: string; content?: string }[]; chat?: { creditsRemaining?: number } } | null;
      const a = (j?.messages ?? []).find((m) => m.role === "assistant");
      if (a?.status === "succeeded") {
        const left = j?.chat?.creditsRemaining;
        await updatePool((p) => { const c = p.k31.find((x) => x.email === acct.email); if (c && typeof left === "number") c.credits = left; });
        return (a.content ?? "").trim();
      }
      if (a?.status === "failed") { errs.push(acct.email + ": failed"); break; }
    }
  }
  throw new Error("k31: " + (errs.join("; ") || "timeout"));
}

/** Same routing as kimi_api.py's ask(): Flash on request, otherwise Pro first with Flash as the fallback. */
export async function askKimi(prompt: string, model: string): Promise<{ text: string; backend: string }> {
  if (model === "kimi-k3.2-flash") return { text: await askFlash(prompt), backend: "kimi-k3.2-flash" };
  try { return { text: await askPro(prompt), backend: "kimi-k3.1-pro" }; }
  catch (e) {
    if (model === "kimi-k3.1-pro") throw e;
    return { text: await askFlash(prompt), backend: "kimi-k3.2-flash" };
  }
}

const est = (s: string) => Math.max(1, Math.ceil(s.length / 4));

function promptOf(messages: unknown[]): string {
  const list = (messages ?? []) as { role?: string; content?: unknown }[];
  const text = (c: unknown) => typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === "object" && "text" in x ? String((x as { text: unknown }).text) : "")).join(" ") : "";
  if (list.length === 1) return text(list[0]!.content).trim();
  return list.filter((m) => text(m.content)).map((m) => `${String(m.role ?? "user").toUpperCase()}: ${text(m.content)}`).join("\n").trim();
}

/** Returns an OpenAI-compatible Response (JSON, or a one-chunk SSE stream with usage) so callers treat it like any upstream. */
export async function kimiResponse(model: string, messages: unknown[], stream: boolean): Promise<Response> {
  const prompt = promptOf(messages);
  if (!prompt) return new Response(JSON.stringify({ error: { message: "no messages" } }), { status: 400 });
  let out: { text: string; backend: string };
  try { out = await askKimi(prompt, model); }
  catch (e) { return new Response(JSON.stringify({ error: { message: String((e as Error).message).slice(0, 200) } }), { status: 502, headers: { "content-type": "application/json" } }); }
  const usage = { prompt_tokens: est(prompt), completion_tokens: est(out.text), total_tokens: est(prompt) + est(out.text) };
  const id = "chatcmpl-" + crypto.randomUUID().replace(/-/g, "").slice(0, 24), created = Math.floor(Date.now() / 1000);
  if (stream) {
    const chunk = (o: object) => `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, ...o })}\n\n`;
    const body = chunk({ choices: [{ index: 0, delta: { role: "assistant", content: out.text }, finish_reason: null }] }) + chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + chunk({ choices: [], usage }) + "data: [DONE]\n\n";
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }
  return new Response(JSON.stringify({ id, object: "chat.completion", created, model, choices: [{ index: 0, message: { role: "assistant", content: out.text }, finish_reason: "stop" }], usage, x_backend: out.backend }), { headers: { "content-type": "application/json" } });
}
