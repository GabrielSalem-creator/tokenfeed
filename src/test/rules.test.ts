import { describe, it, expect } from "vitest";
import { REWARD_TOKENS_PER_AD, MIN_WATCH_SECONDS, MIN_RESPONSE_CHARS, MIN_RESPONSE_WORDS, DAILY_AD_LIMIT, modelUnlockProgress, parseAdUrl, looksHumanTyped, parseGraderVerdict, interleave } from "@/lib/rules";

const good = "This product generates fast video clips from text prompts easily";

describe("earning rules", () => {
  it("pays a conservative 2,500 tokens ($0.25) per ad", () => expect(REWARD_TOKENS_PER_AD).toBe(2_500));
  it("requires 60 seconds of watching", () => expect(MIN_WATCH_SECONDS).toBe(60));
  it("requires 60 typed characters", () => expect(MIN_RESPONSE_CHARS).toBe(60));
  it("requires 10 words", () => expect(MIN_RESPONSE_WORDS).toBe(10));
  it("caps at 50 ads per day", () => expect(DAILY_AD_LIMIT).toBe(50));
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
    expect(reserve).toBeGreaterThanOrEqual(3000);
  });
});
