/**
 * Growth experiments. Every user is assigned one variant per experiment, stably
 * (hash of userId + experiment), with no stored state. Exposure and outcomes are
 * recorded as events so the admin Experiments card can compare variants.
 */
export type ExperimentKey = "invite_pop" | "low_balance";

export const EXPERIMENTS: Record<ExperimentKey, { variants: readonly string[]; what: string }> = {
  invite_pop: {
    variants: ["control", "plain", "timed"],
    what: "Popup after a user's first paid video asking them to invite friends. control = no popup, plain = standard offer, timed = real 24h double-bonus the server honors.",
  },
  low_balance: {
    variants: ["control", "watch_cta", "chat_cta"],
    what: "Popup when balance runs low. control = nothing, watch_cta = 'watch 2 videos', chat_cta = 'keep your chat going'.",
  },
};

export const BOOST_HOURS = 24;

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export function expVariant(userId: string, exp: ExperimentKey): string {
  const v = EXPERIMENTS[exp].variants;
  return v[fnv1a(`${exp}:${userId}`) % v.length]!;
}
