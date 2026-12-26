import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { db } from "@/lib/api/cf.server";

const auth = () => import("./auth.server");

const eventSchema = z.object({
  kind: z.string().regex(/^[a-z0-9_]{2,40}$/),
  path: z.string().max(120).optional(),
  props: z.record(z.string(), z.union([z.string().max(300), z.number(), z.boolean(), z.null()])).optional(),
});

/**
 * Behaviour tracking intake. Open to anonymous visitors (landing → sign-in funnel) and links to the
 * account when a session cookie is present. Never throws: analytics must not break the app.
 */
export const trackEvents = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({
      anonId: z.string().min(8).max(64),
      events: z.array(eventSchema).min(1).max(25),
      attribution: z.object({
        referrer: z.string().max(300).optional(), landing: z.string().max(200).optional(),
        utm_source: z.string().max(80).optional(), utm_medium: z.string().max(80).optional(), utm_campaign: z.string().max(80).optional(),
      }).optional(),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    try {
      const a = await auth();
      const [meta, session] = await Promise.all([a.requestMeta(), a.currentSession().catch(() => null)]);
      await db("track", { anonId: data.anonId, userId: session?.user.id ?? null, events: data.events, attribution: data.attribution, ua: meta.ua, country: meta.country });
    } catch (e) {
      console.error("track failed", e);
    }
    return { ok: true };
  });
