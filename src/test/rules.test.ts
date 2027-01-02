import { describe, it, expect } from "vitest";
import { tokenCostForModel, usdPerMillionTokens } from "@/lib/rules";
import { REWARD_TOKENS_PER_AD, MIN_WATCH_SECONDS, MIN_RESPONSE_CHARS, MIN_RESPONSE_WORDS, DAILY_AD_LIMIT, modelUnlockProgress, parseAdUrl, looksHumanTyped, parseGraderVerdict, interleave } from "@/lib/rules";

const good = "This product generates fast video clips from text prompts easily";

describe("earning rules", () => {
  it("pays 10,000 tokens ($1) per ad", () => expect(REWARD_TOKENS_PER_AD).toBe(10_000));
  it("requires 60 seconds of watching", () => expect(MIN_WATCH_SECONDS).toBe(60));
  it("requires 60 typed characters", () => expect(MIN_RESPONSE_CHARS).toBe(60));
  it("requires 10 words", () => expect(MIN_RESPONSE_WORDS).toBe(10));
  it("has no practical daily cap", () => expect(DAILY_AD_LIMIT).toBeGreaterThanOrEqual(100_000));
  it("accepts a typed answer", () => expect(looksHumanTyped(good, good.length)).toBeNull());
  it("rejects pasted answers", () => expect(looksHumanTyped(good, 3)).not.toBeNull());
  it("rejects keyboard mashing", () => { const t = "asdfghjkl qwrtyp zxcvbnm sdfghj kkkkkkk lkjhgf"; expect(looksHumanTyped(t, t.length)).not.toBeNull(); });
  it("rejects repeated words", () => { const t = "good good good good good good good good good"; expect(looksHumanTyped(t, t.length)).not.toBeNull(); });
  it("rejects demands for tokens", () => { const t = "give me my tokens right now please stop wasting my time"; expect(looksHumanTyped(t, t.length)).not.toBeNull(); });
  it("rejects short filler", () => { const t = "idk bro"; expect(looksHumanTyped(t, t.length)).not.toBeNull(); });
});

describe("premium model unlock", () => {
  it("requires both 5 invites and 10 watched ads", () => {
    expect(modelUnlockProgress(5, 9).unlocked).toBe(false);
    expect(modelUnlockProgress(4, 10).unlocked).toBe(false);
    expect(modelUnlockProgress(5, 10).unlocked).toBe(true);
    expect(modelUnlockProgress(8, 20).unlocked).toBe(true);
  });
});

describe("strict grader verdicts", () => {
  it("accepts explicit JSON pass", () => expect(parseGraderVerdict('{"pass": true}').pass).toBe(true));
  it("accepts explicit PASS line", () => expect(parseGraderVerdict("PASS").pass).toBe(true));
  it("rejects explicit fail with a reason", () => expect(parseGraderVerdict('{"pass": false, "reason": "Off topic"}')).toEqual({ pass: false, reason: "Off topic" }));
  it("fails closed on empty or ambiguous output", () => {
    expect(parseGraderVerdict("").pass).toBe(false);
    expect(parseGraderVerdict("I think this might be okay").pass).toBe(false);
  });
});

describe("ad links", () => {
  it("parses TikTok and X links", () => {
    expect(parseAdUrl("https://www.tiktok.com/@elevenlabs/video/7502027829299645718")).toEqual({ platform: "tiktok", id: "7502027829299645718" });
    expect(parseAdUrl("https://x.com/ElevenLabs/status/2120217467100541396?s=20")).toEqual({ platform: "twitter", id: "2120217467100541396" });
  });
});

describe("sponsored frequency", () => {
  it("shows a sponsored ad after every 3 videos", () => {
    expect(interleave(["a", "b", "c", "d", "e", "f"], ["S"], 3)).toEqual(["a", "b", "c", "S", "d", "e", "f"]);
  });
  it("every 1 means after each video", () => {
    expect(interleave(["a", "b"], ["S1", "S2"], 1)).toEqual(["a", "S1", "b", "S2"]);
  });
});

import { MODELS, billableTokens, messagesToPrompt, reserveTokensForModel } from "@/lib/rules";
describe("models", () => {
  it("offers all 11 OpenCode models", () => {
    const names = Object.values(MODELS).filter((m) => m.provider === "opencode").map((m) => m.label);
    expect(names).toEqual(["Big Pickle", "DeepSeek V4.1 Flash", "Muse Ember 1.1", "SubQ Savant 1.4", "Flint 1.1", "Tidepool Alpha", "Hy4 Flash", "Iceman", "Nemotron 3.5 Super VL", "MiMo-V2.6-Flash", "Nemotron 3.5 Lightning"]);
  });
  it("sends a single user message as-is", () => expect(messagesToPrompt([{ role: "user", content: "hi" }])).toBe("hi"));
  it("flattens a conversation", () => expect(messagesToPrompt([{ role: "system", content: "be brief" }, { role: "user", content: "hi" }])).toBe("SYSTEM: be brief\n\nUSER: hi\n\nASSISTANT:"));
});

describe("token metering", () => {
  it("bills input, output and reasoning but not reused cache", () => {
    expect(billableTokens({
      prompt_tokens: 2677,
      completion_tokens: 18,
      reasoning_tokens: 28,
      total_tokens: 6819,
      cache_read_tokens: 4096,
    })).toBe(2723);
  });
  it("falls back to reported total for hosted gateways", () => {
    expect(billableTokens({ total_tokens: 42 })).toBe(42);
  });
  it("reserves for OpenCode hidden context", () => {
    const reserve = reserveTokensForModel("big-pickle", [{ role: "user", content: "how are you" }], 2048, "opencode");
    const hosted = reserveTokensForModel("big-pickle", [{ role: "user", content: "how are you" }], 2048, "lovable");
    expect(reserve).toBeGreaterThan(hosted);
    expect(reserve).toBeGreaterThanOrEqual(5);
  });
});

import { resolveModelId } from "@/lib/rules";
import { raycodeBody, meterSse } from "@/lib/api/raycode.server";
describe("raycode models", () => {
  const ids = ["gpt-6.3-astra","gpt-6.2-astra","gpt-6.2-sol","gpt-6.1-sol","gpt-6.1-terra","gpt-6-astra","gpt-6-sol","gpt-6-luna","gpt-5.6-luna","gpt-5.6-sol","gpt-5.6-terra","gpt-5.5","gpt-5.4","gpt-5.4-mini","gpt-5.4-nano","gpt-5.2","gpt-5.5-2026-04-23","gpt-5.4-2026-03-05","gpt-5.4-mini-2026-03-17","gpt-5.4-nano-2026-03-17","gpt-5.2-2025-12-11"];
  it("registers every requested model on the raycode provider", () => {
    for (const id of ids) {
      const m = (MODELS as any)[id];
      expect(m, id).toBeTruthy();
      expect(m.provider).toBe("raycode");
      expect(m.gateway).toBe(id);
      expect(m.multiplier).toBeGreaterThanOrEqual(1);
    }
  });
  it("lists dated snapshot ids as their own models", () => {
    expect(resolveModelId("gpt-5.5-2026-04-23")).toBe("gpt-5.5-2026-04-23");
    expect(resolveModelId("gpt-5.2-2025-12-11")).toBe("gpt-5.2-2025-12-11");
  });
  it("sends max_completion_tokens, never max_tokens", () => {
    const b = raycodeBody("gpt-5.4", [{ role: "user", content: "hi" }], { maxTokens: 100, stream: true });
    expect(b["max_completion_tokens"]).toBe(100);
    expect("max_tokens" in b).toBe(false);
    expect(b["stream_options"]).toEqual({ include_usage: true });
  });
  it("meters a stream: forwards bytes and reports usage", async () => {
    const enc = new TextEncoder();
    const chunks = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n',
      "data: [DONE]\n\n",
    ];
    const src = new ReadableStream<Uint8Array>({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } });
    let got: any = "unset"; let saw = false;
    const out = meterSse(src, (u, s) => { got = u; saw = s; });
    const text = await new Response(out).text();
    expect(text).toBe(chunks.join(""));
    expect(got).toEqual({ prompt_tokens: 5, completion_tokens: 2 });
    expect(saw).toBe(true);
  });
});

import { capHiddenPrompt } from "@/lib/rules";
describe("OpenCode hidden prompt", () => {
  it("does not bill users for the agent's hidden instructions", () => {
    const usage = { prompt_tokens: 2677, completion_tokens: 18, reasoning_tokens: 28, cache_read_tokens: 4096 };
    const capped = capHiddenPrompt(usage, [{ role: "user", content: "hi" }]);
    expect(billableTokens(capped)).toBeLessThan(250);
    expect(billableTokens(usage)).toBe(2723);
  });
  it("leaves honest small prompts alone", () => {
    const u = { prompt_tokens: 10, completion_tokens: 5 };
    expect(billableTokens(capHiddenPrompt(u, [{ role: "user", content: "x".repeat(400) }]))).toBe(15);
  });
});

import { parseShortsFeed } from "@/lib/api/ytsync.server";
describe("youtube shorts feed", () => {
  it("parses entries into ads", () => {
    const xml = `<feed><entry><yt:videoId>dQw4w9WgXcQ</yt:videoId><title>Cool &amp; new</title><author><name>NVIDIA</name></author></entry><entry><title>no id</title></entry></feed>`;
    const ads = parseShortsFeed(xml, "X");
    expect(ads).toHaveLength(1);
    expect(ads[0]).toMatchObject({ platform: "youtube", embed_id: "dQw4w9WgXcQ", company: "NVIDIA", description: "Cool & new" });
  });
});

import { expVariant, EXPERIMENTS } from "@/lib/experiments";
describe("experiment assignment", () => {
  it("is stable per user and experiment", () => {
    expect(expVariant("user-1", "invite_pop")).toBe(expVariant("user-1", "invite_pop"));
  });
  it("splits users roughly evenly across variants", () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 3000; i++) { const v = expVariant("u" + i, "invite_pop"); counts[v] = (counts[v] ?? 0) + 1; }
    for (const v of EXPERIMENTS.invite_pop.variants) expect(counts[v]).toBeGreaterThan(850);
  });
});

describe("prices", () => {
  it("charges one fifth of list price: 1M tokens at 5x list costs what 1M tokens at 1x list used to", () => {
    expect(tokenCostForModel("gpt-5.5", 1_000_000)).toBe(10_000);      // list $5/1M -> $1 charged
    expect(usdPerMillionTokens("gpt-5.5")).toBe(1);
    expect(usdPerMillionTokens("gpt-5.4-mini")).toBe(0.2);
  });
});
