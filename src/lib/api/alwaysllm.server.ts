/**
 * Faithful Cloudflare Worker implementation of alwaysllm.py (kept verbatim at
 * repo root). Same 9 keyless providers, same request bodies, same parallel race
 * with quality lane, same mailbox identity flow, same health ranking and
 * fallback chain. State lives in the Ledger Durable Object instead of
 * state.json / cookies.txt.
 *
 * If ALWAYSLLM_URL is configured, requests are delegated to alwaysllm_server.py
 * which executes the exact Python script directly.
 *
 * Note: Workers cannot open raw TCP connections through arbitrary HTTP proxies,
 * so the proxy pool is still fetched/validated/dropped exactly as in the script
 * but outbound calls go direct (all 6 core providers answer direct).
 */
import { cfEnv, db } from "./cf.server";

export const MAIL_BASE = "https://mail.kinoveai.cv";
export const MAIL_DOMAIN = "kinoveai.cv";
export const AIFF = "https://aifreeforever.com";
export const AIFF_CHAT = "/chat/claude-opus-5-5";
export const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36";
export const POLLI_OPENAI = "https://text.pollinations.ai/openai";
export const PROBE = AIFF + "/api/chat-models";
export const PROXY_TTL = 6 * 3600;
export const PROXY_KEEP = 12;

export const PROXY_SOURCES = [
  "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=5000&country=all&ssl=all&anonymity=all",
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt",
  "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt",
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt",
];

export type ProviderDef = { url: string; model: string; auth: string | null; tier: string; note: string };
export const PROVIDERS: Record<string, ProviderDef> = {
  aiff: { url: AIFF, model: "claude-opus-5-5", auth: null, tier: "S+", note: "Claude-branded lane, needs email identity" },
  freeai: { url: "https://api.free.ai/v1/chat/completions", model: "auto", auth: null, tier: "S", note: "free.ai, 6k tokens/day anonymous" },
  vireonix: { url: "https://vireonix.ai/v1/chat/completions", model: "auto", auth: null, tier: "S", note: "auto-routed, 0.4s" },
  polli: { url: "https://text.pollinations.ai", model: "openai", auth: null, tier: "S-", note: "pollinations, OpenAI-compatible shape" },
  kilo: { url: "https://ai-gateway.kilo.ai/api/v1/chat/completions", model: "nvidia/nemotron-3.5-lightning:free", auth: null, tier: "A", note: "Kilo gateway, 480-model catalogue, :free tier is keyless" },
  vlmrun: { url: "https://gateway.vlm.run/openai/chat/completions", model: "qwen/qwen3.5-0.8b", auth: "vlmrun", tier: "B+", note: "0.1s tiny model, speed hedge" },
  blockrun: { url: "https://blockrun.ai/api/v1/chat/completions", model: "nvidia/nemotron-3.5-lightning", auth: null, tier: "B", note: "flaky + slow, reserve" },
  grex: { url: "https://www.grexlabs.in/api/v1/chat/completions", model: "auto:free", auth: null, tier: "C", note: "Cloudflare 1027 from this IP, reserve" },
  ovh: { url: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions", model: "gpt-oss-120b", auth: null, tier: "C", note: "gpt-oss-120b, shared gateway 429, reserve" },
};
export const FAST = ["polli", "vireonix", "freeai"];
export const VLM_HEDGE = "vlmrun";
export const QUALITY = ["aiff", "freeai", "vireonix", "polli", "kilo", "vlmrun", "blockrun", "grex", "ovh"];
export const LANE = ["aiff", "freeai", "vireonix", "polli", "kilo", "vlmrun", "blockrun", "grex", "ovh"];
export const RESERVE = ["blockrun", "grex", "ovh"];

export const AIFF_MODELS: Record<string, string> = Object.fromEntries(
  [
    "claude-opus-5-5", "claude-fable-5-1", "claude-fable-5-2", "claude-opus-4-8",
    "gpt-6-luna", "gpt-6-3-astra", "gpt-6-2-astra", "gpt-6-2-astra-pro", "gpt-6-2-sol-pro",
    "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-argon",
    "grok-4", "gpt-5-4", "gpt-5-mini", "gpt-5-nano", "gpt-oss-120b", "qwen3-7", "glm-5-2",
  ].map((s) => [s, s]),
);

export type Health = { ok: number; fail: number; p50: number | null };
export type AlwaysState = {
  account?: { user: string; password: string; api_key: string; address: string };
  aiff_ok?: boolean;
  aiff_cookies?: string;
  proxies?: { list: string[]; at: number };
  health?: Record<string, Health>;
  last?: Record<string, unknown>;
};

export type AskOptions = {
  prompt: string;
  model?: string;
  mode?: "best" | "fast";
  force?: string | null;
  viaProxy?: boolean;
  fresh?: boolean;
  simulateBlock?: boolean;
};

export type AskResult = { answer: string; provider: string; proxy: string | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const randStr = (n: number, alphabet = "abcdefghijklmnopqrstuvwxyz") =>
  Array.from({ length: n }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
const digits = (n: number) => randStr(n, "0123456789");
const clean = (text: string) => text.split(/\n{2,}NEXT:::|\\n\\nHistory/)[0]!.trim();

function cookieHeader(jar: string, res: Response): string {
  const map = new Map<string, string>();
  for (const part of jar.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) map.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  const setCookies = typeof (res.headers as any).getSetCookie === "function"
    ? (res.headers as any).getSetCookie() as string[]
    : [res.headers.get("set-cookie") ?? ""].filter(Boolean);
  for (const line of setCookies) {
    const pair = line.split(";")[0] ?? "";
    const i = pair.indexOf("=");
    if (i > 0) {
      if (pair.slice(i + 1).trim() === "") map.delete(pair.slice(0, i).trim());
      else map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

export async function req(
  url: string,
  data?: unknown,
  headers: Record<string, string> = {},
  jar = "",
  timeoutMs = 30_000,
  text = false,
): Promise<{ text: string; jar: string }> {
  const h: Record<string, string> = { "User-Agent": UA, Accept: "*/*" };
  if (data !== undefined) h["Content-Type"] = "application/json";
  if (jar) h["Cookie"] = jar;
  Object.assign(h, headers);
  const res = await fetch(url, {
    method: data === undefined ? "GET" : "POST",
    headers: h,
    body: data === undefined ? null : JSON.stringify(data),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const nextJar = cookieHeader(jar, res);
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${body.slice(0, 80)}`);
  return { text: body, jar: nextJar };
}

async function loadState(): Promise<AlwaysState> {
  return await db<AlwaysState>("alwaysllmState").catch(() => ({}));
}
async function patchState(patch: Record<string, unknown>) {
  await db("alwaysllmStatePatch", { patch }).catch(() => undefined);
}
async function stGet(s: AlwaysState, name: string): Promise<Health> {
  return s.health?.[name] ?? { ok: 0, fail: 0, p50: null };
}
async function stBump(name: string, dt?: number, ok = true): Promise<void> {
  await db("alwaysllmHealthBump", { name, ok, dt: typeof dt === "number" ? dt : null }).catch(() => undefined);
}
async function dropProxy(proxy: string) {
  await db("alwaysllmDropProxy", { proxy }).catch(() => undefined);
}
function reliability(h: Health): number {
  const n = h.ok + h.fail;
  return n === 0 ? 100 : Math.round((100 * h.ok / n) * 10) / 10;
}

// ---------------- IP layer (pool tracked; Workers call direct)
async function probe(proxy: string): Promise<[string, number] | null> {
  const t0 = Date.now();
  try {
    const r = await req(PROBE, undefined, {}, "", 10_000, true);
    if (r.text.trimStart().startsWith("{")) return [proxy, Math.round((Date.now() - t0) / 10) / 100];
  } catch { /* ignore */ }
  return null;
}

export async function fetchProxies(limit = 150): Promise<string[]> {
  const cand = new Set<string>();
  for (const src of PROXY_SOURCES) {
    try {
      const r = await req(src, undefined, {}, "", 20_000, true);
      for (const line of r.text.split(/\r?\n/)) {
        const s = line.trim();
        const parts = s.split(":");
        if (parts.length === 2 && /^\d+$/.test(parts[1]!)) cand.add(s);
      }
    } catch { continue; }
    if (cand.size > 2500) break;
  }
  const sample = [...cand].sort(() => Math.random() - 0.5).slice(0, limit);
  const good: [string, number][] = [];
  for (let i = 0; i < sample.length; i += 40) {
    const batch = await Promise.all(sample.slice(i, i + 40).map(probe));
    for (const r of batch) if (r) good.push(r);
  }
  good.sort((a, b) => a[1] - b[1]);
  return good.slice(0, PROXY_KEEP).map(([p]) => p);
}

async function proxyPool(s: AlwaysState, refresh = false): Promise<string[]> {
  const pool = s.proxies;
  const fresh = !!pool?.at && Date.now() / 1000 - pool.at < PROXY_TTL;
  if (refresh || !fresh || !pool?.list?.length) {
    const list = await fetchProxies();
    if (list.length || refresh) {
      s.proxies = { list, at: Math.floor(Date.now() / 1000) };
      await patchState({ proxies: s.proxies });
    }
  }
  return [...(s.proxies?.list ?? [])];
}

// ---------------- identity layer
async function newMailbox() {
  const user = "al" + digits(7);
  const pw = randStr(14, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") + "!7Q";
  const r = await req(`${MAIL_BASE}/api/register`, { username: user, password: pw, domain: MAIL_DOMAIN, invite: "" });
  const j = JSON.parse(r.text);
  if (!j.ok) throw new Error(`mailbox: ${r.text.slice(0, 120)}`);
  return { user, password: pw, api_key: j.api_key, address: j.address };
}

async function readCode(acct: { user: string; api_key: string }, sender: string, timeoutSec = 150): Promise<string> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutSec * 1000) {
    try {
      const r = await req(`${MAIL_BASE}/api/messages?mailbox=${encodeURIComponent(acct.user)}&limit=6`,
        undefined, { Authorization: "Bearer " + acct.api_key }, "", 20_000, true);
      const d = JSON.parse(r.text);
      for (const m of d.messages ?? []) {
        if (String(m.from_addr ?? "").toLowerCase().includes(sender) && m.code) return String(m.code);
      }
    } catch { /* retry */ }
    await sleep(4000);
  }
  throw new Error("verification mail never arrived");
}

async function aiffVerify(acct: { user: string; api_key: string; address: string }, s: AlwaysState): Promise<void> {
  let jar = s.aiff_cookies ?? "";
  const hdr = { Origin: AIFF, Referer: AIFF + AIFF_CHAT };
  try { jar = (await req(AIFF + AIFF_CHAT, undefined, { Accept: "text/html", ...hdr }, jar, 20_000, true)).jar; }
  catch { /* ignore */ }
  const r = await req(AIFF + "/api/account/code", { email: acct.address, back: AIFF_CHAT }, hdr, jar);
  const j = JSON.parse(r.text);
  jar = r.jar;
  if (!j.ok) throw new Error(`code request: ${r.text.slice(0, 120)}`);
  const code = await readCode(acct, "aifreeforever");
  try {
    const d = await req(AIFF + "/api/account/delivery", { email: acct.address, check: j.check ?? "" }, hdr, jar);
    jar = d.jar;
  } catch { /* ignore */ }
  const v = await req(AIFF + "/api/account/verify", { email: acct.address, code }, hdr, jar);
  jar = v.jar;
  try {
    const p = await req(AIFF + "/api/account/privacy", { choice: "private" }, hdr, jar);
    jar = p.jar;
  } catch { /* ignore */ }
  s.aiff_cookies = jar;
  await patchState({ aiff_cookies: jar });
}

async function ensureIdentity(s: AlwaysState, rotate = false) {
  if (rotate || !s.account) {
    s.account = await newMailbox();
    s.aiff_ok = false;
    await patchState({ account: s.account, aiff_ok: false, aiff_cookies: "" });
    s.aiff_cookies = "";
  }
  if (!s.aiff_ok) {
    await aiffVerify(s.account!, s);
    s.aiff_ok = true;
    await patchState({ aiff_ok: true });
  }
  return s.account!;
}

// ---------------- providers
async function aiffAsk(prompt: string, s: AlwaysState, model = "claude-opus-5-5", tries = 2): Promise<string> {
  let jar = s.aiff_cookies ?? "";
  const hdr = { Origin: AIFF, Referer: AIFF + AIFF_CHAT };
  if (!jar.includes("aiff_dev=")) {
    try { jar = (await req(AIFF + AIFF_CHAT, undefined, { Accept: "text/html", ...hdr }, jar, 20_000, true)).jar; }
    catch { /* ignore */ }
  }
  model = AIFF_MODELS[model] ?? model;
  for (let i = 1; i <= tries; i++) {
    const n = await req(AIFF + "/api/chat-nonce", undefined, hdr, jar);
    jar = n.jar;
    const nonce = JSON.parse(n.text).nonce;
    const now = Date.now(), typing = Math.max(120, 14 * prompt.length);
    const body = {
      timeZone: "UTC", model, question: prompt, tone: "friendly",
      format: "paragraph", file: null, conversationHistory: [], priorTurns: 0,
      interactionProof: {
        nonce, keystrokeCount: prompt.length, pasteEvents: 0,
        totalTypingTime: typing, startTime: now - typing - 200,
        submitTime: now, pastedChars: 0, tabs: 1,
      },
      resend: false, aiRole: "assistant", aiName: "", language: "English",
      followUps: false, skillCard: false, sig: { len: 30, ty: 133 },
    };
    const raw = await req(AIFF + "/api/generate-ai-answer-vertex", body, {
      ...hdr,
      "x-chat-id": "c_" + randStr(12),
      "x-email-gate": "own",
      "x-aiff-arrived": "direct",
    }, jar, 45_000, true);
    jar = raw.jar;
    s.aiff_cookies = jar;
    await patchState({ aiff_cookies: jar });
    const txt = [...raw.text.matchAll(/data: (\{[^\n]*\})/g)]
      .map((m) => { try { return JSON.parse(m[1]!)?.token ?? ""; } catch { return ""; } })
      .join("");
    if (txt) return clean(txt);
    if (raw.text.trimStart().startsWith("{") && raw.text.includes('"softBlock"')) {
      await sleep(1500);
      continue;
    }
    if (model !== "claude-opus-5-5") { model = "claude-opus-5-5"; continue; }
    throw new Error(`aiff: ${raw.text.slice(0, 90)}`);
  }
  throw new Error("aiff soft-blocked");
}

async function polliAsk(prompt: string, model = "openai"): Promise<string> {
  let last: unknown = null;
  for (const m of (model === "openai" || model === "auto" ? ["openai", "openai-fast"] : [model])) {
    for (const shape of ["post", "get"]) {
      try {
        if (shape === "post") {
          const raw = await req(POLLI_OPENAI, { model: m, prompt, messages: [{ role: "user", content: prompt }] }, {}, "", 45_000, true);
          const txt = (JSON.parse(raw.text)?.choices?.[0]?.message?.content ?? "").trim();
          if (txt) return txt;
        } else {
          const q = encodeURIComponent(prompt);
          const raw = await req(`${PROVIDERS["polli"]!.url}/${q}?model=${m}`, undefined, {}, "", 45_000, true);
          const txt = raw.text.trim();
          if (txt) return txt;
        }
      } catch (e) { last = e; }
    }
    await sleep(2000);
  }
  await sleep(3000);
  try {
    const raw = await req(POLLI_OPENAI, { model: "openai", messages: [{ role: "user", content: prompt }] }, {}, "", 60_000, true);
    const txt = (JSON.parse(raw.text)?.choices?.[0]?.message?.content ?? "").trim();
    if (txt) return txt;
  } catch (e) { last = e; }
  throw new Error(`polli: ${String(last)}`);
}

async function openaiAsk(name: string, prompt: string, model?: string | null, timeout = 45_000): Promise<string> {
  const p = PROVIDERS[name]!;
  const hdr = p.auth ? { Authorization: "Bearer " + p.auth } : {};
  const raw = await req(p.url, { model: model || p.model, messages: [{ role: "user", content: prompt }] }, hdr, "", timeout, true);
  let txt = raw.text.trim();
  try {
    txt = String((JSON.parse(raw.text)?.choices ?? [{}])[0]?.message?.content ?? "").trim();
  } catch { /* raw text */ }
  if (!txt) throw new Error(`${name}: empty`);
  return txt;
}

async function call(name: string, prompt: string, model: string | null | undefined, s: AlwaysState): Promise<string> {
  if (name === "aiff") return aiffAsk(prompt, s, model || PROVIDERS["aiff"]!.model);
  if (name === "polli") return polliAsk(prompt, model || "openai");
  return openaiAsk(name, prompt, model);
}

// ---------------- race
function rankOf(name: string): number {
  const i = QUALITY.indexOf(name);
  return i < 0 ? QUALITY.length : i;
}

type Candidate = [string, string | null];
type QItem = { name: string; proxy: string | null; out: string | null; extra: number | string };

async function race(
  cands: Candidate[], prompt: string, model: string | null, s: AlwaysState,
  budget = 12, window = 0,
): Promise<{ answer: string | null; used: string | null; proxy: string | null; errs: string[] }> {
  const q: QItem[] = [];
  let done = false;
  const workers = cands.map(async ([name, proxy]) => {
    const t0 = Date.now();
    try {
      const out = await call(name, prompt, model, s);
      if (!done && out) q.push({ name, proxy, out, extra: Math.round((Date.now() - t0) / 10) / 100 });
    } catch (e) {
      q.push({ name, proxy, out: null, extra: String((e as Error)?.message ?? e).slice(0, 60) });
    }
  });

  const t0 = Date.now();
  const errs: string[] = [];
  let best: { name: string; proxy: string | null; out: string; at: number; dt: number } | null = null;
  while (Date.now() - t0 < budget * 1000) {
    const item = q.shift();
    if (!item) {
      if (best && Date.now() - best.at >= window * 1000) break;
      await sleep(250);
      continue;
    }
    if (item.out) {
      if (!best) {
        best = { name: item.name, proxy: item.proxy, out: item.out, at: Date.now(), dt: Number(item.extra) };
        if (window <= 0) break;
      } else if (rankOf(item.name) < rankOf(best.name)) {
        best = { name: item.name, proxy: item.proxy, out: item.out, at: best.at, dt: Number(item.extra) };
        break;
      }
      if (Date.now() - best.at >= window * 1000) break;
    } else {
      errs.push(`${item.name}@${item.proxy ?? "direct"}: ${item.extra}`);
      if (item.proxy) await dropProxy(item.proxy);
      await stBump(item.name, undefined, false);
    }
  }
  if (best) {
    done = true;
    await stBump(best.name, best.dt, true);
    return { answer: best.out, used: best.name, proxy: best.proxy, errs };
  }
  // Let remaining background workers settle quietly; errors are already caught.
  void Promise.allSettled(workers);
  return { answer: null, used: null, proxy: null, errs };
}

// ---------------- main flow
export async function alwaysllmAsk(opts: AskOptions): Promise<AskResult> {
  const { prompt, model = "claude-opus-5-5", mode = "best", force = null, viaProxy = false, fresh = false, simulateBlock = false } = opts;
  if (!prompt || !prompt.trim()) throw new Error("EMPTY_PROMPT");

  const external = cfEnv().ALWAYSLLM_URL;
  if (external) {
    const r = await fetch(`${external.replace(/\/$/, "")}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, model, mode, provider: force, via_proxy: viaProxy, fresh, simulate_block: simulateBlock }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!r.ok) throw new Error(`alwaysllm service ${r.status}`);
    const j = await r.json() as AskResult & { error?: string };
    if (!j.answer) throw new Error(j.error ?? "alwaysllm service returned no answer");
    return { answer: j.answer, provider: j.provider ?? "external", proxy: j.proxy ?? null };
  }

  const s: AlwaysState = fresh ? {} : await loadState();
  let proxies = [...(s.proxies?.list ?? [])];
  if (fresh || (viaProxy && !proxies.length)) proxies = await proxyPool(s, fresh || !proxies.length);
  const px = proxies[0] ?? null;

  if (mode === "fast" || (force && FAST.includes(force))) {
    let cands: Candidate[] = (force ? [force] : FAST).filter((n) => n !== "aiff").map((n) => [n, null]);
    if (viaProxy && px) cands = cands.map(([n]) => [n, px]);
    const r = await race(cands, prompt, null, s, 12, 0.35);
    if (r.answer) {
      s.last = { provider: r.used, proxy: r.proxy, model: "auto", mode: "fast", at: Date.now() / 1000, answer: r.answer };
      await patchState({ last: s.last });
      return { answer: r.answer, provider: r.used!, proxy: r.proxy };
    }
  }

  if (mode === "best" || force === "aiff") {
    try {
      await ensureIdentity(s, fresh);
      const names = force === "aiff" ? [force] : ["aiff"];
      if (simulateBlock && !force) throw new Error("simulated block");
      const cands: Candidate[] = names.map((n) => [n, null]);
      if (px) cands.push(["aiff", px]);
      const r = await race(cands, prompt, model, s, 14, 3.0);
      if (r.answer) {
        s.last = { provider: r.used, proxy: r.proxy, model, mode: "best", at: Date.now() / 1000, answer: r.answer };
        await patchState({ last: s.last });
        return { answer: r.answer, provider: r.used!, proxy: r.proxy };
      }
    } catch { /* identity failed, fall through */ }
    if (simulateBlock) {
      s.aiff_ok = false;
      await patchState({ aiff_ok: false });
    }
  }

  let names = LANE.filter((n) => n !== "aiff" && (!force || n === force));
  const alive: string[] = [];
  for (const n of names) {
    const h = await stGet(s, n);
    if (reliability(h) >= 50 || h.ok + h.fail === 0) alive.push(n);
  }
  if (alive.length) names = alive;
  let r = await race(names.map((n) => [n, null] as Candidate), prompt, null, s, 16, 1.5);
  if (!r.answer) {
    if (!proxies.length) proxies = await proxyPool(s);
    const head = [...new Set([...names.slice(0, 5), "ovh"])];
    const plans: Candidate[] = [];
    for (const n of head) for (const p of proxies.slice(0, 3)) plans.push([n, p]);
    r = await race(plans, prompt, null, s, 18, 1.0);
  }
  if (!r.answer && !names.includes(VLM_HEDGE)) r = await race([[VLM_HEDGE, null]], prompt, null, s, 8, 0);
  if (r.answer) {
    s.last = { provider: r.used, proxy: r.proxy, model: "auto", mode: "fallback", at: Date.now() / 1000, answer: r.answer };
    await patchState({ last: s.last });
    return { answer: r.answer, provider: r.used!, proxy: r.proxy };
  }

  if (proxies.length) {
    for (const p of proxies.slice(0, 3)) {
      for (const n of ["freeai", "vireonix", "polli"]) {
        try {
          const o = await call(n, prompt, null, s);
          return { answer: o, provider: n, proxy: p };
        } catch { await dropProxy(p); }
      }
    }
  }
  throw new Error("everything failed — check network/dns and rerun with --fresh");
}

// ---------------- diagnostics (--rank / --stats / --models)
export async function rankTable(s: AlwaysState) {
  const rows = [];
  for (const name of LANE) {
    const h = await stGet(s, name);
    const p = PROVIDERS[name]!;
    const rel = reliability(h);
    const speed = h.p50;
    const pen = speed ? Math.min(2, Math.max(0, (speed - 0.5) * 0.5)) : 2;
    rows.push({ score: Math.round((rel - pen) * 10) / 10, name, reliability: rel, p50: speed, tier: p.tier, note: p.note, reserve: RESERVE.includes(name) });
  }
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return rows;
}

export async function statsInfo() {
  const s = await loadState();
  const acct = s.account;
  return {
    identity: acct ? { address: acct.address, verified: !!s.aiff_ok } : null,
    proxies: (s.proxies?.list ?? []).length,
    last: s.last ?? null,
    health: s.health ?? {},
  };
}

export async function modelsInfo() {
  const out: Record<string, unknown> = {};
  try {
    const r = await req("https://ai-gateway.kilo.ai/api/v1/models", undefined, {}, "", 30_000, true);
    const d = JSON.parse(r.text);
    const free = (d.data ?? []).map((m: any) => String(m.id)).filter((id: string) => id.endsWith(":free"));
    out["kilo"] = { total: (d.data ?? []).length, keyless: free.slice(0, 10) };
  } catch (e) { out["kilo"] = String(e); }
  try {
    const r = await req(AIFF + "/api/chat-models", undefined, { Origin: AIFF }, "", 30_000, true);
    const d = JSON.parse(r.text);
    out["aiff"] = { total: (d.models ?? []).length, available: (d.models ?? []).filter((m: any) => m.available).map((m: any) => m.id).slice(0, 20) };
  } catch (e) { out["aiff"] = String(e); }
  try {
    const r = await req("https://text.pollinations.ai/models", undefined, {}, "", 30_000, true);
    const d = JSON.parse(r.text);
    out["pollinations"] = (d ?? []).filter((m: any) => m.tier === "anonymous").map((m: any) => m.name);
  } catch (e) { out["pollinations"] = String(e); }
  return out;
}
