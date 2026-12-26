// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error plain JS worker
import { Ledger } from "../../db-worker/src/index.js";

function makeLedger() {
  const db = new DatabaseSync(":memory:");
  let depth = 0;
  const sql = { exec(q: string, ...params: unknown[]) { const st = db.prepare(q); const a = params.map((p) => (p === undefined ? null : p)) as any[]; if (st.columns().length > 0) { const r = st.all(...a); return { toArray: () => r }; } st.run(...a); return { toArray: () => [] }; } };
  const storage = { sql, transactionSync<T>(fn: () => T): T { const sp = `sp${depth++}`; db.exec(`SAVEPOINT ${sp}`); try { const r = fn(); db.exec(`RELEASE ${sp}`); return r; } catch (e) { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); throw e; } finally { depth--; } } };
  return new Ledger({ storage }, {}) as any;
}

const NOW = new Date("2026-12-26T12:00:00Z").getTime();
const ago = (d: number, h = 0) => new Date(NOW - d * 864e5 - h * 36e5).toISOString();

describe("admin analytics (real ledger, seeded users)", () => {
  let L: any; let ads: string[];
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); L = makeLedger(); ads = L.q(`SELECT id FROM ads WHERE active=1 AND sponsored=0 LIMIT 40`).map((r: any) => r.id); });
  afterEach(() => vi.useRealTimers());

  let n = 0;
  function user(o: any = {}) {
    const id = `u${++n}`;
    L.run(`INSERT INTO users (id, google_sub, email, display_name, credits, ads_watched, blocked, block_reason, country, created_at, last_seen_at, discord_id, test_account, excluded_from_stats)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,0)`, id, "g" + id, `${id}@x.com`, id, o.credits ?? 10000, 0, o.blocked ? 1 : 0, o.reason ?? null, o.country ?? "CA", o.created ?? ago(10), o.seen ?? o.created ?? ago(10), o.discord ?? null);
    return id;
  }
  function watch(uid: string, adIdx: number, at: string, o: { watched?: number; required?: number; claimed?: boolean; completed?: boolean } = {}) {
    const req = o.required ?? 60000; const claimed = o.claimed ? 1 : 0; const completed = o.completed || o.claimed ? 1 : 0;
    L.run(`INSERT INTO watch_sessions (id, user_id, ad_id, started_at, claimed, nonce, beats, watched_ms, required_ms, completed) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      `ws${++n}`, uid, ads[adIdx], at, claimed, "n", 10, o.watched ?? (completed ? req : 5000), req, completed);
    if (claimed) { L.run(`INSERT INTO credit_log (id, user_id, ad_id, credits, kind, session_id, created_at) VALUES (?,?,?,?,'WATCH',?,?)`, `cl${++n}`, uid, ads[adIdx], 2500, `ws${n}`, at); L.run(`UPDATE users SET ads_watched = ads_watched + 1 WHERE id = ?`, uid); }
  }

  it("segments users and explains the churn", () => {
    const neverStarted = user({ created: ago(5) });
    const quit = user({ created: ago(4) }); watch(quit, 0, ago(4), { watched: 6000 });
    const wall = user({ created: ago(4) }); watch(wall, 1, ago(4), { completed: true });
    const active = user({ created: ago(3), seen: ago(0, 1) }); watch(active, 2, ago(3), { claimed: true }); watch(active, 3, ago(0, 2), { claimed: true });
    const dormant = user({ created: ago(20), seen: ago(12), credits: 22500 }); watch(dormant, 4, ago(20), { claimed: true }); watch(dormant, 5, ago(19), { claimed: true });
    const oneDone = user({ created: ago(6), seen: ago(6) }); watch(oneDone, 6, ago(6), { claimed: true });
    const blocked = user({ created: ago(2), blocked: true, reason: "Another account already uses this device or network. Only one account per person." });
    const fresh = user({ created: ago(0, 2) });
    L.run(`INSERT INTO api_usage (id, user_id, model, cost, created_at) VALUES ('a1', ?, 'videotron-fast', 100, ?)`, active, ago(0, 1));
    L.run(`INSERT INTO events (id, kind, anon_id, user_id, props, created_at) VALUES ('e1','model_locked','x',?,'{"model":"videotron-opus"}',?)`, quit, ago(1));
    L.run(`INSERT INTO events (id, kind, anon_id, user_id, props, created_at) VALUES ('e2','model_locked','y',?,'{"model":"videotron-opus"}',?)`, wall, ago(1));
    L.run(`INSERT INTO events (id, kind, anon_id, user_id, props, created_at) VALUES ('e3','model_locked','z',?,'{"model":"videotron-opus"}',?)`, wall, ago(1));

    return L.handle("adminAnalytics", { days: 30 }).then((res: any) => {
      const seg = Object.fromEntries(res.segments.map((s: any) => [s.id, s.n]));
      expect(seg).toMatchObject({ never_started: 1, quit_mid_video: 1, finished_no_claim: 1, active: 1, dormant: 1, one_and_done: 1, blocked: 1, new_unstarted: 1 });
      expect(res.overview.users).toBe(8);
      expect(res.overview.activated).toBe(3);
      expect(res.overview.idleUsers).toBe(5); // inactive 3d+ with >= $0.25 (includes unspent signup bonus)
      expect(res.funnels.earn.map((s: any) => s.n)).toEqual([8, 5, 4, 3, 0, 0]);
      expect(res.funnels.earn[1].n).toBe(5); // started: quit, wall, active, dormant, oneDone
      expect(res.api.lockedAttempts[0]).toMatchObject({ key: "videotron-opus", n: 3, users: 2 });
      const titles = res.insights.map((i: any) => i.title).join(" | ");
      expect(titles).toMatch(/quit before finishing/);
      expect(titles).toMatch(/proof-of-watch answer is a wall/);
      expect(titles).toMatch(/locked models/);
      expect(res.watch.sessions).toBe(7);
      expect(res.watch.finishedNoClaim).toBe(1);
      void neverStarted; void blocked; void fresh;
    });
  });

  it("measures retention by exact day", async () => {
    const d1 = user({ created: ago(9) }); L.run(`INSERT INTO activity_days (user_id, day, hits) VALUES (?, ?, 3)`, d1, ago(8).slice(0, 10));
    const gone = user({ created: ago(9) });
    const res = await L.handle("adminAnalytics", { days: 30 });
    const row = res.cohorts.find((c: any) => c.day === ago(9).slice(0, 10));
    expect(row.size).toBe(2);
    expect(row.d1).toBe(50);
    expect(row.d7).toBe(0);
    expect(res.avgRet.d1).toBe(50);
    void gone;
  });

  it("track() stores events, drops bots, links anon → user and saves first touch", async () => {
    const uid = user();
    const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
    expect((await L.handle("track", { anonId: "anon1", ua, country: "CA", events: [{ kind: "page_view", path: "/" }, { kind: "bad kind!", path: "/" }], attribution: { referrer: "https://news.ycombinator.com/x", utm_source: "hn" } })).stored).toBe(1);
    expect((await L.handle("track", { anonId: "bot", ua: "Googlebot/2.1", events: [{ kind: "page_view" }] })).stored).toBe(0);
    await L.handle("track", { anonId: "anon1", userId: uid, ua, events: [{ kind: "page_view", path: "/watch" }], attribution: { utm_source: "hn" } });
    expect(L.one(`SELECT COUNT(*) n FROM events WHERE user_id = ?`, uid).n).toBe(2);
    const ft = JSON.parse(L.one(`SELECT first_touch FROM users WHERE id = ?`, uid).first_touch);
    expect(ft.utm_source).toBe("hn");
    expect(L.one(`SELECT device FROM events WHERE kind='page_view' LIMIT 1`).device).toBe("mobile");
  });

  it("me() records an activity day once per minute", async () => {
    const uid = user({ seen: ago(2) });
    await L.handle("me", { userId: uid }); await L.handle("me", { userId: uid });
    expect(L.one(`SELECT hits FROM activity_days WHERE user_id = ?`, uid).hits).toBe(1);
  });

  it("exports users as CSV", async () => {
    user(); const out = await L.handle("adminExport", { kind: "users" });
    expect(out.csv.split("\n")[0]).toContain("email,name,created_at");
    expect(out.csv.split("\n").length).toBe(2);
  });

  it("publicStats exposes aggregates only and ignores test/excluded accounts", async () => {
    const u = user(); watch(u, 0, ago(1), { claimed: true });
    L.run(`INSERT INTO users (id, google_sub, email, credits, ads_watched, created_at, test_account) VALUES ('t1','gt','t@x.com',0,0,?,1)`, ago(1));
    L.run(`INSERT INTO credit_log (id, user_id, ad_id, credits, kind, created_at) VALUES ('clt','t1','x',2500,'WATCH',?)`, ago(1));
    const s = await L.handle("publicStats", {});
    expect(s).toMatchObject({ users: 1, adsVerified: 1, creditTokens: 2500, apiCalls: 0 });
    expect(Object.keys(s).sort()).toEqual(["adsVerified", "apiCalls", "creditTokens", "since", "users"]);
  });

  it("surfaces Discord auto-join failures with the exact Discord error", async () => {
    user({ discord: "d1" });
    for (let i = 0; i < 3; i++) L.run(`INSERT INTO system_events (id, kind, detail, created_at) VALUES (?, 'discord_join_fail', 'status 403 code 50013 Missing Permissions', ?)`, `se${i}`, ago(1));
    const res = await L.handle("adminAnalytics", { days: 30 });
    expect(res.api.discordJoin.failed).toBe(3);
    expect(res.api.discordJoin.reasons[0].reason).toContain("50013");
    expect(res.insights.some((i: any) => /Auto-add to the Discord server is failing/.test(i.title))).toBe(true);
  });

  it("economics: flags bonus burned on a single call and the ads-per-message ratio", async () => {
    for (let i = 0; i < 4; i++) {
      const u = user({});
      L.run(`INSERT INTO api_usage (id, user_id, key_id, model, cost, created_at, refunded) VALUES (?, ?, NULL, 'videotron-opus', 8100, ?, 0)`, `bb${i}`, u, ago(1));
    }
    const res = await L.handle("adminAnalytics", { days: 30 });
    expect(res.economics.bonusBurners).toBe(4);
    expect(res.economics.adsPerMedianCall).toBeGreaterThan(3);
    expect(res.insights.some((i: any) => /ONE call/.test(i.title))).toBe(true);
  });
});
