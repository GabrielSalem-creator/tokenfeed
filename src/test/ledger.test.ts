// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error plain JS worker
import { Ledger } from "../../db-worker/src/index.js";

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
