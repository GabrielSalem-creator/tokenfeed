import { db } from "@/lib/api/cf.server";

/** Fire-and-forget server-side milestone event (claim failures, locked-model attempts, ...). Never throws. */
export function trackServer(userId: string | null | undefined, kind: string, props?: Record<string, string | number | boolean | null>, path?: string) {
  if (!userId) return Promise.resolve();
  return db("track", { userId, ua: "server", events: [{ kind, path, props }] }).catch((e) => { console.error("trackServer", kind, e); });
}
