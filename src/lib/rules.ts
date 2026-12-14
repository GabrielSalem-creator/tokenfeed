// Business rules for earning and spending tokens.
export const REWARD_PER_AD = 1000;
export const MIN_WATCH_SECONDS = 60;
export const MIN_RESPONSE_CHARS = 40;
export const DAILY_AD_LIMIT = 50;

export type ModelProvider = "lovable" | "opencode";
type ModelDef = { gateway: string; cost: number; label: string; desc: string; provider: ModelProvider };

// Your own OpenCode server (runs on Cloudflare). Models there are free to you.
export const OPENCODE_BASE_URL = "https://opencode-vps.gabriel-salem2008.workers.dev";

export const MODELS = {
  "tokenfeed-fast": { gateway: "google/gemini-3-flash-preview", cost: 2, label: "Fast", desc: "Quick answers, chat, extraction", provider: "lovable" },
  "tokenfeed-lite": { gateway: "google/gemini-3.1-flash-lite", cost: 1, label: "Lite", desc: "Cheapest, high-volume tasks", provider: "lovable" },
  "tokenfeed-pro": { gateway: "google/gemini-3.1-pro-preview", cost: 10, label: "Pro", desc: "Hard reasoning and code", provider: "lovable" },
  "tokenfeed-gpt": { gateway: "openai/gpt-5.4-mini", cost: 8, label: "GPT", desc: "OpenAI GPT-5.4 mini", provider: "lovable" },
  "big-pickle": { gateway: "opencode/big-pickle", cost: 1, label: "Big Pickle", desc: "OpenCode's own all-round model", provider: "opencode" },
  "deepseek-v4.1-flash": { gateway: "opencode/deepseek-v4.1-flash-free", cost: 1, label: "DeepSeek V4.1 Flash", desc: "Fast DeepSeek, reads images", provider: "opencode" },
  "muse-ember-1.1": { gateway: "opencode/muse-ember-1.1-free", cost: 1, label: "Muse Ember 1.1", desc: "Meta Muse Ember, reads images", provider: "opencode" },
  "subq-savant-1.4": { gateway: "opencode/subq-savant-1.4-free", cost: 1, label: "SubQ Savant 1.4", desc: "Long-context reasoning", provider: "opencode" },
  "flint-1.1": { gateway: "opencode/flint-v1.1-free", cost: 1, label: "Flint 1.1", desc: "Recursive Flint, quick text", provider: "opencode" },
  "tidepool-alpha": { gateway: "opencode/tidepool-alpha-free", cost: 1, label: "Tidepool Alpha", desc: "Experimental preview model", provider: "opencode" },
  "hy4-flash": { gateway: "opencode/hy4-flash-free", cost: 1, label: "Hy4 flash", desc: "Tencent Hy4, very fast", provider: "opencode" },
  "iceman": { gateway: "opencode/iceman-free", cost: 1, label: "Iceman", desc: "Experimental coding model", provider: "opencode" },
  "nemotron-3.5-super-vl": { gateway: "opencode/nemotron-3.5-super-vl-free", cost: 1, label: "Nemotron 3.5 Super VL", desc: "NVIDIA vision + language", provider: "opencode" },
  "mimo-v2.6-flash": { gateway: "opencode/mimo-v2.6-flash-free", cost: 1, label: "MiMo-V2.6-Flash", desc: "Xiaomi MiMo, fast", provider: "opencode" },
  "nemotron-3.5-lightning": { gateway: "opencode/nemotron-3.5-lightning-free", cost: 1, label: "Nemotron 3.5 Lightning", desc: "NVIDIA small and quick", provider: "opencode" },
} as const satisfies Record<string, ModelDef>;
export type ModelId = keyof typeof MODELS;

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
  return id in MODELS ? MODELS[id as ModelId].cost : null;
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

export function looksHumanTyped(text: string, typedChars: number) {
  const t = text.trim();
  if (t.length < MIN_RESPONSE_CHARS) return "Write at least 40 characters.";
  if (typedChars < t.length * 0.6) return "Please type your answer yourself (pasting doesn't count).";
  const letters = t.toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, "");
  if (new Set(letters).size < 8) return "That doesn't look like a real answer.";
  if (/(.)\1{4,}/.test(t)) return "That looks like keyboard mashing.";
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < 6) return "Use at least 6 words.";
  if (new Set(words).size < words.length * 0.5) return "Too many repeated words.";
  const vowels = (letters.match(/[aeiouy]/g) ?? []).length;
  if (letters.length > 0 && (vowels / letters.length < 0.2 || vowels / letters.length > 0.7)) return "That doesn't look like real words.";
  return null;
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
