import { createServerFn } from "@tanstack/react-start";
import { db } from "@/lib/api/cf.server";

export type PublicStats = { users: number; adsVerified: number; creditTokens: number; apiCalls: number; since: string | null };

/** Aggregate public numbers for the landing page. Never throws; returns null if unavailable. */
export const getPublicStats = createServerFn({ method: "GET" }).handler(async (): Promise<PublicStats | null> => {
  try { return await db<PublicStats>("publicStats"); } catch { return null; }
});
