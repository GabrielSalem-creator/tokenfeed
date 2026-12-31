import { describe, expect, it } from "vitest";
import { formatUsd, tokensFromUsd, usdFromTokens } from "@/lib/money";
import { INVITER_BONUS_TOKENS, REWARD_TOKENS_PER_AD, SIGNUP_BONUS_TOKENS } from "@/lib/rules";

describe("money display", () => {
  it("shows whole dollars for whole amounts", () => {
    expect(formatUsd(SIGNUP_BONUS_TOKENS)).toBe("$1");
    expect(formatUsd(50_000)).toBe("$5");
  });

  it("shows cents for partial amounts", () => {
    expect(formatUsd(INVITER_BONUS_TOKENS)).toBe("$5");
    expect(formatUsd(25_000)).toBe("$2.50");
    expect(formatUsd(3_000)).toBe("$0.30");
  });

  it("round-trips dollar adjustments into ledger units", () => {
    expect(tokensFromUsd(5)).toBe(50_000);
    expect(usdFromTokens(50_000)).toBe(5);
  });
});
