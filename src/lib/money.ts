/**
 * User-facing money display. The ledger stays in atomic token units internally;
 * this module is the only place where those units are presented as dollars.
 * 10,000 units = $1, so a verified ad is $0.25, an invite is $2.50, signup is $1.
 */
export const TOKENS_PER_DOLLAR = 10_000;

export function usdFromTokens(tokens: number): number {
  return (Number(tokens) || 0) / TOKENS_PER_DOLLAR;
}

export function tokensFromUsd(dollars: number): number {
  return Math.round((Number(dollars) || 0) * TOKENS_PER_DOLLAR);
}

export function formatUsd(tokens: number): string {
  const value = usdFromTokens(tokens);
  const fractionDigits = Number.isInteger(value) ? 0 : 2;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}
