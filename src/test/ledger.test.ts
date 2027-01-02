// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error plain JS worker
import { Ledger, grantVariant } from "../../db-worker/src/index.js";
// @ts-expect-error plain JS worker
import { buildAnalytics } from "../../db-worker/src/analytics.js";

function makeLedger() {
  const db = new DatabaseSync(":memory:");
  let depth = 0;
  const sql = {
    exec(q: string, ...params: unknown[]) {
      const st = db.prepare(q);
      const args = params.map((p) => (p === undefined ? null : p)) as any[];
      if (st.columns().length > 0) { const rows = st.all(...args); return { toArray: () => rows }; }
      st.run(...args);
      return { toArray: () => [] };
    },
  };
  const storage = {
    sql,
    transactionSync<T>(fn: () => T): T {
      const sp = `sp${depth++}`;
      db.exec(`SAVEPOINT ${sp}`);
      try { const r = fn(); db.exec(`RELEASE ${sp}`); return r; }
      catch (e) { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); throw e; }
      finally { depth--; }
    },
  };
  return new Ledger({ storage }, {}) as any;
}

const BEAT = 5000;
/** Simulates the browser: a heartbeat on mount, then one every 5s, like watch.tsx. */
function watchFor(L: any, userId: string, s: any, seconds: number) {
  let seq = 0; let last: any = null;
  for (let t = 0; t <= seconds * 1000; t += BEAT) {
    last = L.heartbeat({ userId, sessionId: s.sessionId, nonce: s.nonce, seq: ++seq, visible: true, focused: true, playing: true, interactions: 1 });
    if (t < seconds * 1000) vi.advanceTimersByTime(BEAT);
  }
  return last;
}

describe("watch → heartbeat → claim (real ledger)", () => {
  let L: any; let uid: string;
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
    L = makeLedger();
    const a = L.auth({ email: "qa@example.com", sub: "g-qa", provider: "google", signupBonusTokens: 10_000 });
    uid = a.user?.id ?? L.one(`SELECT id FROM users WHERE email = 'qa@example.com'`).id;
  });
  afterEach(() => vi.useRealTimers());

  const adIds = () => L.q(`SELECT id FROM ads WHERE active = 1 AND sponsored = 0 LIMIT 5`).map((r: any) => r.id);

  for (const secs of [10, 15, 20, 30, 45, 60]) {
    it(`pays $0.25 after a ${secs}s video`, () => {
      const [adId] = adIds();
      const s = L.startWatch({ userId: uid, adId, minSeconds: secs });
      expect(s.ok).toBe(true);
      const hb = watchFor(L, uid, s, secs + 5);
      expect(hb.completed).toBe(true);
      const before = L.userById(uid).credits;
      const c = L.claim({ userId: uid, sessionId: s.sessionId, nonce: s.nonce, text: "it shows an app that edits video fast", reward: 2500, dailyLimit: 50 });
      expect(c.ok).toBe(true);
      expect(L.userById(uid).credits - before).toBe(2500);
    });
  }

  it("two ads in a row add up ($1 → $1.50)", () => {
    const [a, b] = adIds();
    for (const adId of [a, b]) {
      const s = L.startWatch({ userId: uid, adId, minSeconds: 12 });
      watchFor(L, uid, s, 17);
      expect(L.claim({ userId: uid, sessionId: s.sessionId, nonce: s.nonce, text: "x", reward: 2500, dailyLimit: 50 }).ok).toBe(true);
    }
    expect(L.userById(uid).credits).toBe(15_000);
    expect(L.userById(uid).ads_watched).toBe(2);
  });

  it("rejects a claim made before the video was watched", () => {
    const [adId] = adIds();
    const s = L.startWatch({ userId: uid, adId, minSeconds: 30 });
    watchFor(L, uid, s, 10);
    expect(L.claim({ userId: uid, sessionId: s.sessionId, nonce: s.nonce, text: "x", reward: 2500, dailyLimit: 50 })).toMatchObject({ ok: false, error: "TOO_FAST" });
  });

  it("does not pay twice for one session, or twice for the same ad", () => {
    const [adId] = adIds();
    const s = L.startWatch({ userId: uid, adId, minSeconds: 10 });
    watchFor(L, uid, s, 40);
    const p = { userId: uid, sessionId: s.sessionId, nonce: s.nonce, text: "x", reward: 2500, dailyLimit: 50 };
    expect(L.claim(p).ok).toBe(true);
    expect(L.claim(p)).toMatchObject({ ok: false, error: "ALREADY_CLAIMED" });
    expect(L.startWatch({ userId: uid, adId, minSeconds: 10 })).toMatchObject({ ok: false, error: "ALREADY_CREDITED" });
  });

  it("does not count time while the tab is hidden", () => {
    const [adId] = adIds();
    const s = L.startWatch({ userId: uid, adId, minSeconds: 20 });
    let seq = 0; let last: any;
    for (let i = 0; i < 12; i++) { last = L.heartbeat({ userId: uid, sessionId: s.sessionId, nonce: s.nonce, seq: ++seq, visible: false, focused: false, playing: false, interactions: 0 }); vi.advanceTimersByTime(BEAT); }
    expect(last.completed).toBe(false);
  });

  it("rejects a wrong nonce and replayed sequence numbers", () => {
    const [adId] = adIds();
    const s = L.startWatch({ userId: uid, adId, minSeconds: 10 });
    expect(L.heartbeat({ userId: uid, sessionId: s.sessionId, nonce: "nope", seq: 1, visible: true, focused: true, playing: true })).toMatchObject({ ok: false, error: "BAD_NONCE" });
    expect(L.heartbeat({ userId: uid, sessionId: s.sessionId, nonce: s.nonce, seq: 1, visible: true, focused: true, playing: true }).ok).toBe(true);
    expect(L.heartbeat({ userId: uid, sessionId: s.sessionId, nonce: s.nonce, seq: 1, visible: true, focused: true, playing: true })).toMatchObject({ ok: false, error: "REPLAY" });
  });
});

describe("timed invite boost (real payout)", () => {
  function setup() {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
    const L = makeLedger();
    const mk = (email: string) => { const a = L.auth({ email, sub: "g-" + email, provider: "google", signupBonusTokens: 10_000 }); const id = a.user?.id ?? L.one(`SELECT id FROM users WHERE email = ?`, email).id; return id as string; };
    const inviter = mk("inv@example.com"); const friend = mk("fr@example.com");
    L.run(`UPDATE users SET invited_by = ?, ads_watched = 2 WHERE id = ?`, inviter, friend);
    L.run(`INSERT INTO referrals (id, inviter_id, invited_id, reward_tokens, owner_link, created_at) VALUES ('r1', ?, ?, 25000, 0, ?)`, inviter, friend, new Date().toISOString());
    return { L, inviter, friend };
  }
  afterEach(() => vi.useRealTimers());

  it("pays the inviter 2x only while the boost is running", () => {
    const { L, inviter, friend } = setup();
    const b = L.inviteBoost({ userId: inviter, hours: 24, start: true });
    expect(Date.parse(b.until)).toBeGreaterThan(Date.now());
    const before = L.userById(inviter).credits;
    expect(L.qualifyReferral({ userId: friend, reward: 25_000, inviterReward: 50_000 })).toBe(125_000);
    expect(L.userById(inviter).credits - before).toBe(100_000);
    expect(L.userById(friend).credits).toBe(10_000 + 25_000);
  });
  it("pays the normal amount once the boost has expired", () => {
    const { L, inviter, friend } = setup();
    L.inviteBoost({ userId: inviter, hours: 24, start: true });
    vi.advanceTimersByTime(25 * 3600_000);
    const before = L.userById(inviter).credits;
    expect(L.qualifyReferral({ userId: friend, reward: 25_000, inviterReward: 50_000 })).toBe(75_000);
    expect(L.userById(inviter).credits - before).toBe(50_000);
  });
  it("pays $5 to the inviter without Discord, only after the friend verified 2 videos", () => {
    const { L, inviter, friend } = setup();
    L.run(`UPDATE users SET ads_watched = 1 WHERE id = ?`, friend);
    expect(L.qualifyReferral({ userId: friend, reward: 25_000, inviterReward: 50_000, minVideos: 2 })).toBe(0);
    L.run(`UPDATE users SET ads_watched = 2 WHERE id = ?`, friend);
    const before = L.userById(inviter).credits;
    expect(L.qualifyReferral({ userId: friend, reward: 25_000, inviterReward: 50_000, minVideos: 2 })).toBe(75_000);
    expect(L.userById(inviter).credits - before).toBe(50_000);
    expect(L.qualifyReferral({ userId: friend, reward: 25_000, inviterReward: 50_000 })).toBe(0); // only once
  });
  it("stops paying once the inviter reaches the paid-invite cap", () => {
    const { L, inviter, friend } = setup();
    L.run(`INSERT INTO app_settings (key, value, updated_at) VALUES ('referral_max_paid','0',?) ON CONFLICT(key) DO UPDATE SET value='0'`, new Date().toISOString());
    expect(L.qualifyReferral({ userId: friend, reward: 25_000, inviterReward: 50_000 })).toBe(0);
    void inviter;
  });
  it("cannot be restarted or started without start:true", () => {
    const { L, inviter } = setup();
    expect(L.inviteBoost({ userId: inviter, hours: 24 }).until).toBeNull();
    const first = L.inviteBoost({ userId: inviter, hours: 24, start: true }).until;
    vi.advanceTimersByTime(48 * 3600_000);
    expect(L.inviteBoost({ userId: inviter, hours: 24, start: true }).until).toBe(first);
  });
});

describe("automatic credit grants", () => {
  function setup() {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
    const L = makeLedger();
    // find one id per arm so both branches are exercised deterministically
    const mk = (email: string) => { const a = L.auth({ email, sub: "g-" + email, provider: "google", signupBonusTokens: 10_000 }); return (a.user?.id ?? L.one(`SELECT id FROM users WHERE email = ?`, email).id) as string; };
    let bonus = "", control = "";
    for (let i = 0; !(bonus && control); i++) { const id = mk(`u${i}@x.com`); const v = grantVariant(id, "milestone3"); if (v === "bonus" && !bonus) bonus = id; if (v === "control" && !control) control = id; }
    return { L, bonus, control };
  }
  afterEach(() => vi.useRealTimers());

  it("pays the 3rd-video milestone once, never to the holdout, and logs the holdout", () => {
    const { L, bonus, control } = setup();
    L.run(`UPDATE users SET ads_watched = 3 WHERE id IN (?, ?)`, bonus, control);
    const b0 = L.userById(bonus).credits; const c0 = L.userById(control).credits;
    expect(L.grantsAfterWatch(L.userById(bonus)).paid).toBe(2_500);
    expect(L.grantsAfterWatch(L.userById(bonus)).paid).toBe(0); // idempotent
    expect(L.grantsAfterWatch(L.userById(control)).paid).toBe(0);
    expect(L.userById(bonus).credits - b0).toBe(2_500);
    expect(L.userById(control).credits).toBe(c0);
    expect(L.one(`SELECT status FROM grants WHERE user_id = ?`, control).status).toBe("control");
  });
  it("respects the daily budget and the kill switch", () => {
    const { L, bonus } = setup();
    L.run(`UPDATE users SET ads_watched = 3 WHERE id = ?`, bonus);
    L.setSetting("grants_daily_cap", "1000");
    expect(L.grantsAfterWatch(L.userById(bonus)).paid).toBe(0);
    expect(L.one(`SELECT status FROM grants WHERE user_id = ?`, bonus).status).toBe("pending");
    L.setSetting("grants_daily_cap", "80000"); L.setSetting("grants_enabled", "0");
    L.run(`UPDATE grants SET status = 'pending'`);
    expect(L.payGrant(L.one(`SELECT * FROM grants WHERE user_id = ?`, bonus))).toBe(0);
  });
  it("refuses blocked users and accounts sharing a device with another account", () => {
    const { L, bonus, control } = setup();
    L.run(`UPDATE users SET ads_watched = 3 WHERE id = ?`, bonus);
    L.run(`INSERT INTO fingerprints (user_id, device_hash, ip_hash) VALUES (?, 'dev', 'ip1'), (?, 'dev', 'ip2')`, bonus, control);
    expect(L.grantsAfterWatch(L.userById(bonus)).paid).toBe(0);
    expect(L.one(`SELECT status, reason FROM grants WHERE user_id = ?`, bonus)).toMatchObject({ status: "refused", reason: "shared_device" });
  });
  it("welcome-back only for users 7+ days old with 3+ videos who were away 2+ days, and pays after the next verified video", () => {
    const { L } = setup();
    let bonus = "";
    for (let i = 100; !bonus; i++) { const a = L.auth({ email: `c${i}@x.com`, sub: `g-c${i}`, provider: "google", signupBonusTokens: 10_000 }); const id = a.user?.id ?? L.one(`SELECT id FROM users WHERE email = ?`, `c${i}@x.com`).id; if (grantVariant(id, "comeback") === "bonus") bonus = id; }
    expect(L.comebackOffer({ userId: bonus }).eligible).toBe(false); // new account
    L.run(`UPDATE users SET created_at = ?, ads_watched = 4 WHERE id = ?`, "2026-12-01T00:00:00Z", bonus);
    L.run(`INSERT INTO activity_days (user_id, day, hits) VALUES (?, '2026-12-20', 1)`, bonus);
    const o = L.comebackOffer({ userId: bonus });
    expect(o.eligible).toBe(true);
    expect(L.comebackClaim({ userId: bonus }).ok).toBe(true);
    const before = L.userById(bonus).credits;
    expect(L.grantsAfterWatch(L.userById(bonus)).paid).toBe(2_500);
    expect(L.userById(bonus).credits - before).toBe(2_500);
    expect(L.comebackOffer({ userId: bonus }).eligible).toBe(false); // once per week
  });
});

describe("data-driven decisions", () => {
  afterEach(() => vi.useRealTimers());
  it("flags a user's first video so it can pay without the typed proof, and only the first", () => {
    const L = makeLedger();
    const a = L.auth({ email: "f@x.com", sub: "g-f", provider: "google", signupBonusTokens: 10_000 });
    const uid = (a.user?.id ?? L.one(`SELECT id FROM users WHERE email = ?`, "f@x.com").id) as string;
    const [adId] = L.q(`SELECT id FROM ads WHERE active = 1 LIMIT 1`).map((r: any) => r.id);
    L.run(`INSERT INTO watch_sessions (id, user_id, ad_id, nonce, started_at, claimed) VALUES ('s1', ?, ?, 'n', ?, 0)`, uid, adId, new Date().toISOString());
    expect(L.sessionInfo({ userId: uid, sessionId: "s1" }).firstVideo).toBe(true);
    L.run(`UPDATE users SET ads_watched = 1 WHERE id = ?`, uid);
    expect(L.sessionInfo({ userId: uid, sessionId: "s1" }).firstVideo).toBe(false);
  });
  it("retires organic videos nobody can finish, never sponsored ones, and only once per 30 minutes", () => {
    const L = makeLedger();
    const a = L.auth({ email: "r@x.com", sub: "g-r", provider: "google", signupBonusTokens: 10_000 });
    const uid = (a.user?.id ?? L.one(`SELECT id FROM users WHERE email = ?`, "r@x.com").id) as string;
    const [dead, spons] = L.q(`SELECT id FROM ads WHERE active = 1 LIMIT 2`).map((r: any) => r.id);
    L.run(`UPDATE ads SET sponsored = 0 WHERE id = ?`, dead); L.run(`UPDATE ads SET sponsored = 1 WHERE id = ?`, spons);
    for (const ad of [dead, spons]) for (let i = 0; i < 5; i++) L.run(`INSERT INTO watch_sessions (id, user_id, ad_id, nonce, started_at, claimed, completed, watched_ms) VALUES (?, ?, ?, 'n', ?, 0, 0, 3000)`, `w${ad}${i}`, uid, ad, new Date().toISOString());
    expect(L.retireDeadAds()).toBe(1);
    expect(L.one(`SELECT active FROM ads WHERE id = ?`, dead).active).toBe(0);
    expect(L.one(`SELECT active FROM ads WHERE id = ?`, spons).active).toBe(1);
    expect(L.retireDeadAds()).toBe(0); // throttled
  });
});


describe("ad reward setting", () => {
  it("is $1 on a fresh ledger and raises an old $0.25 setting once", () => {
    const L = makeLedger();
    expect(L.setting("ad_reward_tokens", "0")).toBe("10000");
    expect(L.one(`SELECT value FROM app_settings WHERE key = 'reward_v2_done'`)?.value).toBe("1");
  });
});

describe("satisfaction analytics", () => {
  it("turns thumbs and survey answers into a score, and reports the accounting", () => {
    const L = makeLedger();
    const a = L.auth({ email: "a@example.com", sub: "g-a", provider: "google", signupBonusTokens: 10_000 });
    const uid = a.user?.id ?? L.one(`SELECT id FROM users WHERE email = 'a@example.com'`).id;
    const ev = (kind: string, props: object) => L.run(`INSERT INTO events (id, user_id, kind, props, created_at) VALUES (?,?,?,?,?)`, "e" + Math.random(), uid, kind, JSON.stringify(props), new Date().toISOString());
    ev("chat_feedback", { model: "kimi", value: "up" }); ev("chat_feedback", { model: "kimi", value: "down" }); ev("chat_feedback_reason", { reason: "too slow" }); ev("nps", { score: 10 });
    const d = buildAnalytics(L, {});
    expect(d.love.thumbs).toMatchObject({ up: 1, down: 1, pctUp: 50 });
    expect(d.love.thumbs.reasons[0]).toEqual({ reason: "too slow", n: 1 });
    expect(d.love.nps).toMatchObject({ n: 1, score: 100, promoters: 1 });
    expect(d.love.accounting.costRatio).toBeGreaterThan(0);
    expect(typeof d.love.verdict).toBe("string");
  });
});
