// Business rules for earning and spending tokens (10,000 = $1).
// Ad payout can be configured in Admin → Settings.
// Current: $1 per verified ad = 10_000 tokens.
export const REWARD_TOKENS_PER_AD = 10_000; // $1
export const SIGNUP_BONUS_TOKENS = 10_000; // $1
export const INVITER_BONUS_TOKENS = 50_000; // $5 to whoever invites
export const INVITED_BONUS_TOKENS = 25_000; // $2.50 to the friend who joins
/** An invite pays once the friend has verified this many videos (stops throwaway accounts). */
export const REFERRAL_MIN_VIDEOS = 2;
/** Most paid invites per person; a higher cap can be set in app settings (referral_max_paid). */
export const REFERRAL_MAX_PAID = 25;
export const MIN_WATCH_SECONDS = 60;
export const MIN_RESPONSE_CHARS = 60;
export const MIN_RESPONSE_WORDS = 10;
/** No daily cap on videos. Abuse is handled by proof-of-watch, one account per device and one view per video. */
export const DAILY_AD_LIMIT = 1_000_000;

/** Premium models unlock after inviting at least 5 people and watching at least 10 ads. */
export const PREMIUM_UNLOCK_INVITES = 5;
export const PREMIUM_UNLOCK_ADS = 10;

export function modelUnlockProgress(invitedCount: number, adsWatched: number) {
  const invites = Math.max(0, Math.floor(Number(invitedCount) || 0));
  const ads = Math.max(0, Math.floor(Number(adsWatched) || 0));
  return {
    invites,
    ads,
    requiredInvites: PREMIUM_UNLOCK_INVITES,
    requiredAds: PREMIUM_UNLOCK_ADS,
    unlocked: invites >= PREMIUM_UNLOCK_INVITES && ads >= PREMIUM_UNLOCK_ADS,
  };
}

export type ModelProvider = "lovable" | "opencode" | "alwaysllm" | "raycode" | "kimi";
type ModelDef = {
  gateway: string;
  /** Multiplier over measured prompt+completion tokens (1 = 1:1). */
  multiplier: number;
  label: string;
  desc: string;
  provider: ModelProvider;
  /** Free OpenCode model used when the hosted provider is not configured. */
  fallback?: string;
  context?: number;
  vision?: boolean;
  /** Shown as an "Uncensored" badge; set only for models the owner offers without extra filtering. */
  uncensored?: boolean;
  /** When true, the model is locked and requires >=5 invites and >=10 ads watched to unlock. */
  locked?: boolean;
};

// Your own OpenCode server (runs on Cloudflare). Models there are free to you.
export const OPENCODE_BASE_URL = "https://opencode-vps.gabriel-salem2008.workers.dev";
export const SITE_NAME = "Videotron";
export const SITE_URL = "https://videotron.dev";

export const MODELS = {
  "videotron-fast": { gateway: "google/gemini-3-flash-preview", fallback: "opencode/hy4-flash-free", multiplier: 2, label: "Fast", desc: "Quick answers, chat, extraction", provider: "lovable" },
  "videotron-lite": { gateway: "google/gemini-3.1-flash-lite", fallback: "opencode/flint-v1.1-free", multiplier: 1, label: "Lite", desc: "Cheapest, high-volume tasks", provider: "lovable" },
  "videotron-pro": { gateway: "google/gemini-3.1-pro-preview", fallback: "opencode/big-pickle", multiplier: 10, label: "Pro", desc: "Hard reasoning and code", provider: "lovable" },
  "videotron-gpt": { gateway: "gpt-6.3-astra", multiplier: 6, label: "GPT-6", desc: "OpenAI GPT-6.3 Astra", provider: "raycode", vision: true },
  "videotron-opus-5.6": { gateway: "claude-opus-5-5", fallback: "opencode/big-pickle", multiplier: 12, label: "Opus 5.6", desc: "Claude Opus via the alwaysllm keyless mesh", provider: "alwaysllm", locked: true },
  "videotron-claude-opus-5.6": { gateway: "claude-opus-5-5", fallback: "opencode/big-pickle", multiplier: 12, label: "Claude Opus 5.6", desc: "Claude Opus via the alwaysllm keyless mesh", provider: "alwaysllm", locked: true },
  "videotron-gpt-6.3-astra": { gateway: "gpt-6.3-astra", multiplier: 6, label: "GPT-6.3 Astra (alias)", desc: "Same model as gpt-6.3-astra", provider: "raycode", vision: true, locked: true },
  "videotron-gemini-4-neon": { gateway: "gemini-4-neon", fallback: "opencode/big-pickle", multiplier: 1, label: "Gemini 4 Neon", desc: "Gemini 4 Neon via the alwaysllm keyless mesh", provider: "alwaysllm", locked: true },
  "videotron-carbon": { gateway: "gemini-4-carbon", fallback: "opencode/big-pickle", multiplier: 1, label: "Carbon", desc: "Carbon via the alwaysllm keyless mesh", provider: "alwaysllm", locked: true },
  "videotron-opus": { gateway: "anthropic/claude-opus-5-5", fallback: "opencode/big-pickle", multiplier: 12, label: "Opus", desc: "Anthropic Claude Opus 5.5", provider: "lovable" },
  "gpt-6.3-astra": { gateway: "gpt-6.3-astra", multiplier: 6, label: "GPT-6.3 Astra", desc: "Newest flagship GPT, reads images", provider: "raycode", vision: true, locked: true, context: 400000 },
  "gpt-6.2-astra": { gateway: "gpt-6.2-astra", multiplier: 6, label: "GPT-6.2 Astra", desc: "Flagship GPT, reads images", provider: "raycode", vision: true, locked: true, context: 400000 },
  "gpt-6-astra": { gateway: "gpt-6-astra", multiplier: 8, label: "GPT-6 Astra", desc: "Original GPT-6 flagship, reads images", provider: "raycode", vision: true, locked: true, context: 400000 },
  "gpt-6.2-sol": { gateway: "gpt-6.2-sol", multiplier: 2, label: "GPT-6.2 Sol", desc: "Strong all-rounder, reads images", provider: "raycode", vision: true, context: 400000 },
  "gpt-6.1-sol": { gateway: "gpt-6.1-sol", multiplier: 2, label: "GPT-6.1 Sol", desc: "Strong all-rounder, reads images", provider: "raycode", vision: true, context: 400000 },
  "gpt-6-sol": { gateway: "gpt-6-sol", multiplier: 2, label: "GPT-6 Sol", desc: "Strong all-rounder, reads images", provider: "raycode", vision: true, context: 400000 },
  "gpt-6.1-terra": { gateway: "gpt-6.1-terra", multiplier: 1, label: "GPT-6.1 Terra", desc: "Balanced speed and quality", provider: "raycode", vision: true, context: 400000 },
  "gpt-6-luna": { gateway: "gpt-6-luna", multiplier: 1, label: "GPT-6 Luna", desc: "Fastest and cheapest GPT-6", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.6-sol": { gateway: "gpt-5.6-sol", multiplier: 5, label: "GPT-5.6 Sol", desc: "High quality reasoning and code", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.6-terra": { gateway: "gpt-5.6-terra", multiplier: 2, label: "GPT-5.6 Terra", desc: "Balanced GPT-5.6", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.6-luna": { gateway: "gpt-5.6-luna", multiplier: 1, label: "GPT-5.6 Luna", desc: "Small, fast GPT-5.6", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.5": { gateway: "gpt-5.5", multiplier: 5, label: "GPT-5.5", desc: "Strong general model", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.4": { gateway: "gpt-5.4", multiplier: 2, label: "GPT-5.4", desc: "Reliable general model", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.4-mini": { gateway: "gpt-5.4-mini", multiplier: 1, label: "GPT-5.4 Mini", desc: "Cheap and quick", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.4-nano": { gateway: "gpt-5.4-nano", multiplier: 1, label: "GPT-5.4 Nano", desc: "Cheapest GPT, high volume", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.2": { gateway: "gpt-5.2", multiplier: 2, label: "GPT-5.2", desc: "Dependable general model", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.5-2026-04-23": { gateway: "gpt-5.5-2026-04-23", multiplier: 5, label: "GPT-5.5 (2026-04-23)", desc: "Pinned snapshot of GPT-5.5", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.4-2026-03-05": { gateway: "gpt-5.4-2026-03-05", multiplier: 2, label: "GPT-5.4 (2026-03-05)", desc: "Pinned snapshot of GPT-5.4", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.4-mini-2026-03-17": { gateway: "gpt-5.4-mini-2026-03-17", multiplier: 1, label: "GPT-5.4 Mini (2026-03-17)", desc: "Pinned snapshot of GPT-5.4 Mini", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.4-nano-2026-03-17": { gateway: "gpt-5.4-nano-2026-03-17", multiplier: 1, label: "GPT-5.4 Nano (2026-03-17)", desc: "Pinned snapshot of GPT-5.4 Nano", provider: "raycode", vision: true, context: 400000 },
  "gpt-5.2-2025-12-11": { gateway: "gpt-5.2-2025-12-11", multiplier: 2, label: "GPT-5.2 (2025-12-11)", desc: "Pinned snapshot of GPT-5.2", provider: "raycode", vision: true, context: 400000 },
  "kimi-k3.1-pro": { gateway: "kimi-k3.1-pro", multiplier: 3, label: "Kimi K3.1 Pro", desc: "Moonshot Kimi, strongest reasoning", provider: "kimi", uncensored: true, context: 128000 },
  "kimi-k3.2-flash": { gateway: "kimi-k3.2-flash", multiplier: 1, label: "Kimi K3.2 Flash", desc: "Moonshot Kimi, fast and cheap", provider: "kimi", uncensored: true, context: 128000 },
  "kimi": { gateway: "kimi", multiplier: 2, label: "Kimi (auto)", desc: "Pro first, falls back to Flash", provider: "kimi", uncensored: true, context: 128000 },
  "big-pickle": { gateway: "opencode/big-pickle", multiplier: 1, label: "Big Pickle", desc: "OpenCode all-round model", provider: "opencode" },
  "deepseek-v4.1-flash": { gateway: "opencode/deepseek-v4.1-flash-free", multiplier: 1, label: "DeepSeek V4.1 Flash", desc: "Fast DeepSeek, reads images", provider: "opencode", vision: true },
  "muse-ember-1.1": { gateway: "opencode/muse-ember-1.1-free", multiplier: 1, label: "Muse Ember 1.1", desc: "Meta Muse Ember, reads images", provider: "opencode", vision: true },
  "subq-savant-1.4": { gateway: "opencode/subq-savant-1.4-free", multiplier: 2, label: "SubQ Savant 1.4", desc: "Long-context reasoning", provider: "opencode" },
  "flint-1.1": { gateway: "opencode/flint-v1.1-free", multiplier: 1, label: "Flint 1.1", desc: "Quick text model", provider: "opencode" },
  "tidepool-alpha": { gateway: "opencode/tidepool-alpha-free", multiplier: 1, label: "Tidepool Alpha", desc: "Experimental preview model", provider: "opencode" },
  "hy4-flash": { gateway: "opencode/hy4-flash-free", multiplier: 1, label: "Hy4 Flash", desc: "Very fast text model", provider: "opencode" },
  "iceman": { gateway: "opencode/iceman-free", multiplier: 1, label: "Iceman", desc: "Coding-focused model", provider: "opencode" },
  "nemotron-3.5-super-vl": { gateway: "opencode/nemotron-3.5-super-vl-free", multiplier: 2, label: "Nemotron 3.5 Super VL", desc: "Vision + language", provider: "opencode", vision: true },
  "mimo-v2.6-flash": { gateway: "opencode/mimo-v2.6-flash-free", multiplier: 1, label: "MiMo-V2.6-Flash", desc: "Fast text model", provider: "opencode" },
  "nemotron-3.5-lightning": { gateway: "opencode/nemotron-3.5-lightning-free", multiplier: 1, label: "Nemotron 3.5 Lightning", desc: "Small and quick", provider: "opencode" },
} as const satisfies Record<string, ModelDef>;
export type ModelId = keyof typeof MODELS;

/** Legacy alias kept so old "tokenfeed-*" model IDs still work. */
export const MODEL_ALIASES: Record<string, ModelId> = {
  "tokenfeed-fast": "videotron-fast",
  "tokenfeed-lite": "videotron-lite",
  "tokenfeed-pro": "videotron-pro",
  "tokenfeed-gpt": "videotron-gpt",
};

export function resolveModelId(id: string): ModelId | null {
  const raw = String(id ?? "").trim();
  if (raw in MODELS) return raw as ModelId;
  return MODEL_ALIASES[raw] ?? null;
}

/** Rough token estimate used for reservation before the provider reports usage. */
export function estimateTokens(text: string): number {
  const chars = Math.max(0, String(text ?? "").length);
  // ~4 chars/token for English, lower for code/JSON; keep a small floor.
  return Math.max(1, Math.ceil(chars / 4));
}

export function estimatePromptTokens(messages: { role?: unknown; content?: unknown }[]): number {
  const text = messagesToPrompt(messages);
  return estimateTokens(text) + messages.length * 4;
}

/**
 * A model's multiplier is its list price in dollars per 1M tokens (input, output and reasoning billed the same).
 * We charge one fifth of it (PRICE_DISCOUNT): the same prompt, a fifth of the cost. 10,000 credit tokens = $1,
 * so 1M tokens at `multiplier` dollars is `tokens x multiplier / 100` credit tokens before the discount.
 */
export const PRICE_DISCOUNT = 5;
export const CREDIT_PRICE_DIVISOR = 100 * PRICE_DISCOUNT;

/** What a user pays per 1M tokens, in dollars (can be a fraction of a dollar). */
export function usdPerMillionTokens(model: ModelId): number {
  return Math.round((MODELS[model].multiplier / PRICE_DISCOUNT) * 100) / 100;
}

export function tokenCostForModel(model: ModelId, totalTokens: number): number {
  const m = MODELS[model].multiplier;
  return Math.max(1, Math.ceil((Math.max(0, totalTokens) * m) / CREDIT_PRICE_DIVISOR));
}

export type TokenUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  reasoning_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
};

/**
 * Billable size of a model reply. OpenCode reports hidden cache reads in
 * `total_tokens`; those are context reuse, not new tokens we should charge for.
 * Reasoning is generated output, so it counts. Hosted gateways only provide
 * prompt/completion and fall back cleanly to their reported total.
 */
/**
 * OpenCode runs an agent with its own hidden instructions and tools, and its
 * reported prompt_tokens include them (~2.7k tokens for "hi"). Users must pay
 * for what they sent, not for our scaffolding, so cap the billed input at the
 * size of the visible messages plus a small allowance.
 */
export function capHiddenPrompt(usage: TokenUsage, messages: { role?: unknown; content?: unknown }[]): TokenUsage {
  const reported = Math.max(0, Number(usage.prompt_tokens ?? 0));
  if (reported <= 0) return usage;
  const cap = estimatePromptTokens(messages) + 128;
  return { ...usage, prompt_tokens: Math.min(reported, cap), cache_read_tokens: 0 };
}

export function billableTokens(usage: TokenUsage): number {
  const input = Math.max(0, Number(usage.prompt_tokens ?? 0));
  const output = Math.max(0, Number(usage.completion_tokens ?? 0));
  const reasoning = Math.max(0, Number(usage.reasoning_tokens ?? 0));
  const measured = input + output + reasoning;
  if (measured > 0) return measured;
  return Math.max(0, Number(usage.total_tokens ?? 0));
}

export function reserveTokensForModel(
  model: ModelId,
  messages: { role?: unknown; content?: unknown }[],
  requestedMaxOutput?: number,
  provider: ModelProvider = "lovable",
): number {
  const prompt = estimatePromptTokens(messages);
  const outCap = Math.max(256, Math.min(16_000, Number(requestedMaxOutput) || 2048));
  // OpenCode injects its own system prompt and tool context. Reserve for it so
  // a short user message cannot under-reserve a real call. The unused portion
  // is refunded by recordUsage after the provider reports actual usage.
  const hiddenContext = provider === "opencode" ? 1024 : 512;
  return tokenCostForModel(model, prompt + outCap + hiddenContext);
}

/** Turns OpenAI-style chat messages into one prompt for the OpenCode server. */
export function messagesToPrompt(messages: { role?: unknown; content?: unknown }[]): string {
  const text = (c: unknown): string =>
    typeof c === "string" ? c
      : Array.isArray(c) ? c.map((p) => (p && typeof p === "object" && "text" in p ? String((p as { text: unknown }).text) : "")).join("\n")
      : "";
  if (messages.length === 1 && messages[0]?.role === "user") return text(messages[0].content);
  return messages.map((m) => `${String(m.role ?? "user").toUpperCase()}: ${text(m.content)}`).join("\n\n") + "\n\nASSISTANT:";
}

export function modelCost(id: string): number | null {
  const resolved = resolveModelId(id);
  return resolved ? MODELS[resolved].multiplier : null;
}

// Countries where TikTok is blocked: show X posts there instead.
export const TIKTOK_BLOCKED = ["IN", "AF", "IR", "KP", "JO", "SO", "UZ", "KG", "NP"];

export function parseAdUrl(url: string): { platform: "tiktok" | "twitter" | "youtube"; id: string } | null {
  const tt = url.match(/tiktok\.com\/(?:@[^/]+\/video|player\/v1|embed\/v2)\/(\d{8,})/);
  if (tt) return { platform: "tiktok", id: tt[1]! };
  const tw = url.match(/(?:twitter|x)\.com\/[^/]+\/status\/(\d{8,})/);
  if (tw) return { platform: "twitter", id: tw[1]! };
  const yt =
    url.match(/youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/) ||
    url.match(/[?&]v=([A-Za-z0-9_-]{11})/) ||
    url.match(/youtu\.be\/([A-Za-z0-9_-]{11})/);
  if (yt) return { platform: "youtube", id: yt[1]! };
  return null;
}

const JUNK_SUMMARY = /(give me|send me|pay me|my (tokens|credits|money|cash|balance)|where (is|are) my|idk\b|i don'?t know|no clue|lorem ipsum|test test)/i;

export function looksHumanTyped(text: string, typedChars: number) {
  const t = text.trim();
  if (t.length < MIN_RESPONSE_CHARS) return `Write at least ${MIN_RESPONSE_CHARS} characters about the ad.`;
  if (typedChars < t.length * 0.6) return "Please type your answer yourself (pasting doesn't count).";
  const letters = t.toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, "");
  if (new Set(letters).size < 8) return "That doesn't look like a real answer.";
  if (/(.)\1{4,}/.test(t)) return "That looks like keyboard mashing.";
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < MIN_RESPONSE_WORDS) return `Use at least ${MIN_RESPONSE_WORDS} words about the ad.`;
  if (new Set(words).size < words.length * 0.5) return "Too many repeated words.";
  const vowels = (letters.match(/[aeiouy]/g) ?? []).length;
  if (letters.length > 0 && (vowels / letters.length < 0.2 || vowels / letters.length > 0.7)) return "That doesn't look like real words.";
  if (JUNK_SUMMARY.test(t)) return "Write about the ad, not about your balance or filler.";
  return null;
}

/** Strict LLM verdict parser. Anything ambiguous fails closed (no payment). */
export function parseGraderVerdict(raw: string): { pass: boolean; reason?: string } {
  const text = String(raw ?? "").trim();
  if (!text) return { pass: false, reason: "We couldn't verify your answer. Try again." };
  const json = text.match(/\{[\s\S]*\}/);
  if (json) {
    try {
      const obj = JSON.parse(json[0]) as { pass?: unknown; ok?: unknown; reason?: unknown };
      const pass = typeof obj.pass === "boolean" ? obj.pass : typeof obj.ok === "boolean" ? obj.ok : null;
      if (pass !== null) {
        return pass
          ? { pass: true }
          : { pass: false, reason: String(obj.reason ?? "").replace(/[*_`]/g, "").trim().slice(0, 180) || "Write a real, on-topic sentence about this ad." };
      }
    } catch { /* fall through to line parser */ }
  }
  const line = text.match(/^\s*(PASS|FAIL)\b[:\s-]*(.*)/i);
  if (!line) return { pass: false, reason: "We couldn't verify your answer. Try again." };
  if (line[1]!.toUpperCase() === "PASS") return { pass: true };
  return { pass: false, reason: String(line[2] ?? "").replace(/[*_`]/g, "").trim().slice(0, 180) || "Write a real, on-topic sentence about this ad." };
}

export const TECH_HASHTAGS = [
  "elevenlabs", "lovable", "openai", "chatgpt", "claude", "anthropic", "gemini", "cursor", "vercel",
  "supabase", "notion", "figma", "canva", "perplexity", "midjourney", "runway", "replit", "github",
  "stripe", "framer", "aitools", "buildinpublic", "indiehackers", "nocode", "devtools",
];

export const SPONSOR_EVERY_OPTIONS = [1, 2, 3, 5, 8, 10] as const;

/** Inserts one sponsored ad after every `everyN` organic ads, cycling through sponsors. */
export function interleave<T>(organic: T[], sponsored: T[], everyN: number): T[] {
  if (!sponsored.length) return organic;
  if (!organic.length) return [...sponsored];
  const n = Math.max(1, Math.floor(everyN));
  const out: T[] = [];
  let s = 0;
  organic.forEach((a, i) => {
    out.push(a);
    if ((i + 1) % n === 0 && s < sponsored.length) out.push(sponsored[s++]!);
  });
  return out;
}
