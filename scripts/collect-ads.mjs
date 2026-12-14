// Collects real product videos from tech-company TikTok / YouTube channels.
// Writes db-worker/src/seed.js. Run: node scripts/collect-ads.mjs
import { writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const COMPANIES = [
  { company: "ElevenLabs", tiktok: "elevenlabs", yt: "@elevenlabs", site: "https://elevenlabs.io" },
  { company: "Lovable", tiktok: "lovable", yt: "@lovable_dev", site: "https://lovable.dev" },
  { company: "OpenAI", tiktok: "openai", yt: "@OpenAI", site: "https://openai.com" },
  { company: "Anthropic", tiktok: "anthropic", yt: "@anthropic-ai", site: "https://anthropic.com" },
  { company: "Notion", tiktok: "notion", yt: "@notion", site: "https://notion.so" },
  { company: "Canva", tiktok: "canva", yt: "@canva", site: "https://canva.com" },
  { company: "Figma", tiktok: "figma", yt: "@Figma", site: "https://figma.com" },
  { company: "Cursor", tiktok: "cursor", yt: "@cursor_ai", site: "https://cursor.com" },
  { company: "Vercel", tiktok: "vercel", yt: "@VercelHQ", site: "https://vercel.com" },
  { company: "Supabase", tiktok: "supabase", yt: "@supabase", site: "https://supabase.com" },
  { company: "Perplexity", tiktok: "perplexityai", yt: "@perplexity-ai", site: "https://perplexity.ai" },
  { company: "Runway", tiktok: "runwayml", yt: "@runwayml", site: "https://runwayml.com" },
  { company: "Replit", tiktok: "replit", yt: "@replit", site: "https://replit.com" },
  { company: "GitHub", tiktok: "github", yt: "@github", site: "https://github.com" },
  { company: "Stripe", tiktok: "stripe", yt: "@stripe", site: "https://stripe.com" },
  { company: "Framer", tiktok: "framer", yt: "@framer", site: "https://framer.com" },
  { company: "HeyGen", tiktok: "heygen.ai", yt: "@heygen", site: "https://heygen.com" },
  { company: "Synthesia", tiktok: "synthesia", yt: "@synthesia-io", site: "https://synthesia.io" },
  { company: "Descript", tiktok: "descript", yt: "@descript", site: "https://descript.com" },
  { company: "Suno", tiktok: "suno", yt: "@suno", site: "https://suno.com" },
  { company: "Luma AI", tiktok: "lumalabs", yt: "@LumaLabsAI", site: "https://lumalabs.ai" },
  { company: "Bolt", tiktok: "bolt.new", yt: "@boltdotnew", site: "https://bolt.new" },
  { company: "Gamma", tiktok: "gamma.app", yt: "@gammaapp", site: "https://gamma.app" },
  { company: "Linear", tiktok: "linear", yt: "@linear", site: "https://linear.app" },
  { company: "Raycast", tiktok: "raycast", yt: "@raycast", site: "https://raycast.com" },
  { company: "Resend", tiktok: "resend.com", yt: "@resend", site: "https://resend.com" },
  { company: "Midjourney", tiktok: "midjourney", yt: "@midjourney", site: "https://midjourney.com" },
  { company: "Claude", tiktok: "claudeai", yt: "@claude", site: "https://claude.ai" },
  { company: "n8n", tiktok: "n8n.io", yt: "@n8n-io", site: "https://n8n.io" },
  { company: "Krea", tiktok: "krea.ai", yt: "@krea_ai", site: "https://krea.ai" },
  { company: "Ideogram", tiktok: "ideogram.ai", yt: "@ideogram_ai", site: "https://ideogram.ai" },
  { company: "Groq", tiktok: "groq", yt: "@groqinc", site: "https://groq.com" },
  { company: "Webflow", tiktok: "webflow", yt: "@webflow", site: "https://webflow.com" },
  { company: "Pika", tiktok: "pika.art", yt: "@pika-labs", site: "https://pika.art" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seen = new Set();
const out = [];

async function get(url, timeout = 20000) {
  // curl is used instead of fetch: TikTok's WAF fingerprints Node's TLS stack
  // and serves a challenge page, while a normal curl request gets the content.
  try {
    const { stdout } = await execFileAsync(
      "curl",
      [
        "-sL",
        "--compressed",
        "--max-time", String(Math.floor(timeout / 1000)),
        "-A", UA,
        "-H", "Accept-Language: en-US,en;q=0.9",
        "-H", "Accept: text/html,application/json;q=0.9,*/*;q=0.8",
        url,
      ],
      { maxBuffer: 40 * 1024 * 1024, timeout: timeout + 5000 },
    );
    return stdout || null;
  } catch {
    return null;
  }
}

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanTitle(t) {
  return decode(t)
    .replace(/\s*#[\p{L}\p{N}_]+/gu, "")
    .replace(/\s*https?:\/\/\S+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 300);
}

async function tiktokOembed(handle, vid) {
  const raw = await get(
    `https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/@${handle}/video/${vid}`)}`,
    12000,
  );
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (!j?.html) return null;
    const title = j?.title ? cleanTitle(j.title) : "";
    return { title: title.length >= 8 ? title : "" };
  } catch {
    return null;
  }
}

async function youtubeOembed(id) {
  const raw = await get(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`,
    12000,
  );
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    return j?.title ? cleanTitle(j.title) : null;
  } catch {
    return null;
  }
}

async function collectTikTok(c) {
  if (!c.tiktok) return;
  let html = await get(`https://www.tiktok.com/embed/@${encodeURIComponent(c.tiktok)}`);
  if (html && html.length < 5000) {
    await sleep(1200);
    html = await get(`https://www.tiktok.com/embed/@${encodeURIComponent(c.tiktok)}`);
  }
  if (!html) {
    console.log(`tiktok  ${c.company.padEnd(12)} (no page)`);
    return;
  }
  const ids = [...new Set([...html.matchAll(/video\/(\d{18,20})/g)].map((m) => m[1]))].slice(0, 8);
  let added = 0;
  for (const vid of ids) {
    if (added >= 6) break;
    if (seen.has("tiktok:" + vid)) continue;
    const meta = await tiktokOembed(c.tiktok, vid);
    await sleep(120);
    if (!meta) continue;
    seen.add("tiktok:" + vid);
    out.push({
      platform: "tiktok",
      embed_id: vid,
      company: c.company,
      description: meta.title || `A short from ${c.company} — see what they just launched.`,
      click_url: c.site,
      source: "tiktok",
    });
    added++;
  }
  console.log(`tiktok  ${c.company.padEnd(12)} +${added}`);
}

async function collectYouTube(c) {
  const ids = [];
  for (const tab of ["shorts", "videos"]) {
    const html = await get(`https://www.youtube.com/${c.yt}/${tab}`);
    if (!html) continue;
    const found = [...new Set([...html.matchAll(/"videoId":"([A-Za-z0-9_-]{11})"/g)].map((m) => m[1]))];
    for (const vid of found) if (!ids.includes(vid)) ids.push(vid);
    if (ids.length >= 8) break;
  }
  let added = 0;
  for (const vid of ids.slice(0, 5)) {
    if (added >= 3) break;
    if (seen.has("youtube:" + vid)) continue;
    const title = await youtubeOembed(vid);
    await sleep(150);
    if (!title || title.length < 8) continue;
    seen.add("youtube:" + vid);
    out.push({
      platform: "youtube",
      embed_id: vid,
      company: c.company,
      description: title,
      click_url: c.site,
      source: "youtube",
    });
    added++;
  }
  console.log(`youtube ${c.company.padEnd(12)} +${added}`);
}

for (const c of COMPANIES) {
  if (process.env.ONLY && c.company !== process.env.ONLY) continue;
  await collectTikTok(c);
  await sleep(250);
  await collectYouTube(c);
  await sleep(250);
}

// The two embeds the founder asked for, always present.
out.unshift(
  {
    platform: "tiktok",
    embed_id: "7707968616741817633",
    company: "ElevenLabs",
    description: "Seedance 2.5 Flash is live in ElevenCreative — faster, cheaper video generation up to 30 seconds.",
    click_url: "https://elevenlabs.io",
    source: "tiktok",
  },
  {
    platform: "twitter",
    embed_id: "2120217467100541396",
    company: "ElevenLabs",
    description: "Introducing Scribe v3 and Scribe v3 Live: the most accurate Speech to Text models yet.",
    click_url: "https://elevenlabs.io",
    source: "x",
  },
);

const body = `// Auto-generated by scripts/collect-ads.mjs — real product videos from tech brands.
export const SEED_ADS = ${JSON.stringify(out, null, 2)};
`;
await writeFile(new URL("../db-worker/src/seed.js", import.meta.url), body);
console.log(`\nwrote ${out.length} ads (${out.filter((a) => a.platform === "tiktok").length} tiktok, ${out.filter((a) => a.platform === "twitter").length} x, ${out.filter((a) => a.platform === "youtube").length} youtube)`);
