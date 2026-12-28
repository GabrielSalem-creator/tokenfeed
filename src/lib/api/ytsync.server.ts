import { cfEnv, db } from "./cf.server";

/**
 * Pulls the newest YouTube Shorts from tech channels using YouTube's public
 * per-channel RSS feeds (no API key, no scraping of search pages). Shorts
 * playlists are "UUSH" + the channel id without its "UC" prefix, so every
 * entry is a short vertical clip that fits the player and the 60s timer.
 */
export const TECH_CHANNELS: { id: string; name: string }[] = [
  { id: "UCL-g3eGJi1omSDSz48AML-g", name: "NVIDIA" },
  { id: "UCG7J20LhUeLl6y_Emi7OJrA", name: "MKBHD" },
  { id: "UCVGOyzms_XJNk_DHqrffXCw", name: "Microsoft" },
  { id: "UCYFQ33UIPERYx8-ZHucZbDA", name: "Apple" },
  { id: "UCDCIVTeg-_V-xmFV8kAkblg", name: "Sony" },
  { id: "UCcr9tciZbuvJrEVAgIXCp8Q", name: "Meta" },
  { id: "UCdBK94H6oZT2Q7l0-b0xmMg", name: "Linus Tech Tips" },
  { id: "UCXuqSBlHAE6Xw-yeJA0Tunw", name: "TechLinked" },
  { id: "UCRhADYLTpsb0JA-uaLWovGw", name: "CNET" },
  { id: "UCKisVvy9vIminfbj0Pbw_hQ", name: "Android Authority" },
  { id: "UCzIO0iX4yKW2P4NkmmKq1PA", name: "9to5Mac" },
];

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export function parseShortsFeed(xml: string, fallbackName: string) {
  const out: { platform: string; embed_id: string; company: string; description: string; click_url: string; source: string }[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1] ?? "";
    const id = /<yt:videoId>([\w-]{11})<\/yt:videoId>/.exec(e)?.[1];
    if (!id) continue;
    const title = decode(/<title>([\s\S]*?)<\/title>/.exec(e)?.[1] ?? "").trim();
    const author = decode(/<author>\s*<name>([\s\S]*?)<\/name>/.exec(e)?.[1] ?? fallbackName).trim();
    out.push({ platform: "youtube", embed_id: id, company: author || fallbackName, description: title.slice(0, 300), click_url: `https://www.youtube.com/shorts/${id}`, source: "yt-rss" });
  }
  return out;
}

export async function syncYouTubeShorts(extraChannelIds: string[] = []): Promise<{ added: number; seen: number; errors: string[] }> {
  const channels = [...TECH_CHANNELS, ...extraChannelIds.filter((c) => /^UC[\w-]{22}$/.test(c)).map((id) => ({ id, name: "YouTube" }))];
  const errors: string[] = [];
  const results = await Promise.all(channels.map(async (c) => {
    try {
      const r = await fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH${c.id.slice(2)}`, { headers: { "user-agent": "Mozilla/5.0 (compatible; VideotronFeed/1.0)" } });
      if (!r.ok) { errors.push(`${c.name}: HTTP ${r.status}`); return []; }
      return parseShortsFeed(await r.text(), c.name);
    } catch (e) { errors.push(`${c.name}: ${e instanceof Error ? e.message : "failed"}`); return []; }
  }));
  const ads = results.flat();
  if (!ads.length) return { added: 0, seen: 0, errors };
  const r = await db<{ added: number }>("syncAds", { ads });
  return { added: r?.added ?? 0, seen: ads.length, errors };
}

/** Throttled helper used by the feed: at most one sync per 15 minutes across the whole site. */
export async function maybeSyncYouTubeShorts(): Promise<number> {
  const kv = cfEnv().CACHE;
  try {
    if (kv && (await kv.get("yt_sync_at"))) return 0;
    if (kv) await kv.put("yt_sync_at", String(Date.now()), { expirationTtl: 15 * 60 });
    return (await syncYouTubeShorts()).added;
  } catch (e) { console.error("yt sync failed", e); return 0; }
}
