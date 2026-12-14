import { cfEnv, db } from "./cf.server";

type XUser = { id: string; username: string; name: string };
type XPost = { id: string; text: string; author_id?: string; created_at?: string };
type XResponse = {
  data?: XPost[];
  includes?: { users?: XUser[] };
  errors?: { detail?: string; title?: string }[];
  title?: string;
  detail?: string;
};

/**
 * Pulls recent posts for tech hashtags from the X API and stores them as ad
 * candidates. The feed falls back to these when TikTok is unavailable.
 */
export async function syncHashtags(tags: string[]): Promise<{ added: number; errors: string[] }> {
  const token = cfEnv().TWITTER_BEARER_TOKEN;
  if (!token) return { added: 0, errors: ["TWITTER_BEARER_TOKEN is not set"] };
  const clean = tags
    .map((t) => t.replace(/^#/, "").replace(/[^A-Za-z0-9_]/g, ""))
    .filter((t) => t.length >= 2)
    .slice(0, 10);
  if (!clean.length) return { added: 0, errors: ["No valid hashtags"] };

  const query = `(${clean.map((t) => `#${t}`).join(" OR ")}) -is:retweet`;
  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.searchParams.set("query", query.slice(0, 500));
  url.searchParams.set("max_results", "50");
  url.searchParams.set("tweet.fields", "created_at,author_id,lang");
  url.searchParams.set("expansions", "author_id");
  url.searchParams.set("user.fields", "username,name");

  const errors: string[] = [];
  let body: XResponse | null = null;
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const text = await r.text();
    if (!r.ok) {
      errors.push(`X API ${r.status}: ${text.slice(0, 300)}`);
      return { added: 0, errors };
    }
    body = JSON.parse(text) as XResponse;
  } catch (e) {
    return { added: 0, errors: [e instanceof Error ? e.message : "X request failed"] };
  }

  const users = new Map((body.includes?.users ?? []).map((u) => [u.id, u]));
  const ads = (body.data ?? [])
    .filter((p) => p.author_id && users.has(p.author_id))
    .map((p) => {
      const u = users.get(p.author_id!)!;
      return {
        platform: "twitter",
        embed_id: p.id,
        company: u.name || u.username,
        description: p.text.replace(/https:\/\/t\.co\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 400),
        click_url: `https://x.com/${u.username}/status/${p.id}`,
        source: "x",
      };
    });

  if (!ads.length) return { added: 0, errors };
  const r = await db<{ added: number }>("syncAds", { ads, markSync: true });
  return { added: r?.added ?? 0, errors };
}
