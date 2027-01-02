import { DurableObject } from "cloudflare:workers";
import { SEED_ADS } from "./seed.js";
import { buildAnalytics, exportCsv, userJourney, parseUa } from "./analytics.js";

const nowIso = () => new Date().toISOString();
const rid = (p) => `${p}_${crypto.randomUUID()}`;
const bit = (v) => (v ? 1 : 0);
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Automatic wallet grants (growth experiments). Rules come from the abuse research:
 * every grant has a unique key (no double pay), a global daily budget and a kill switch
 * (app_settings grants_enabled / grants_daily_cap), a lifetime cap per user, and is
 * refused for blocked, test or duplicate-device accounts. Only this code credits grants.
 */
export const GRANT_OFFERS = {
  comeback: { amount: 2_500, minAgeDays: 7, minWatches: 3, awayDays: 2, cooldownDays: 7 },
  milestone3: { amount: 2_500 },
};
const GRANT_DAILY_CAP = 80_000; // tokens/day across everyone (= $8 face value, about $0.20 real upstream cost per 100 users)
const GRANT_LIFETIME_CAP = 50_000; // tokens per user ($5)
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
/** 50/50 stable split. Same hash as src/lib/experiments.ts so popups and server agree. */
export const grantVariant = (userId, exp) => (fnv1a(`${exp}:${userId}`) % 2 === 0 ? "control" : "bonus");
const isoWeek = () => `${new Date().getUTCFullYear()}-w${Math.floor(Date.now() / (7 * 86400000))}`;

/**
 * One SQLite-backed Durable Object holds the whole TokenFeed database.
 * All writes are serialized and multi-statement mutations run inside a
 * synchronous transaction, so credits can never be double-spent.
 */
export class Ledger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.ctx = ctx;
    this.migrate();
    this.seed();
  }

  // ---------- plumbing ----------
  q(sql, ...params) {
    return this.sql.exec(sql, ...params).toArray();
  }
  one(sql, ...params) {
    return this.sql.exec(sql, ...params).toArray()[0] ?? null;
  }
  run(sql, ...params) {
    this.sql.exec(sql, ...params);
  }
  tx(fn) {
    return this.ctx.storage.transactionSync(fn);
  }
  ensureColumn(table, column, ddl) {
    const cols = this.q(`PRAGMA table_info(${table})`);
    if (!cols.some((c) => c.name === column)) this.run(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }

  migrate() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, google_sub TEXT UNIQUE, email TEXT UNIQUE,
        display_name TEXT, avatar_url TEXT, credits INTEGER NOT NULL DEFAULT 0,
        ads_watched INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0,
        block_reason TEXT, country TEXT, is_vpn INTEGER NOT NULL DEFAULT 0,
        profile TEXT, created_at TEXT, last_seen_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS fingerprints (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
        ip_hash TEXT, device_hash TEXT, ip TEXT, city TEXT, region TEXT,
        country TEXT, isp TEXT, asn INTEGER, is_vpn INTEGER DEFAULT 0,
        user_agent TEXT, created_at TEXT, last_seen TEXT,
        UNIQUE(user_id, ip_hash, device_hash)
      )`,
      `CREATE INDEX IF NOT EXISTS fp_ip ON fingerprints(ip_hash)`,
      `CREATE INDEX IF NOT EXISTS fp_dev ON fingerprints(device_hash)`,
      `CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, key_hash TEXT UNIQUE,
        prefix TEXT, credits_used INTEGER NOT NULL DEFAULT 0,
        revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT, last_used_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS ads (
        id TEXT PRIMARY KEY, platform TEXT NOT NULL, embed_id TEXT NOT NULL,
        company TEXT NOT NULL, description TEXT, video_url TEXT, click_url TEXT,
        sponsored INTEGER NOT NULL DEFAULT 0, max_views_per_user INTEGER NOT NULL DEFAULT 1,
        active INTEGER NOT NULL DEFAULT 1, source TEXT DEFAULT 'seed',
        impressions INTEGER NOT NULL DEFAULT 0, created_at TEXT,
        UNIQUE(platform, embed_id)
      )`,
      `CREATE TABLE IF NOT EXISTS watch_sessions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ad_id TEXT NOT NULL,
        started_at TEXT, claimed INTEGER NOT NULL DEFAULT 0, response_text TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS ws_user ON watch_sessions(user_id, ad_id)`,
      `CREATE TABLE IF NOT EXISTS credit_log (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ad_id TEXT, credits INTEGER NOT NULL,
        response_text TEXT, kind TEXT NOT NULL DEFAULT '', created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS cl_user ON credit_log(user_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS api_usage (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, key_id TEXT, model TEXT,
        cost INTEGER NOT NULL, created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS au_user ON api_usage(user_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)`,
      `CREATE TABLE IF NOT EXISTS rate_limits (
        bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL DEFAULT 0,
        reset_at TEXT, updated_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS system_events (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, detail TEXT, created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS se_created ON system_events(created_at)`,
      `CREATE TABLE IF NOT EXISTS admin_audit (
        id TEXT PRIMARY KEY, actor TEXT, action TEXT NOT NULL, detail TEXT, created_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, model TEXT,
        source TEXT, prompt TEXT, output TEXT, error TEXT, insights INTEGER DEFAULT 0,
        tokens INTEGER DEFAULT 0, duration_ms INTEGER DEFAULT 0,
        created_at TEXT, finished_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS ar_created ON agent_runs(created_at)`,
      `CREATE TABLE IF NOT EXISTS agent_insights (
        id TEXT PRIMARY KEY, run_id TEXT, severity TEXT, category TEXT, title TEXT,
        detail TEXT, recommendation TEXT, action TEXT, status TEXT DEFAULT 'open',
        created_at TEXT, applied_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS ai_created ON agent_insights(created_at)`,
      `CREATE TABLE IF NOT EXISTS agent_snapshots (
        id TEXT PRIMARY KEY, captured_at TEXT, payload TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS referrals (
        id TEXT PRIMARY KEY, inviter_id TEXT NOT NULL, invited_id TEXT NOT NULL,
        reward_tokens INTEGER NOT NULL DEFAULT 0, payout_tokens INTEGER NOT NULL DEFAULT 0,
        qualified_at TEXT, owner_link INTEGER NOT NULL DEFAULT 0, created_at TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS ref_invited ON referrals(invited_id)`,
      `CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sender_name TEXT, text TEXT NOT NULL,
        created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS cm_created ON chat_messages(created_at)`,
      `CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, user_id TEXT, anon_id TEXT, kind TEXT NOT NULL, path TEXT, props TEXT,
        country TEXT, device TEXT, browser TEXT, os TEXT, referrer TEXT,
        utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS ev_created ON events(created_at)`,
      `CREATE INDEX IF NOT EXISTS ev_user ON events(user_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS ev_kind ON events(kind, created_at)`,
      `CREATE INDEX IF NOT EXISTS ev_anon ON events(anon_id)`,
      `CREATE TABLE IF NOT EXISTS grants (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, offer TEXT NOT NULL, variant TEXT NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, idem_key TEXT NOT NULL UNIQUE,
        reason TEXT, created_at TEXT, paid_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS gr_user ON grants(user_id, offer)`,
      `CREATE TABLE IF NOT EXISTS activity_days (
        user_id TEXT NOT NULL, day TEXT NOT NULL, first_at TEXT, last_at TEXT, hits INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (user_id, day)
      )`,
    ];
    for (const s of stmts) this.run(s);

    // Columns added after the first deploy. `ALTER TABLE ... ADD COLUMN` is not
    // idempotent in SQLite, so only add what is missing.
    const added = [
      ["users", "test_account", "test_account INTEGER NOT NULL DEFAULT 0"],
      ["users", "invite_code", "invite_code TEXT"],
      ["users", "invited_by", "invited_by TEXT"],
      ["users", "invite_claimed_at", "invite_claimed_at TEXT"],
      ["users", "profile", "profile TEXT"],
      ["users", "discord_id", "discord_id TEXT"],
      ["users", "discord_username", "discord_username TEXT"],
      ["users", "joined_guild", "joined_guild INTEGER NOT NULL DEFAULT 0"],
      ["users", "invite_boost_until", "invite_boost_until TEXT"],
      ["users", "last_login_at", "last_login_at TEXT"],
      ["users", "referred_by", "referred_by TEXT"],
      ["users", "owner_link_signup", "owner_link_signup INTEGER NOT NULL DEFAULT 0"],
      ["users", "referral_rewards_disabled", "referral_rewards_disabled INTEGER NOT NULL DEFAULT 0"],
      ["users", "excluded_from_stats", "excluded_from_stats INTEGER NOT NULL DEFAULT 0"],
      ["users", "chat_enabled", "chat_enabled INTEGER NOT NULL DEFAULT 0"],
      ["users", "first_touch", "first_touch TEXT"],
      ["chat_messages", "is_admin", "is_admin INTEGER NOT NULL DEFAULT 0"],
      ["credit_log", "kind", "kind TEXT NOT NULL DEFAULT ''"],
      ["referrals", "payout_tokens", "payout_tokens INTEGER NOT NULL DEFAULT 0"],
      ["referrals", "qualified_at", "qualified_at TEXT"],
      ["referrals", "owner_link", "owner_link INTEGER NOT NULL DEFAULT 0"],
      ["watch_sessions", "nonce", "nonce TEXT"],
      ["watch_sessions", "beats", "beats INTEGER NOT NULL DEFAULT 0"],
      ["watch_sessions", "watched_ms", "watched_ms INTEGER NOT NULL DEFAULT 0"],
      ["watch_sessions", "required_ms", "required_ms INTEGER NOT NULL DEFAULT 60000"],
      ["watch_sessions", "last_beat_at", "last_beat_at TEXT"],
      ["watch_sessions", "last_seq", "last_seq INTEGER NOT NULL DEFAULT 0"],
      ["watch_sessions", "interactions", "interactions INTEGER NOT NULL DEFAULT 0"],
      ["watch_sessions", "completed", "completed INTEGER NOT NULL DEFAULT 0"],
      ["watch_sessions", "device_hash", "device_hash TEXT"],
      ["watch_sessions", "ip_hash", "ip_hash TEXT"],
      ["watch_sessions", "signals", "signals TEXT"],
      ["watch_sessions", "expires_at", "expires_at TEXT"],
      ["api_usage", "request_id", "request_id TEXT"],
      ["api_usage", "refunded", "refunded INTEGER NOT NULL DEFAULT 0"],
      ["api_usage", "tokens_in", "tokens_in INTEGER NOT NULL DEFAULT 0"],
      ["api_usage", "tokens_out", "tokens_out INTEGER NOT NULL DEFAULT 0"],
      ["api_usage", "latency_ms", "latency_ms INTEGER NOT NULL DEFAULT 0"],
      ["credit_log", "session_id", "session_id TEXT"],
      ["credit_log", "watched_ms", "watched_ms INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [table, column, ddl] of added) this.ensureColumn(table, column, ddl);
    this.run(`CREATE INDEX IF NOT EXISTS ws_nonce ON watch_sessions(nonce)`);
    this.run(`CREATE INDEX IF NOT EXISTS cl_ad ON credit_log(user_id, ad_id)`);
    this.run(`CREATE UNIQUE INDEX IF NOT EXISTS au_request ON api_usage(key_id, request_id) WHERE request_id IS NOT NULL`);
    this.run(`CREATE UNIQUE INDEX IF NOT EXISTS users_invite_code ON users(invite_code) WHERE invite_code IS NOT NULL`);
    this.run(`CREATE UNIQUE INDEX IF NOT EXISTS users_discord_id ON users(discord_id) WHERE discord_id IS NOT NULL`);
    this.run(`CREATE INDEX IF NOT EXISTS users_referred_by ON users(referred_by)`);
    // Owner account never earns referral rewards from their own link.
    this.run(`UPDATE users SET referral_rewards_disabled = 1 WHERE lower(email) = 'gsal4066@gmail.com'`);
    // Selftest / synthetic accounts and zero-activity blocked test accounts
    // never appear in stats. Real blocked users with history remain visible.
    this.run(`UPDATE users SET excluded_from_stats = 1 WHERE test_account = 1 OR lower(email) LIKE '%selftest%' OR lower(email) LIKE '%@tokenfeed.local%' OR (blocked = 1 AND ads_watched = 0 AND credits = 0)`);
    this.run(
      `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('sponsor_every_n','3',?)`,
      nowIso(),
    );
    this.run(
      `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('last_x_sync','0',?)`,
      nowIso(),
    );
    // $1 per verified ad (10,000 tokens). One-time raise from the old $0.25 rate; later admin changes stick.
    this.run(
      `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('ad_reward_tokens','10000',?)`,
      nowIso(),
    );
    if (!this.one(`SELECT 1 AS ok FROM app_settings WHERE key = 'reward_v2_done'`)) {
      this.run(`UPDATE app_settings SET value = '10000', updated_at = ? WHERE key = 'ad_reward_tokens' AND CAST(value AS INTEGER) < 10000`, nowIso());
      this.run(`INSERT INTO app_settings (key, value, updated_at) VALUES ('reward_v2_done','1',?)`, nowIso());
    }
    this.run(`UPDATE app_settings SET value = '2500' WHERE key = 'ad_reward_tokens' AND value = '20000'`);
    const defaults = [
      ["agent_enabled", "1"],
      ["agent_cadence_minutes", "15"],
      ["agent_model", "opencode/big-pickle"],
      ["agent_last_run_at", "0"],
      ["agent_next_run_at", "0"],
      ["agent_last_error", ""],
      ["agent_ticks", "0"],
    ];
    for (const [key, value] of defaults) {
      this.run(`INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?,?,?)`, key, value, nowIso());
    }
  }

  seed() {
    let n = 0;
    for (const a of SEED_ADS) {
      this.run(
        `INSERT OR IGNORE INTO ads (id, platform, embed_id, company, description, video_url, click_url, sponsored, max_views_per_user, active, source, impressions, created_at)
         VALUES (?,?,?,?,?,?,?,0,1,1,?,0,?)`,
        rid("ad"),
        a.platform,
        String(a.embed_id),
        a.company,
        a.description ?? null,
        a.video_url ?? null,
        a.click_url ?? null,
        a.source ?? "seed",
        nowIso(),
      );
      n++;
    }
    if (n) console.log("seed checked", n, "ads");
  }

  // ---------- helpers ----------
  setting(key, fallback) {
    const r = this.one(`SELECT value FROM app_settings WHERE key = ?`, key);
    return r ? r.value : fallback;
  }
  setSetting(key, value) {
    this.run(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?,?,?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      key,
      String(value),
      nowIso(),
    );
  }
  /** Persistent state for the alwaysllm provider mesh (identity, health, proxy pool). */
  alwaysllmState() {
    try { return JSON.parse(this.setting("alwaysllm_state", "{}")); } catch { return {}; }
  }
  alwaysllmStatePatch(p) {
    const patch = p?.patch && typeof p.patch === "object" ? p.patch : {};
    return this.tx(() => {
      const s = this.alwaysllmState();
      for (const [k, v] of Object.entries(patch)) {
        if (k === "health") continue;
        if (v === null) delete s[k];
        else s[k] = v;
      }
      this.setSetting("alwaysllm_state", JSON.stringify(s));
      return { ok: true };
    });
  }
  alwaysllmHealthBump(p) {
    const name = String(p?.name ?? "");
    if (!name) return { ok: false };
    return this.tx(() => {
      const s = this.alwaysllmState();
      s.health = s.health && typeof s.health === "object" ? s.health : {};
      const h = s.health[name] ?? { ok: 0, fail: 0, p50: null };
      if (p.ok) {
        h.ok = Number(h.ok ?? 0) + 1;
        if (typeof p.dt === "number") h.p50 = Math.round(p.dt * 100) / 100;
      } else {
        h.fail = Number(h.fail ?? 0) + 1;
      }
      s.health[name] = h;
      this.setSetting("alwaysllm_state", JSON.stringify(s));
      return { ok: true, health: h };
    });
  }
  alwaysllmDropProxy(p) {
    const proxy = String(p?.proxy ?? "");
    if (!proxy) return { ok: true };
    return this.tx(() => {
      const s = this.alwaysllmState();
      const lst = s.proxies?.list;
      if (Array.isArray(lst)) {
        s.proxies.list = lst.filter((x) => x !== proxy);
        this.setSetting("alwaysllm_state", JSON.stringify(s));
      }
      return { ok: true };
    });
  }
  userById(id) {
    return this.one(`SELECT * FROM users WHERE id = ?`, id);
  }
  publicUser(u) {
    if (!u) return null;
    return {
      id: u.id,
      email: u.email,
      display_name: u.display_name,
      avatar_url: u.avatar_url,
      credits: Number(u.credits),
      ads_watched: Number(u.ads_watched),
      blocked: !!u.blocked,
      block_reason: u.block_reason,
      country: u.country,
      is_vpn: !!u.is_vpn,
      test_account: !!u.test_account,
      invite_code: u.invite_code ?? null,
      profile: u.profile ?? null,
      discord_id: u.discord_id ?? null,
      discord_username: u.discord_username ?? null,
      joined_guild: !!u.joined_guild,
      referred_by: u.referred_by ?? null,
      owner_link_signup: !!u.owner_link_signup,
      referral_rewards_disabled: !!u.referral_rewards_disabled,
      excluded_from_stats: !!u.excluded_from_stats,
      chat_enabled: !!u.chat_enabled,
      last_login_at: u.last_login_at ?? null,
      created_at: u.created_at,
      last_seen_at: u.last_seen_at,
    };
  }
  /** Uppercase label for every ledger credit row; legacy rows inferred from ad_id. */
  creditKind(c) {
    if (c.kind) return String(c.kind).toUpperCase();
    if (c.ad_id === "signup_bonus") return "SIGNUP";
    if (c.ad_id === "invite_bonus" || c.ad_id === "referral") return "REFERRAL";
    return c.session_id ? "WATCH" : "BONUS";
  }
  inviteInfo(p) {
    const code = String(p?.code ?? "").trim().toUpperCase();
    const inviter = code ? this.one(`SELECT id, display_name, referral_rewards_disabled FROM users WHERE invite_code = ?`, code) : null;
    return { exists: !!inviter, disabled: !!(inviter?.referral_rewards_disabled) };
  }
  isAdmin(email) {
    const list = String(this.env.ADMIN_EMAILS ?? "gsal4066@gmail.com")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return list.includes(String(email ?? "").toLowerCase());
  }

  inviteCodeFor(id) {
    const raw = String(id ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    return ("VT" + raw.slice(0, 10)).padEnd(10, "X").slice(0, 12);
  }

  ensureInviteCode(userId) {
    const u = this.userById(userId);
    if (!u) return null;
    if (u.invite_code) return u.invite_code;
    const base = this.inviteCodeFor(u.id);
    const candidates = [base, base.slice(0, 10) + "2", base.slice(0, 10) + "3"];
    for (const code of candidates) {
      try {
        this.run(`UPDATE users SET invite_code = ? WHERE id = ? AND invite_code IS NULL`, code, userId);
        const fresh = this.userById(userId);
        if (fresh?.invite_code) return fresh.invite_code;
      } catch { /* collision, try next */ }
    }
    const fallback = "VT" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
    this.run(`UPDATE users SET invite_code = ? WHERE id = ? AND invite_code IS NULL`, fallback, userId);
    return this.userById(userId)?.invite_code ?? fallback;
  }

  /**
   * First-touch invite attribution. No money moves here: both $2.50 referral
   * rewards are paid by qualifyReferral() only after the invited user links
   * Discord and completes one genuinely graded ad watch.
   */
  claimInvite(p) {
    return this.tx(() => {
      const user = this.userById(p.userId);
      if (!user) return { ok: false, error: "NO_USER" };
      if (user.invited_by || user.invite_claimed_at) return { ok: true, already: true };
      const code = String(p.code ?? "").trim().toUpperCase();
      if (!code) return { ok: false, error: "MISSING_CODE" };
      const inviter = this.one(`SELECT * FROM users WHERE invite_code = ?`, code);
      if (!inviter) return { ok: false, error: "INVALID_CODE" };
      if (inviter.id === user.id) return { ok: false, error: "SELF_INVITE" };
      if (user.test_account || inviter.test_account) return { ok: false, error: "TEST_ACCOUNT" };
      // Abuse guard: don't attribute if same device/ip already linked.
      const shared = this.one(
        `SELECT 1 AS ok FROM fingerprints a JOIN fingerprints b
         WHERE a.user_id = ? AND b.user_id = ?
           AND ((a.device_hash IS NOT NULL AND a.device_hash = b.device_hash)
             OR (a.ip_hash IS NOT NULL AND a.ip_hash = b.ip_hash)) LIMIT 1`,
        user.id, inviter.id,
      );
      if (shared) {
        this.logEvent({ kind: "invite_blocked", detail: `invite blocked shared device/ip inviter=${inviter.id} invited=${user.id}` });
        return { ok: false, error: "NOT_ELIGIBLE" };
      }
      const existing = this.one(`SELECT id FROM referrals WHERE invited_id = ?`, user.id);
      if (existing) {
        this.run(`UPDATE users SET invited_by = ?, referred_by = ?, invite_claimed_at = ? WHERE id = ? AND invited_by IS NULL`,
          inviter.id, inviter.id, nowIso(), user.id);
        return { ok: true, already: true };
      }
      const ownerLink = !!inviter.referral_rewards_disabled;
      const now = nowIso();
      this.run(
        `INSERT OR IGNORE INTO referrals (id, inviter_id, invited_id, reward_tokens, payout_tokens, owner_link, created_at) VALUES (?,?,?,?,0,?,?)`,
        rid("ref"), inviter.id, user.id, Math.max(0, Math.min(1_000_000, Number(p.rewardTokens ?? 25000))), bit(ownerLink), now,
      );
      const inserted = this.one(`SELECT id FROM referrals WHERE invited_id = ?`, user.id);
      if (!inserted) return { ok: true, already: true };
      this.run(`UPDATE users SET invited_by = ?, referred_by = ?, invite_claimed_at = ?, owner_link_signup = ? WHERE id = ?`,
        inviter.id, inviter.id, now, bit(ownerLink), user.id);
      this.logEvent({ kind: "invite_attributed", detail: `inviter=${inviter.id} invited=${user.id} owner_link=${bit(ownerLink)}` });
      return { ok: true, reward: 0, ownerLink };
    });
  }

  /**
   * Called inside claim()'s transaction once a real ad watch has been credited.
   * Pays both sides of a referral only when all anti-abuse gates pass.
   * Never trusts client-supplied referral codes or flags.
   */
  qualifyReferral(p) {
    const u = this.userById(p.userId);
    // No Discord needed: a friend who verified real videos on their own device is the proof.
    if (!u || !u.invited_by || u.test_account || u.blocked) return 0;
    if (Number(u.ads_watched ?? 0) < Math.max(1, Number(p.minVideos ?? 2))) return 0;
    const ref = this.one(`SELECT * FROM referrals WHERE invited_id = ? AND qualified_at IS NULL`, u.id);
    if (!ref) return 0;
    const inviter = this.userById(ref.inviter_id);
    if (!inviter || inviter.test_account || inviter.blocked || inviter.referral_rewards_disabled) return 0;
    const capRaw = Number(this.setting("referral_max_paid", "25"));
    const maxPaid = Number.isFinite(capRaw) ? Math.max(0, capRaw) : 25;
    const paidSoFar = Number(this.one(`SELECT COUNT(*) AS n FROM referrals WHERE inviter_id = ? AND qualified_at IS NOT NULL`, inviter.id)?.n ?? 0);
    if (paidSoFar >= maxPaid) return 0;
    const shared = this.one(
      `SELECT 1 AS ok FROM fingerprints a JOIN fingerprints b
       WHERE a.user_id = ? AND b.user_id = ?
         AND ((a.device_hash IS NOT NULL AND a.device_hash = b.device_hash)
           OR (a.ip_hash IS NOT NULL AND a.ip_hash = b.ip_hash)) LIMIT 1`,
      u.id, inviter.id,
    );
    if (shared) return 0;
    const reward = Math.max(0, Math.min(1_000_000, Number(p.reward ?? 25000)));
    if (!reward) return 0;
    const now = nowIso();
    // A live "double invite bonus" offer (see inviteBoost): the inviter gets 2x if it is still running.
    const boosted = !!inviter.invite_boost_until && inviter.invite_boost_until > now;
    const baseInviter = Math.max(0, Math.min(1_000_000, Number(p.inviterReward ?? reward)));
    const inviterReward = boosted ? baseInviter * 2 : baseInviter;
    this.run(`UPDATE users SET credits = credits + ? WHERE id = ?`, reward, u.id);
    this.run(`UPDATE users SET credits = credits + ? WHERE id = ?`, inviterReward, inviter.id);
    for (const [uid, amount] of [[u.id, reward], [inviter.id, inviterReward]]) {
      this.run(
        `INSERT INTO credit_log (id, user_id, ad_id, credits, response_text, kind, session_id, watched_ms, created_at) VALUES (?,?,?,?,NULL,'REFERRAL',NULL,0,?)`,
        rid("cred"), uid, "referral", amount, now,
      );
    }
    this.run(`UPDATE referrals SET qualified_at = ?, payout_tokens = ? WHERE id = ?`, now, reward + inviterReward, ref.id);
    this.logEvent({ kind: "referral_qualified", detail: `inviter=${inviter.id} invited=${u.id} reward=${reward} inviter_reward=${inviterReward}${boosted ? " boosted" : ""}` });
    return reward + inviterReward;
  }

  /**
   * Fixed-window rate limiter kept inside the same serialized Durable Object
   * as the credits, so two isolates can never race past the limit.
   */
  rate(p) {
    const bucket = String(p.bucket ?? "").slice(0, 160);
    const limit = Math.max(1, Number(p.limit) || 60);
    const windowMs = Math.max(1000, Number(p.windowMs) || 60_000);
    if (!bucket) return { ok: false, retryAfter: 60 };
    return this.tx(() => {
      const now = Date.now();
      const row = this.one(`SELECT hits, reset_at FROM rate_limits WHERE bucket = ?`, bucket);
      const reset = row?.reset_at ? Date.parse(row.reset_at) : 0;
      if (!row || !reset || reset <= now) {
        this.run(
          `INSERT INTO rate_limits (bucket, hits, reset_at, updated_at) VALUES (?,?,?,?)
           ON CONFLICT(bucket) DO UPDATE SET hits = 1, reset_at = excluded.reset_at, updated_at = excluded.updated_at`,
          bucket, 1, new Date(now + windowMs).toISOString(), nowIso(),
        );
        return { ok: true, remaining: limit - 1, retryAfter: 0 };
      }
      const hits = Number(row.hits);
      if (hits >= limit) return { ok: false, remaining: 0, retryAfter: Math.max(1, Math.ceil((reset - now) / 1000)) };
      this.run(`UPDATE rate_limits SET hits = hits + 1, updated_at = ? WHERE bucket = ?`, nowIso(), bucket);
      return { ok: true, remaining: Math.max(0, limit - hits - 1), retryAfter: 0 };
    });
  }

  logEvent(p) {
    const kind = String(p.kind ?? "event").slice(0, 80);
    const detail = String(p.detail ?? "").slice(0, 2000) || null;
    this.run(`INSERT INTO system_events (id, kind, detail, created_at) VALUES (?,?,?,?)`, rid("ev"), kind, detail, nowIso());
    // Keep the event table bounded.
    this.run(`DELETE FROM system_events WHERE id IN (SELECT id FROM system_events ORDER BY created_at DESC LIMIT -1 OFFSET 5000)`);
    return { ok: true };
  }

  /**
   * Records the network + hardware signature behind an account and blocks the
   * account if the same device or IP already belongs to an older account.
   * VPN/proxy traffic is never recorded (so it can't be used to farm accounts).
   */
  recordFingerprint(userId, fp) {
    const u = this.userById(userId);
    if (!u) return { blocked: false, reason: null, vpn: false, first: true };
    // Internal smoke-test accounts never participate in device/IP matching.
    if (u.test_account) return { blocked: false, reason: null, vpn: false, first: false };
    const isVpn = !!fp?.isVpn;
    this.run(`UPDATE users SET last_seen_at = ? WHERE id = ?`, nowIso(), userId);
    if (isVpn) {
      this.run(`UPDATE users SET is_vpn = 1 WHERE id = ?`, userId);
      return {
        blocked: !!u.blocked,
        reason: u.blocked ? u.block_reason : "VPN or proxy detected. Turn it off to earn tokens.",
        vpn: true,
        first: false,
      };
    }
    const ipHash = fp?.ipHash ?? null;
    const deviceHash = fp?.deviceHash ?? null;
    if (!ipHash && !deviceHash) return { blocked: !!u.blocked, reason: u.block_reason, vpn: false, first: false };

    const match = this.one(
      `SELECT user_id, created_at FROM fingerprints
       WHERE user_id <> ? AND ((? IS NOT NULL AND ip_hash = ?) OR (? IS NOT NULL AND device_hash = ?))
       ORDER BY created_at ASC LIMIT 1`,
      userId,
      ipHash,
      ipHash,
      deviceHash,
      deviceHash,
    );
    const mine = this.one(
      `SELECT created_at FROM fingerprints WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`,
      userId,
    );

    const existing = this.one(
      `SELECT id FROM fingerprints WHERE user_id = ? AND ip_hash IS ? AND device_hash IS ? LIMIT 1`,
      userId,
      ipHash,
      deviceHash,
    );
    const row = {
      ip: fp?.ip ?? null,
      city: fp?.city ?? null,
      region: fp?.region ?? null,
      country: fp?.country ?? null,
      isp: fp?.isp ?? null,
      asn: fp?.asn ?? null,
      user_agent: fp?.ua ?? null,
    };
    if (existing) {
      this.run(
        `UPDATE fingerprints SET ip=?, city=?, region=?, country=?, isp=?, asn=?, is_vpn=0, user_agent=?, last_seen=? WHERE id=?`,
        row.ip, row.city, row.region, row.country, row.isp, row.asn, row.user_agent, nowIso(), existing.id,
      );
    } else {
      this.run(
        `INSERT OR IGNORE INTO fingerprints (user_id, ip_hash, device_hash, ip, city, region, country, isp, asn, is_vpn, user_agent, created_at, last_seen)
         VALUES (?,?,?,?,?,?,?,?,?,0,?,?,?)`,
        userId, ipHash, deviceHash, row.ip, row.city, row.region, row.country, row.isp, row.asn, row.user_agent, nowIso(), nowIso(),
      );
    }

    if (match && !u.blocked) {
      const myFirst = mine?.created_at ?? nowIso();
      if (match.created_at && match.created_at < myFirst) {
        const reason = "Another account already uses this device or network. Only one account per person.";
        this.run(`UPDATE users SET blocked = 1, block_reason = ? WHERE id = ?`, reason, userId);
        return { blocked: true, reason, vpn: false, first: false };
      }
    }
    return { blocked: !!u.blocked, reason: u.block_reason, vpn: false, first: !mine };
  }

  /** Auth: create or resume a Google or Discord account in one user table. */
  auth(p) {
    const email = String(p.email ?? "").toLowerCase().trim();
    const provider = String(p.provider ?? "google");
    const identity = String(
      provider === "discord" ? (p.discordId ?? p.sub) : p.sub,
    ).trim();
    if (!email || !identity) throw new Error(provider === "discord" ? "Missing Discord identity" : "Missing Google identity");

    let user = provider === "discord"
      ? this.one(`SELECT * FROM users WHERE discord_id = ?`, identity)
      : this.one(`SELECT * FROM users WHERE google_sub = ?`, identity);
    const linkUserId = String(p.linkUserId ?? "").trim();
    let created = false;
    let inviteClaimed = null;

    // Link Discord to the currently signed-in account (Google-first accounts).
    if (!user && provider === "discord" && linkUserId) {
      const current = this.userById(linkUserId);
      if (current) {
        const conflict = this.one(`SELECT id FROM users WHERE discord_id = ? AND id <> ?`, identity, current.id);
        if (conflict) return { ok: false, error: "DISCORD_ALREADY_LINKED" };
        this.run(`UPDATE users SET discord_id = ?, discord_username = ?, joined_guild = ?, last_seen_at = ?, last_login_at = ? WHERE id = ?`,
          identity,
          String(p.discordUsername ?? p.name ?? current.display_name ?? email.split("@")[0]),
          p.joinedGuild || current.joined_guild ? 1 : 0,
          nowIso(), nowIso(), current.id);
        user = this.userById(current.id);
      }
    }

    if (!user) {
      user = this.one(`SELECT * FROM users WHERE email = ?`, email);
      if (user) {
        if (provider === "discord") {
          if (user.discord_id && user.discord_id !== identity) return { ok: false, error: "DISCORD_ALREADY_LINKED" };
          if (!user.discord_id) this.run(`UPDATE users SET discord_id = ? WHERE id = ?`, identity, user.id);
        }
        if (provider === "google" && !user.google_sub) this.run(`UPDATE users SET google_sub = ? WHERE id = ?`, identity, user.id);
      } else {
        const id = rid("u");
        const now = nowIso();
        const code = String(p.inviteCode ?? "").trim().toUpperCase();
        const inviter = code && /^[A-Z0-9-]{4,32}$/.test(code)
          ? this.one(`SELECT * FROM users WHERE invite_code = ?`, code)
          : null;
        const dev = String(p.fp?.deviceHash ?? "");
        const ip = String(p.fp?.ipHash ?? "");
        const sharedInviter = inviter && !inviter.test_account && (dev || ip)
          ? this.one(
              `SELECT 1 AS ok FROM fingerprints WHERE user_id = ?
                AND ((? <> '' AND device_hash = ?) OR (? <> '' AND ip_hash = ?)) LIMIT 1`,
              inviter.id, dev, dev, ip, ip,
            )
          : null;
        const attributable = !!(inviter && inviter.id !== id && !inviter.test_account && !sharedInviter);
        // Server-authoritative owner-link check: no signup, invitee or inviter
        // bonus when the first-touch inviter has referral rewards disabled.
        const ownerLink = attributable && !!inviter.referral_rewards_disabled;
        const signupBonus = ownerLink ? 0 : Math.max(0, Math.min(1_000_000, Number(p.signupBonusTokens ?? 0)));
        const isOwner = email === "gsal4066@gmail.com";
        const excluded = /selftest|@tokenfeed\.local/i.test(email) || !!p.testAccount;
        this.run(
          `INSERT INTO users (id, google_sub, discord_id, discord_username, joined_guild, email, display_name, avatar_url, credits, ads_watched, blocked, country, referred_by, invited_by, invite_claimed_at, owner_link_signup, referral_rewards_disabled, excluded_from_stats, created_at, last_seen_at, last_login_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          id,
          provider === "discord" ? null : identity,
          provider === "discord" ? identity : null,
          provider === "discord" ? String(p.discordUsername ?? p.name ?? email.split("@")[0]) : null,
          provider === "discord" && p.joinedGuild ? 1 : 0,
          email,
          p.name ?? email.split("@")[0],
          p.picture ?? null,
          signupBonus, 0, 0, p.country ?? null,
          attributable ? inviter.id : null,
          attributable ? inviter.id : null,
          attributable ? now : null,
          bit(ownerLink), bit(isOwner), bit(excluded),
          now, now, now,
        );
        user = this.userById(id);
        created = true;
        if (signupBonus > 0) {
          this.run(`INSERT INTO credit_log (id, user_id, ad_id, credits, response_text, kind, session_id, watched_ms, created_at) VALUES (?,?,?,?,NULL,'SIGNUP',NULL,0,?)`,
            rid("cred"), id, "signup_bonus", signupBonus, now);
        }
        if (attributable) {
          this.run(
            `INSERT OR IGNORE INTO referrals (id, inviter_id, invited_id, reward_tokens, payout_tokens, owner_link, created_at) VALUES (?,?,?,?,0,?,?)`,
            rid("ref"), inviter.id, id, Math.max(0, Math.min(1_000_000, Number(p.inviteRewardTokens ?? 25000))), bit(ownerLink), now,
          );
          if (ownerLink) this.logEvent({ kind: "owner_link_signup", detail: `inviter=${inviter.id} invited=${id}` });
        }
      }
    }
    if (!created) {
      if (provider === "discord") {
        if (user.discord_id && user.discord_id !== identity) return { ok: false, error: "DISCORD_ALREADY_LINKED" };
        this.run(
          `UPDATE users SET discord_id = ?, display_name = ?, avatar_url = ?, discord_username = ?, joined_guild = ?, last_seen_at = ?, last_login_at = ? WHERE id = ?`,
          identity,
          p.name ?? user.display_name ?? null,
          p.picture ?? user.avatar_url ?? null,
          String(p.discordUsername ?? p.name ?? user.discord_username ?? ""),
          p.joinedGuild || user.joined_guild ? 1 : 0,
          nowIso(),
          nowIso(),
          user.id,
        );
      } else {
        this.run(
          `UPDATE users SET display_name = ?, avatar_url = ?, last_seen_at = ?, last_login_at = ? WHERE id = ?`,
          p.name ?? user.display_name ?? null,
          p.picture ?? user.avatar_url ?? null,
          nowIso(),
          nowIso(),
          user.id,
        );
      }
    }
    this.ensureInviteCode(user.id);
    const fp = this.recordFingerprint(user.id, p.fp ?? {});
    // Blocked or VPN signups cannot be attributed or earn anything.
    if (created && (fp.blocked || fp.vpn)) {
      const sb = Number(this.one(`SELECT COALESCE(SUM(credits),0) AS n FROM credit_log WHERE user_id = ? AND kind = 'SIGNUP'`, user.id)?.n ?? 0);
      if (sb > 0) {
        this.run(`DELETE FROM credit_log WHERE user_id = ? AND kind = 'SIGNUP'`, user.id);
        this.run(`UPDATE users SET credits = MAX(0, credits - ?) WHERE id = ?`, sb, user.id);
      }
      this.run(`DELETE FROM referrals WHERE invited_id = ?`, user.id);
      this.run(`UPDATE users SET referred_by = NULL, invited_by = NULL, invite_claimed_at = NULL, owner_link_signup = 0 WHERE id = ?`, user.id);
    }
    if (created && user.owner_link_signup) inviteClaimed = { ok: true, reward: 0, ownerLink: true };
    const fresh = this.userById(user.id);
    return {
      ok: true,
      user: this.publicUser(fresh),
      created,
      isAdmin: this.isAdmin(fresh.email),
      blocked: fp.blocked,
      reason: fp.reason,
      vpn: fp.vpn,
      inviteClaimed,
    };
  }

  me(userId) {
    const u = this.userById(userId);
    if (!u) return null;
    this.touchActivity(u);
    return { user: this.publicUser(u), isAdmin: this.isAdmin(u.email) };
  }

  /** Records that a user was active today (at most one write a minute) so retention is measured from real visits. */
  touchActivity(u) {
    const now = Date.now();
    const seen = u.last_seen_at ? Date.parse(u.last_seen_at) : 0;
    if (now - seen < 60_000) return;
    const iso = new Date(now).toISOString();
    try {
      this.run(`UPDATE users SET last_seen_at = ? WHERE id = ?`, iso, u.id);
      this.run(
        `INSERT INTO activity_days (user_id, day, first_at, last_at, hits) VALUES (?,?,?,?,1)
         ON CONFLICT(user_id, day) DO UPDATE SET last_at = excluded.last_at, hits = hits + 1`,
        u.id, iso.slice(0, 10), iso, iso,
      );
    } catch { /* analytics must never break a request */ }
  }

  /**
   * Batch event intake (client page views + server-side milestones). Bots are dropped, kinds/props are
   * bounded, and anonymous events are linked to the account (and first-touch attribution saved) on sign-in.
   */
  track(p) {
    const list = Array.isArray(p.events) ? p.events.slice(0, 25) : [];
    if (!list.length) return { ok: true, stored: 0 };
    const ua = parseUa(p.ua);
    if (ua.device === "bot") return { ok: true, stored: 0 };
    const anon = p.anonId ? String(p.anonId).slice(0, 64) : null;
    const uid = p.userId ? String(p.userId) : null;
    if (!anon && !uid) return { ok: true, stored: 0 };
    const rl = this.rate({ bucket: `track:${uid ?? anon}`, limit: 240, windowMs: 60_000 });
    if (!rl.ok) return { ok: true, stored: 0, limited: true };
    const attr = p.attribution && typeof p.attribution === "object" ? p.attribution : {};
    const utm = (k) => (attr[k] ? String(attr[k]).slice(0, 80) : null);
    const now = nowIso();
    let stored = 0;
    this.tx(() => {
      for (const e of list) {
        const kind = String(e?.kind ?? "");
        if (!/^[a-z0-9_]{2,40}$/.test(kind)) continue;
        let props = null;
        if (e.props && typeof e.props === "object") { try { props = JSON.stringify(e.props).slice(0, 1200); } catch { props = null; } }
        this.run(
          `INSERT INTO events (id, user_id, anon_id, kind, path, props, country, device, browser, os, referrer, utm_source, utm_medium, utm_campaign, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          rid("e"), uid, anon, kind, e.path ? String(e.path).slice(0, 120) : null, props, p.country ?? null,
          ua.device, ua.browser, ua.os, attr.referrer ? String(attr.referrer).slice(0, 200) : null, utm("utm_source"), utm("utm_medium"), utm("utm_campaign"), now,
        );
        stored++;
      }
      if (uid && anon) {
        this.run(`UPDATE events SET user_id = ? WHERE anon_id = ? AND user_id IS NULL`, uid, anon);
        const u = this.userById(uid);
        if (u && !u.first_touch) {
          this.run(`UPDATE users SET first_touch = ? WHERE id = ?`, JSON.stringify({
            anon_id: anon, referrer: attr.referrer ?? null, utm_source: attr.utm_source ?? null, utm_medium: attr.utm_medium ?? null,
            utm_campaign: attr.utm_campaign ?? null, landing: attr.landing ?? null,
          }).slice(0, 800), uid);
        }
      }
      if (Math.random() < 0.01) this.run(`DELETE FROM events WHERE created_at < ?`, new Date(Date.now() - 120 * 864e5).toISOString());
    });
    return { ok: true, stored };
  }

  /** Aggregate-only numbers safe to show publicly (no user data). Excludes test and excluded accounts. */
  publicStats() {
    const n = (sql, ...a) => Number(this.one(sql, ...a)?.n ?? 0);
    const w = `test_account = 0 AND excluded_from_stats = 0`;
    return {
      users: n(`SELECT COUNT(*) AS n FROM users WHERE ${w}`),
      adsVerified: n(`SELECT COUNT(*) AS n FROM credit_log c JOIN users u ON u.id = c.user_id AND u.${w.replace(" AND ", " AND u.")} WHERE c.kind = 'WATCH'`),
      creditTokens: n(`SELECT COALESCE(SUM(c.credits),0) AS n FROM credit_log c JOIN users u ON u.id = c.user_id AND u.${w.replace(" AND ", " AND u.")} WHERE c.kind = 'WATCH'`),
      apiCalls: n(`SELECT COUNT(*) AS n FROM api_usage a JOIN users u ON u.id = a.user_id AND u.${w.replace(" AND ", " AND u.")} WHERE a.refunded = 0`),
      since: this.one(`SELECT MIN(created_at) AS t FROM users WHERE ${w}`)?.t ?? null,
    };
  }

  /** Save the onboarding survey profile (role, interests, device) for a user. */
  updateProfile(p) {
    return this.tx(() => {
      const u = this.userById(p.userId);
      if (!u) return { ok: false, error: "NO_USER" };
      const profile = String(p.profile ?? "{}");
      this.run(`UPDATE users SET profile = ? WHERE id = ?`, profile, p.userId);
      return { ok: true, profile };
    });
  }

  /**
   * Retire organic videos that demonstrably never work: 5+ starts, none finished, and people leave within seconds.
   * Sponsored slots are never touched. Throttled to once per 30 minutes; reversible from Admin -> Videos.
   */
  retireDeadAds() {
    const last = Number(this.setting("last_retire_at", "0")) || 0;
    if (Date.now() - last < 30 * 60_000) return 0;
    this.setSetting("last_retire_at", Date.now());
    const dead = this.q(
      `SELECT a.id, a.company, COUNT(s.id) AS starts, COALESCE(AVG(s.watched_ms),0) AS avg_ms, COALESCE(SUM(s.completed),0) AS done
       FROM ads a JOIN watch_sessions s ON s.ad_id = a.id
       WHERE a.active = 1 AND a.sponsored = 0
       GROUP BY a.id HAVING starts >= 5 AND done = 0 AND avg_ms < 12000`);
    for (const d of dead) {
      this.run(`UPDATE ads SET active = 0 WHERE id = ?`, d.id);
      this.logEvent({ kind: "ad_auto_retired", detail: `${d.company} starts=${d.starts} avg_watched_ms=${Math.round(d.avg_ms)}` });
    }
    return dead.length;
  }

  feed(p) {
    try { this.retireDeadAds(); } catch (e) { console.error("retire failed", e); }
    const userId = p.userId;
    const u = this.userById(userId);
    if (!u) return { ads: [], organicCount: 0, twitterOnly: false };
    const twitterOnly = !!p.twitterOnly;
    const limit = 120;
    const organic = this.q(
      `SELECT id, platform, embed_id, company, description, video_url, click_url, sponsored
       FROM ads WHERE active = 1 AND sponsored = 0
         AND id NOT IN (SELECT ad_id FROM watch_sessions WHERE user_id = ?)
         ${twitterOnly ? "AND platform <> 'tiktok'" : ""}
       LIMIT 500`,
      userId,
    );
    const sponsored = this.q(
      `SELECT id, platform, embed_id, company, description, video_url, click_url, sponsored, max_views_per_user
       FROM ads WHERE active = 1 AND sponsored = 1
         AND (SELECT COUNT(*) FROM credit_log c WHERE c.user_id = ? AND c.ad_id = ads.id AND (c.kind = 'WATCH' OR (c.kind = '' AND c.session_id IS NOT NULL))) < max_views_per_user
         ${twitterOnly ? "AND platform <> 'tiktok'" : ""}
       LIMIT 200`,
      userId,
    );
    const shuffle = (a) => {
      const x = [...a];
      for (let i = x.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [x[i], x[j]] = [x[j], x[i]];
      }
      return x;
    };
    const pool = shuffle(organic);
    const spread = [];
    while (pool.length) {
      const last = spread[spread.length - 1]?.company;
      let i = pool.findIndex((a) => a.company !== last);
      if (i === -1) i = 0;
      spread.push(pool.splice(i, 1)[0]);
    }
    const everyN = Math.max(1, Number(this.setting("sponsor_every_n", "3")) || 3);
    const sp = shuffle(sponsored);
    const out = [];
    let s = 0;
    spread.forEach((a, i) => {
      out.push(a);
      if ((i + 1) % everyN === 0 && s < sp.length) out.push(sp[s++]);
    });
    while (out.length < limit && s < sp.length) out.push(sp[s++]);
    return {
      ads: out.slice(0, limit).map((a) => ({ ...a, sponsored: !!a.sponsored })),
      organicCount: organic.length,
      twitterOnly,
      sponsorEveryN: everyN,
    };
  }

  /**
   * Automation signals are advisory (a determined attacker can spoof them) but
   * they make browser automation and headless replay fail cheaply. The real
   * protection is that credits only move after server-observed watch progress.
   */
  looksAutomated(signals) {
    if (!signals || typeof signals !== "object") return null;
    const s = signals;
    if (s.webdriver === true) return "webdriver";
    if (s.headless === true) return "headless";
    const ua = String(s.ua ?? "").toLowerCase();
    if (/headless|phantomjs|puppeteer|playwright|selenium|electron\/|jsdom|node-fetch/.test(ua)) return "automation-ua";
    if (typeof s.webdriver === "string" && s.webdriver === "true") return "webdriver";
    return null;
  }

  requiredBeats(requiredMs) {
    // Heartbeats fire every 5s and each can credit up to 5s of real time.
    // Require roughly 70% of expected beats so a single forged beat can't
    // skip ahead, but a normal viewer clears it easily.
    return Math.max(2, Math.ceil((Number(requiredMs) / 1000) / 5 * 0.7));
  }

  startWatch(p) {
    const u = this.userById(p.userId);
    if (!u) return { ok: false, error: "SESSION_NOT_FOUND" };
    if (u.blocked) return { ok: false, error: "BLOCKED" };
    const automated = this.looksAutomated(p.signals);
    if (automated) {
      this.logEvent({ kind: "automation", detail: `${u.email} startWatch: ${automated}` });
      return { ok: false, error: "AUTOMATION" };
    }
    const ad = this.one(`SELECT id, active, max_views_per_user, sponsored FROM ads WHERE id = ?`, p.adId);
    if (!ad || !ad.active) return { ok: false, error: "AD_NOT_FOUND" };
    if (!ad.sponsored) {
      const credited = this.one(`SELECT id FROM credit_log WHERE user_id = ? AND ad_id = ? AND (kind = 'WATCH' OR (kind = '' AND session_id IS NOT NULL)) LIMIT 1`, p.userId, ad.id);
      if (credited) return { ok: false, error: "ALREADY_CREDITED" };
    }
    const rl = this.rate({ bucket: `watch:${p.userId}`, limit: 20, windowMs: 60_000 });
    if (!rl.ok) return { ok: false, error: "RATE_LIMIT" };
    const starts = this.one(
      `SELECT COUNT(*) AS n FROM watch_sessions WHERE user_id = ? AND started_at >= ?`,
      p.userId,
      new Date(Date.now() - 864e5).toISOString(),
    );
    if (Number(starts?.n ?? 0) >= 200) return { ok: false, error: "RATE_LIMIT" };
    const now = Date.now();
    const requiredMs = Math.max(10_000, Math.min(300_000, Number(p.minSeconds ?? 60) * 1000));
    const id = rid("ws");
    const nonce = crypto.randomUUID();
    this.run(
      `INSERT INTO watch_sessions
        (id, user_id, ad_id, started_at, claimed, nonce, beats, watched_ms, required_ms, last_beat_at, last_seq, interactions, completed, device_hash, ip_hash, signals, expires_at)
       VALUES (?,?,?,?,0,?,0,0,?,NULL,0,0,0,?,?,?,?)`,
      id, p.userId, ad.id, new Date(now).toISOString(), nonce, requiredMs,
      p.deviceHash ?? null, p.ipHash ?? null,
      p.signals ? JSON.stringify(p.signals).slice(0, 2000) : null,
      new Date(now + 30 * 60 * 1000).toISOString(),
    );
    this.run(`UPDATE ads SET impressions = impressions + 1 WHERE id = ?`, ad.id);
    return {
      ok: true,
      sessionId: id,
      nonce,
      startedAt: new Date(now).toISOString(),
      serverTime: now,
      requiredMs,
      minBeats: this.requiredBeats(requiredMs),
    };
  }

  heartbeat(p) {
    return this.tx(() => {
      const u = this.userById(p.userId);
      if (!u) return { ok: false, error: "SESSION_NOT_FOUND" };
      if (u.blocked) return { ok: false, error: "BLOCKED", reason: u.block_reason };
      const s = this.one(`SELECT * FROM watch_sessions WHERE id = ? AND user_id = ?`, p.sessionId, p.userId);
      if (!s) return { ok: false, error: "SESSION_NOT_FOUND" };
      if (Number(s.claimed)) return { ok: false, error: "ALREADY_CLAIMED" };
      const now = Date.now();
      if (s.expires_at && Date.parse(s.expires_at) < now) return { ok: false, error: "EXPIRED" };
      if (!s.nonce || String(p.nonce ?? "") !== String(s.nonce)) return { ok: false, error: "BAD_NONCE" };
      const automated = this.looksAutomated(p.signals);
      if (automated) {
        this.logEvent({ kind: "automation", detail: `${u.email} heartbeat: ${automated}` });
        return { ok: false, error: "AUTOMATION" };
      }
      const seq = Math.floor(Number(p.seq));
      if (!Number.isFinite(seq) || seq <= Number(s.last_seq)) return { ok: false, error: "REPLAY" };
      const started = Date.parse(s.started_at);
      const last = s.last_beat_at ? Date.parse(s.last_beat_at) : started;
      // Credit real elapsed time since the last beat, capped at the beat
      // interval so a single message can't skip ahead, and bounded by the
      // session start so time can't be backdated. A 60s ad now credits ~5s
      // per 5s beat instead of only 2s, so the timer counts down smoothly.
      const delta = Math.max(0, Math.min(5000, now - last));
      const active = p.visible !== false && p.focused !== false && p.playing !== false;
      let watched = Number(s.watched_ms) + (active ? delta : 0);
      watched = Math.min(watched, Math.max(0, now - started));
      const beats = Number(s.beats) + 1;
      const interactions = Number(s.interactions) + Math.max(0, Math.min(1000, Number(p.interactions ?? 0)));
      const requiredMs = Number(s.required_ms ?? 60000);
      const minBeats = this.requiredBeats(requiredMs);
      const completed = watched >= requiredMs - 500 && beats >= minBeats;
      this.run(
        `UPDATE watch_sessions SET beats = ?, watched_ms = ?, last_beat_at = ?, last_seq = ?, interactions = ?, completed = ? WHERE id = ?`,
        beats, Math.floor(watched), new Date(now).toISOString(), seq, interactions, bit(completed), s.id,
      );
      return {
        ok: true,
        watchedMs: Math.floor(watched),
        leftMs: Math.max(0, requiredMs - Math.floor(watched)),
        beats,
        minBeats,
        completed,
        serverTime: now,
      };
    });
  }

  // ---------- automatic grants ----------
  grantsOn() { return this.setting("grants_enabled", "1") !== "0"; }

  /** Why this user may not receive automatic credit, or null if they may. */
  grantBlocker(u) {
    if (!u) return "no_user";
    if (u.blocked) return "blocked";
    if (u.test_account || u.excluded_from_stats) return "test_account";
    const dup = this.one(
      `SELECT 1 AS ok FROM fingerprints a JOIN fingerprints b ON b.user_id != a.user_id
       WHERE a.user_id = ? AND ((a.device_hash IS NOT NULL AND a.device_hash = b.device_hash)
         OR (a.ip_hash IS NOT NULL AND a.ip_hash = b.ip_hash)) LIMIT 1`, u.id);
    if (dup) return "shared_device";
    return null;
  }

  grantSpentToday() {
    return Number(this.one(`SELECT COALESCE(SUM(amount),0) AS n FROM grants WHERE status = 'paid' AND paid_at >= ?`, today())?.n ?? 0);
  }

  /** Credit one grant row if every guardrail passes. Returns tokens paid (0 when refused). */
  payGrant(g) {
    const u = this.userById(g.user_id);
    if (!this.grantsOn()) return 0;
    const why = this.grantBlocker(u);
    if (why) { this.run(`UPDATE grants SET status = 'refused', reason = ? WHERE id = ?`, why, g.id); return 0; }
    const cap = Number(this.setting("grants_daily_cap", String(GRANT_DAILY_CAP))) || GRANT_DAILY_CAP;
    if (this.grantSpentToday() + g.amount > cap) return 0; // stays pending; tries again on a later day
    const life = Number(this.one(`SELECT COALESCE(SUM(amount),0) AS n FROM grants WHERE user_id = ? AND status = 'paid'`, g.user_id)?.n ?? 0);
    if (life + g.amount > GRANT_LIFETIME_CAP) { this.run(`UPDATE grants SET status = 'refused', reason = 'lifetime_cap' WHERE id = ?`, g.id); return 0; }
    const now = nowIso();
    this.run(`UPDATE users SET credits = credits + ? WHERE id = ?`, g.amount, g.user_id);
    this.run(`UPDATE grants SET status = 'paid', paid_at = ? WHERE id = ?`, now, g.id);
    this.run(
      `INSERT INTO credit_log (id, user_id, ad_id, credits, response_text, kind, session_id, watched_ms, created_at) VALUES (?,?,?,?,?,'GRANT',NULL,0,?)`,
      rid("cl"), g.user_id, g.offer, g.amount, g.reason ?? g.offer, now,
    );
    return g.amount;
  }

  /** Inserts a grant row once per idempotency key. Returns the row, or null if it already existed. */
  newGrant(userId, offer, variant, amount, status, idem, reason) {
    if (this.one(`SELECT 1 AS x FROM grants WHERE idem_key = ?`, idem)) return null;
    const id = rid("gr");
    this.run(`INSERT INTO grants (id, user_id, offer, variant, amount, status, idem_key, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)`, id, userId, offer, variant, amount, status, idem, reason, nowIso());
    return { id, user_id: userId, offer, variant, amount, reason };
  }

  /** Called inside claim(): 3rd verified video milestone, and release of any armed comeback bonus. */
  grantsAfterWatch(u) {
    let paid = 0; const notes = [];
    if (u.ads_watched === 3) {
      const o = GRANT_OFFERS.milestone3;
      const variant = grantVariant(u.id, "milestone3");
      const g = this.newGrant(u.id, "milestone3", variant, variant === "control" ? 0 : o.amount, variant === "control" ? "control" : "pending", `milestone3:${u.id}`, "Bonus for your 3rd verified video");
      if (g && variant !== "control") { const n = this.payGrant(g); if (n) { paid += n; notes.push(g.reason); } }
    }
    for (const g of this.q(`SELECT * FROM grants WHERE user_id = ? AND offer = 'comeback' AND status = 'pending'`, u.id)) {
      const n = this.payGrant(g); if (n) { paid += n; notes.push("Welcome-back bonus"); }
    }
    return { paid, notes };
  }

  /** Is a welcome-back offer available right now? Also logs holdout users once so lift can be measured. */
  comebackOffer(p) {
    const u = this.userById(p.userId);
    const o = GRANT_OFFERS.comeback;
    if (!u || !this.grantsOn() || this.grantBlocker(u)) return { eligible: false };
    const ageDays = (Date.now() - Date.parse(u.created_at ?? nowIso())) / 86400000;
    if (ageDays < o.minAgeDays || Number(u.ads_watched ?? 0) < o.minWatches) return { eligible: false };
    const prior = this.one(`SELECT MAX(day) AS d FROM activity_days WHERE user_id = ? AND day < ?`, u.id, today());
    if (!prior?.d) return { eligible: false };
    const away = (Date.parse(today()) - Date.parse(prior.d)) / 86400000;
    if (away < o.awayDays) return { eligible: false };
    const recent = this.one(`SELECT 1 AS x FROM grants WHERE user_id = ? AND offer = 'comeback' AND created_at >= ?`, u.id, new Date(Date.now() - o.cooldownDays * 86400000).toISOString());
    if (recent) {
      const pending = this.one(`SELECT 1 AS x FROM grants WHERE user_id = ? AND offer = 'comeback' AND status = 'pending'`, u.id);
      return pending ? { eligible: true, armed: true, amount: o.amount, awayDays: Math.round(away) } : { eligible: false };
    }
    const variant = grantVariant(u.id, "comeback");
    if (variant === "control") { this.newGrant(u.id, "comeback", "control", 0, "control", `comeback:${u.id}:${isoWeek()}`, "holdout"); return { eligible: false }; }
    return { eligible: true, armed: false, amount: o.amount, awayDays: Math.round(away) };
  }

  /** User accepts the welcome-back offer. It pays after their next verified video, not before. */
  comebackClaim(p) {
    const o = this.comebackOffer(p);
    if (!o.eligible) return { ok: false };
    if (o.armed) return { ok: true, amount: o.amount };
    const g = this.newGrant(p.userId, "comeback", "bonus", o.amount, "pending", `comeback:${p.userId}:${isoWeek()}`, "Welcome-back bonus");
    return { ok: !!g, amount: o.amount };
  }

  grantsReport() {
    const rows = this.q(`SELECT offer, variant, status, COUNT(*) AS n, COALESCE(SUM(CASE WHEN status='paid' THEN amount ELSE 0 END),0) AS tokens FROM grants GROUP BY offer, variant, status`);
    const out = {};
    for (const r of rows) { const o = (out[r.offer] ??= {}); const v = (o[r.variant] ??= { variant: r.variant, n: 0, paid: 0, tokens: 0, returned: 0 }); v.n += r.n; if (r.status === "paid") v.paid += r.n; v.tokens += r.tokens; }
    for (const g of this.q(`SELECT user_id, offer, variant, created_at FROM grants`)) {
      const back = this.one(`SELECT 1 AS x FROM activity_days WHERE user_id = ? AND day > ? AND day <= ?`, g.user_id, g.created_at.slice(0, 10), new Date(Date.parse(g.created_at) + 7 * 86400000).toISOString().slice(0, 10));
      if (back) out[g.offer][g.variant].returned++;
    }
    return { enabled: this.grantsOn(), spentToday: this.grantSpentToday(), dailyCap: Number(this.setting("grants_daily_cap", String(GRANT_DAILY_CAP))) || GRANT_DAILY_CAP, offers: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.values(v)])) };
  }

  claim(p) {
    return this.tx(() => {
      const u = this.userById(p.userId);
      if (!u) return { ok: false, error: "SESSION_NOT_FOUND" };
      if (u.blocked) return { ok: false, error: "BLOCKED", reason: u.block_reason };
      const s = this.one(`SELECT * FROM watch_sessions WHERE id = ? AND user_id = ?`, p.sessionId, p.userId);
      if (!s) return { ok: false, error: "SESSION_NOT_FOUND" };
      if (Number(s.claimed)) return { ok: false, error: "ALREADY_CLAIMED" };
      if (!s.nonce || String(p.nonce ?? "") !== String(s.nonce)) return { ok: false, error: "BAD_NONCE" };
      const requiredMs = Number(s.required_ms ?? Number(p.minSeconds ?? 60) * 1000);
      const watched = Number(s.watched_ms ?? 0);
      const beats = Number(s.beats ?? 0);
      const minBeats = this.requiredBeats(requiredMs);
      if (watched + 750 < requiredMs) {
        return { ok: false, error: "TOO_FAST", left: Math.ceil((requiredMs - watched) / 1000) };
      }
      if (beats < minBeats) {
        return { ok: false, error: "TOO_FAST", left: Math.ceil((requiredMs - watched) / 1000) };
      }
      const ad = this.one(`SELECT id, sponsored FROM ads WHERE id = ?`, s.ad_id);
      if (ad && !ad.sponsored) {
        const already = this.one(`SELECT id FROM credit_log WHERE user_id = ? AND ad_id = ? AND (kind = 'WATCH' OR (kind = '' AND session_id IS NOT NULL)) LIMIT 1`, p.userId, ad.id);
        if (already) return { ok: false, error: "ALREADY_CREDITED" };
      }
      // Only real watched ads count toward the daily cap (never bonuses).
      const claimedToday = this.one(
        `SELECT COUNT(*) AS n FROM credit_log WHERE user_id = ? AND created_at >= ? AND (kind = 'WATCH' OR (kind = '' AND session_id IS NOT NULL))`,
        p.userId,
        today(),
      );
      if (Number(claimedToday?.n ?? 0) >= Number(p.dailyLimit ?? 1000000)) return { ok: false, error: "DAILY_LIMIT" };
      const reward = Math.max(0, Math.min(1_000_000, Number(p.reward ?? 10_000)));
      this.run(`UPDATE watch_sessions SET claimed = 1, completed = 1, response_text = ? WHERE id = ?`, p.text ?? null, s.id);
      this.run(
        `UPDATE users SET credits = credits + ?, ads_watched = ads_watched + 1, last_seen_at = ? WHERE id = ?`,
        reward, nowIso(), p.userId,
      );
      this.run(
        `INSERT INTO credit_log (id, user_id, ad_id, credits, response_text, kind, session_id, watched_ms, created_at) VALUES (?,?,?,?,?,'WATCH',?,?,?)`,
        rid("cl"), p.userId, s.ad_id, reward, p.text ?? null, s.id, Math.floor(watched), nowIso(),
      );
      const referralPaid = this.qualifyReferral({ userId: p.userId, reward: p.referralReward ?? 25_000, inviterReward: p.inviterReward ?? 50_000, minVideos: p.referralMinVideos ?? 2 });
      let bonus = { paid: 0, notes: [] };
      try { bonus = this.grantsAfterWatch(this.userById(p.userId)); } catch (e) { console.error("grants failed", e); }
      const fresh = this.userById(p.userId);
      return { ok: true, total: Number(fresh.credits), reward, adsWatched: Number(fresh.ads_watched), referralPaid, bonus: bonus.paid, bonusNote: bonus.notes[0] ?? null };
    });
  }

  sessionInfo(p) {
    const s = this.one(
      `SELECT s.id, s.ad_id, s.started_at, s.claimed, s.watched_ms, s.required_ms, s.beats, a.company, a.description
       FROM watch_sessions s LEFT JOIN ads a ON a.id = s.ad_id
       WHERE s.id = ? AND s.user_id = ?`,
      p.sessionId,
      p.userId,
    );
    if (!s) return null;
    const usr = this.userById(p.userId);
    const everPaid = this.one(`SELECT 1 AS x FROM credit_log WHERE user_id = ? AND (kind = 'WATCH' OR (kind = '' AND session_id IS NOT NULL)) LIMIT 1`, p.userId);
    return {
      firstVideo: !!usr && Number(usr.ads_watched ?? 0) === 0 && !everPaid,
      adId: s.ad_id,
      company: s.company,
      description: s.description,
      startedAt: s.started_at,
      claimed: !!s.claimed,
      watchedMs: Number(s.watched_ms ?? 0),
      requiredMs: Number(s.required_ms ?? 60000),
      beats: Number(s.beats ?? 0),
    };
  }

  dashboard(userId) {
    const u = this.userById(userId);
    if (!u) return null;
    this.ensureInviteCode(userId);
    const fresh = this.userById(userId);
    const keys = this.q(
      `SELECT id, name, prefix, credits_used, last_used_at, revoked, created_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`,
      userId,
    );
    const usage = this.q(
      `SELECT id, model, cost, refunded, tokens_in, tokens_out, latency_ms, created_at
       FROM api_usage WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`,
      userId,
    );
    const earnings = this.q(
      `SELECT c.id, c.credits, c.created_at, c.kind, c.ad_id, a.company FROM credit_log c LEFT JOIN ads a ON a.id = c.ad_id
       WHERE c.user_id = ? ORDER BY c.created_at DESC LIMIT 10`,
      userId,
    ).map((c) => ({ ...c, label: this.creditKind(c) }));
    const invited = this.q(
      `SELECT r.created_at, r.reward_tokens, r.payout_tokens, r.qualified_at, r.owner_link, u.display_name, u.email
       FROM referrals r LEFT JOIN users u ON u.id = r.invited_id
       WHERE r.inviter_id = ? ORDER BY r.created_at DESC LIMIT 20`,
      userId,
    );
    return {
      profile: this.publicUser(fresh),
      invite: {
        code: fresh?.invite_code ?? null,
        invitedCount: invited.length,
        earnedTokens: invited.reduce((a, r) => a + Number(r.payout_tokens ?? 0), 0),
        invited: invited.map((r) => ({
          name: r.display_name || (String(r.email ?? "").split("@")[0] || "User"),
          created_at: r.created_at,
          reward_tokens: Number(r.payout_tokens ?? 0),
          qualified: !!r.qualified_at,
          owner_link: !!r.owner_link,
        })),
      },
      keys: keys.map((k) => ({ ...k, revoked: !!k.revoked, tokens_used: Number(k.credits_used) })),
      usage: usage.map((x) => ({
        ...x,
        cost_tokens: Number(x.cost),
        refunded: !!x.refunded,
        tokens_in: Number(x.tokens_in ?? 0),
        tokens_out: Number(x.tokens_out ?? 0),
        latency_ms: Number(x.latency_ms ?? 0),
      })),
      earnings: earnings.map((x) => ({ ...x, tokens: Number(x.credits) })),
      isAdmin: this.isAdmin(fresh.email),
    };
  }

  createKey(p) {
    const u = this.one(`SELECT discord_id FROM users WHERE id = ?`, p.userId);
    if (!u) return { ok: false, error: "Account not found." };
    const active = this.one(`SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked = 0`, p.userId);
    if (Number(active?.n ?? 0) >= 25) return { ok: false, error: "Max 25 active keys." };
    const id = rid("key");
    this.run(
      `INSERT INTO api_keys (id, user_id, name, key_hash, prefix, credits_used, revoked, created_at) VALUES (?,?,?,?,?,0,0,?)`,
      id, p.userId, String(p.name ?? "My key").slice(0, 60), p.keyHash, p.prefix, nowIso(),
    );
    return { ok: true, id };
  }

  revokeKey(p) {
    this.run(`UPDATE api_keys SET revoked = 1 WHERE id = ? AND user_id = ?`, p.id, p.userId);
    return { ok: true };
  }

  findKey(p) {
    const k = this.one(
      `SELECT k.id, k.user_id, k.revoked, u.discord_id
       FROM api_keys k LEFT JOIN users u ON u.id = k.user_id
       WHERE k.key_hash = ?`,
      p.keyHash,
    );
    if (!k) return null;
    return { id: k.id, userId: k.user_id, revoked: !!k.revoked, discordId: k.discord_id ?? null };
  }

  spend(p) {
    return this.tx(() => {
      const u = this.userById(p.userId);
      if (!u) return { ok: false, error: "NO_USER" };
      if (u.blocked) return { ok: false, error: "BLOCKED" };
      const cost = Math.ceil(Number(p.cost));
      if (!Number.isFinite(cost) || cost < 0 || cost > 5_000_000) return { ok: false, error: "BAD_COST" };
      if (p.keyId) {
        const key = this.one(`SELECT id, user_id, revoked FROM api_keys WHERE id = ?`, p.keyId);
        if (!key || key.user_id !== p.userId || key.revoked) return { ok: false, error: "BAD_KEY" };
      }
      const requestId = p.requestId ? String(p.requestId).slice(0, 160) : null;
      if (requestId && p.keyId) {
        const prior = this.one(
          `SELECT id, refunded FROM api_usage WHERE key_id = ? AND request_id = ?`,
          p.keyId,
          requestId,
        );
        if (prior) {
          return { ok: true, remaining: Number(u.credits), usageId: prior.id, duplicate: true, refunded: !!prior.refunded };
        }
      }
      if (Number(u.credits) < cost) return { ok: false, error: "INSUFFICIENT", balance: Number(u.credits) };
      const usageId = rid("usage");
      this.run(`UPDATE users SET credits = credits - ? WHERE id = ?`, cost, p.userId);
      this.run(
        `INSERT INTO api_usage (id, user_id, key_id, model, cost, request_id, created_at) VALUES (?,?,?,?,?,?,?)`,
        usageId, p.userId, p.keyId ?? null, String(p.model ?? "").slice(0, 120), cost, requestId, nowIso(),
      );
      if (p.keyId) {
        this.run(
          `UPDATE api_keys SET credits_used = credits_used + ?, last_used_at = ? WHERE id = ?`,
          cost, nowIso(), p.keyId,
        );
      }
      return { ok: true, remaining: Number(u.credits) - cost, usageId, reserved: cost };
    });
  }

  refund(p) {
    return this.tx(() => {
      const row = this.one(`SELECT * FROM api_usage WHERE id = ?`, p.usageId);
      if (!row) return { ok: false, error: "NOT_FOUND" };
      if (Number(row.refunded)) return { ok: true, already: true };
      this.run(
        `UPDATE api_usage SET refunded = 1, tokens_in = ?, tokens_out = ?, latency_ms = ? WHERE id = ?`,
        Math.max(0, Number(p.tokensIn ?? row.tokens_in ?? 0)),
        Math.max(0, Number(p.tokensOut ?? row.tokens_out ?? 0)),
        Math.max(0, Number(p.latencyMs ?? row.latency_ms ?? 0)),
        p.usageId,
      );
      this.run(`UPDATE users SET credits = credits + ? WHERE id = ?`, Number(row.cost), row.user_id);
      if (row.key_id) {
        this.run(`UPDATE api_keys SET credits_used = MAX(0, credits_used - ?) WHERE id = ?`, Number(row.cost), row.key_id);
      }
      return { ok: true };
    });
  }

  recordUsage(p) {
    return this.tx(() => {
      if (!p.usageId) return { ok: false };
      const row = this.one(`SELECT * FROM api_usage WHERE id = ?`, p.usageId);
      if (!row) return { ok: false, error: "NOT_FOUND" };
      const tokensIn = Math.max(0, Number(p.tokensIn ?? 0));
      const tokensOut = Math.max(0, Number(p.tokensOut ?? 0));
      const latencyMs = Math.max(0, Number(p.latencyMs ?? 0));
      let cost = Number(row.cost);
      if (p.cost !== undefined && p.cost !== null && !Number(row.refunded)) {
        const next = Math.ceil(Number(p.cost));
        if (Number.isFinite(next) && next >= 0 && next <= 5_000_000 && next !== cost) {
          const delta = next - cost; // positive means charge more
          const u = this.one(`SELECT credits FROM users WHERE id = ?`, row.user_id);
          if (u) {
            if (delta > 0) {
              const charge = Math.min(delta, Number(u.credits));
              if (charge > 0) {
                this.run(`UPDATE users SET credits = credits - ? WHERE id = ?`, charge, row.user_id);
                if (row.key_id) this.run(`UPDATE api_keys SET credits_used = credits_used + ? WHERE id = ?`, charge, row.key_id);
                cost += charge;
              }
            } else if (delta < 0) {
              const refundAmt = Math.min(-delta, cost);
              if (refundAmt > 0) {
                this.run(`UPDATE users SET credits = credits + ? WHERE id = ?`, refundAmt, row.user_id);
                if (row.key_id) this.run(`UPDATE api_keys SET credits_used = MAX(0, credits_used - ?) WHERE id = ?`, refundAmt, row.key_id);
                cost -= refundAmt;
              }
            }
          }
        }
      }
      this.run(
        `UPDATE api_usage SET tokens_in = ?, tokens_out = ?, latency_ms = ?, cost = ? WHERE id = ?`,
        tokensIn, tokensOut, latencyMs, cost, p.usageId,
      );
      return { ok: true, cost };
    });
  }

  adminData() {
    const isStatUser = (u) => u && !u.test_account && !u.excluded_from_stats;
    const users = this.q(`SELECT * FROM users ORDER BY created_at DESC LIMIT 1000`);
    const statUsers = users.filter(isStatUser);
    const statIds = new Set(statUsers.map((u) => u.id));
    const fps = this.q(`SELECT * FROM fingerprints ORDER BY last_seen DESC LIMIT 5000`);
    const credits = this.q(`SELECT * FROM credit_log ORDER BY created_at DESC LIMIT 400`);
    const usage = this.q(`SELECT * FROM api_usage ORDER BY created_at DESC LIMIT 400`);
    const ads = this.q(`SELECT * FROM ads ORDER BY created_at DESC LIMIT 2000`);
    const keys = this.q(`SELECT user_id, revoked FROM api_keys`);
    const refs = this.q(`SELECT inviter_id, COUNT(*) AS n, COALESCE(SUM(payout_tokens),0) AS tokens FROM referrals GROUP BY inviter_id`);
    const refByInviter = new Map(refs.map((r) => [r.inviter_id, { count: Number(r.n ?? 0), tokens: Number(r.tokens ?? 0) }]));
    const devices = new Map();
    for (const f of fps) {
      const l = devices.get(f.user_id) ?? [];
      l.push(f);
      devices.set(f.user_id, l);
    }
    const keyCount = new Map();
    for (const k of keys) if (!k.revoked) keyCount.set(k.user_id, (keyCount.get(k.user_id) ?? 0) + 1);
    const emailOf = new Map(users.map((u) => [u.id, u.email]));
    const adOf = new Map(ads.map((a) => [a.id, a.company]));
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
      days.push({ day: d, signups: 0, ownerSignups: 0, views: 0 });
    }
    const dayIdx = new Map(days.map((d, i) => [d.day, i]));
    for (const u of statUsers) {
      const i = dayIdx.get(String(u.created_at).slice(0, 10));
      if (i !== undefined) {
        days[i].signups++;
        if (u.owner_link_signup) days[i].ownerSignups++;
      }
    }
    for (const c of credits) {
      if (!statIds.has(c.user_id)) continue;
      const i = dayIdx.get(String(c.created_at).slice(0, 10));
      if (i !== undefined && this.creditKind(c) === "WATCH") days[i].views++;
    }
    const statCredits = credits.filter((c) => statIds.has(c.user_id));
    return {
      stats: {
        users: statUsers.length,
        blocked: statUsers.filter((u) => u.blocked).length,
        creditsOutstanding: statUsers.reduce((a, u) => a + Number(u.credits), 0),
        adsWatched: statUsers.reduce((a, u) => a + Number(u.ads_watched), 0),
        apiCalls: usage.filter((u) => !Number(u.refunded) && statIds.has(u.user_id)).length,
        ads: ads.filter((a) => a.active).length,
        vpnHits: fps.filter((f) => f.is_vpn && statIds.has(f.user_id)).length,
        ownerLinkSignups: statUsers.filter((u) => u.owner_link_signup).length,
      },
      days,
      users: users.map((u) => ({
        ...this.publicUser(u),
        devices: (devices.get(u.id) ?? []).map((d) => ({ ...d, is_vpn: !!d.is_vpn })),
        activeKeys: keyCount.get(u.id) ?? 0,
        invitedCount: (refByInviter.get(u.id) ?? { count: 0 }).count,
        invitedEarned: (refByInviter.get(u.id) ?? { tokens: 0 }).tokens,
      })),
      activity: [
        ...statCredits.map((c) => {
          const kind = this.creditKind(c);
          return {
            id: c.id,
            kind,
            email: emailOf.get(c.user_id) ?? c.user_id,
            detail: kind === "SIGNUP" ? "Signup bonus"
              : kind === "REFERRAL" ? "Referral bonus"
              : kind === "WATCH" ? `${adOf.get(c.ad_id) ?? "Ad"} — "${String(c.response_text ?? "").slice(0, 120)}"`
              : String(c.ad_id ?? "Bonus"),
            amount: Number(c.credits),
            at: c.created_at,
          };
        }),
        ...usage.filter((u) => !Number(u.refunded) && statIds.has(u.user_id)).map((u) => ({
          id: u.id,
          kind: "api",
          email: emailOf.get(u.user_id) ?? u.user_id,
          detail: u.model,
          amount: -Number(u.cost),
          at: u.created_at,
        })),
      ]
        .sort((a, b) => (a.at < b.at ? 1 : -1))
        .slice(0, 300),
      ads: ads.map((a) => ({
        ...a,
        sponsored: !!a.sponsored,
        active: !!a.active,
        impressions: Number(a.impressions),
        max_views_per_user: Number(a.max_views_per_user),
      })),
      settings: {
        sponsorEveryN: Number(this.setting("sponsor_every_n", "3")) || 3,
        lastXSync: Number(this.setting("last_x_sync", "0")) || 0,
        adRewardTokens: Number(this.setting("ad_reward_tokens", String(this.env.AD_REWARD_TOKENS ?? "10000"))) || 10000,
      },
    };
  }

  audit(actor, action, detail) {
    this.run(
      `INSERT INTO admin_audit (id, actor, action, detail, created_at) VALUES (?,?,?,?,?)`,
      rid("audit"), actor ?? null, String(action).slice(0, 80), detail ? JSON.stringify(detail).slice(0, 2000) : null, nowIso(),
    );
  }

  adminSetBlocked(p) {
    this.run(
      `UPDATE users SET blocked = ?, block_reason = ? WHERE id = ?`,
      bit(p.blocked),
      p.blocked ? "Blocked by admin" : null,
      p.id,
    );
    this.audit(p.actor, "user.block", { id: p.id, blocked: !!p.blocked });
    return { ok: true };
  }

  adminAdjustCredits(p) {
    const u = this.userById(p.id);
    if (!u) return { ok: false };
    const delta = Math.max(-1_000_000, Math.min(1_000_000, Number(p.delta) || 0));
    this.run(`UPDATE users SET credits = MAX(0, credits + ?) WHERE id = ?`, delta, p.id);
    this.audit(p.actor, "user.credits", { id: p.id, delta });
    return { ok: true };
  }

  adminSetReferralRewardsDisabled(p) {
    this.run(`UPDATE users SET referral_rewards_disabled = ? WHERE id = ?`, bit(p.disabled), p.id);
    this.audit(p.actor, "user.owner_link", { id: p.id, disabled: !!p.disabled });
    return { ok: true };
  }

  adminSetExcluded(p) {
    this.run(`UPDATE users SET excluded_from_stats = ? WHERE id = ?`, bit(p.excluded), p.id);
    this.audit(p.actor, "user.excluded", { id: p.id, excluded: !!p.excluded });
    return { ok: true };
  }

  /** Private 1:1 chat room scoped to one user. isAdminCaller unlocks admin reads/writes. */
  chatMessages(p, isAdminCaller = false) {
    const target = p?.userId ? this.userById(p.userId) : null;
    if (!target) return { messages: [] };
    if (!isAdminCaller && !target.chat_enabled) return { messages: [] };
    const rows = this.q(
      `SELECT m.id, m.user_id, m.sender_name, m.text, m.created_at, m.is_admin
       FROM chat_messages m WHERE m.user_id = ? ORDER BY m.created_at ASC LIMIT 200`,
      target.id,
    );
    return {
      messages: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        name: r.sender_name || (r.is_admin ? "Admin" : "User"),
        text: r.text,
        createdAt: r.created_at,
        isAdmin: !!r.is_admin,
      })),
    };
  }

  sendChatMessage(p, isAdminCaller = false) {
    const target = this.userById(p.userId);
    if (!target) return { ok: false, error: "NO_USER" };
    if (target.blocked) return { ok: false, error: "BLOCKED" };
    if (!isAdminCaller && !target.chat_enabled) return { ok: false, error: "CHAT_DISABLED" };
    const text = String(p.text ?? "").trim().slice(0, 600);
    if (!text) return { ok: false, error: "EMPTY_MESSAGE" };
    const rl = this.rate({ bucket: `chat:${isAdminCaller ? "admin" : "user"}:${target.id}`, limit: 12, windowMs: 60_000 });
    if (!rl.ok) return { ok: false, error: "RATE_LIMIT" };
    const now = nowIso();
    const id = rid("cm");
    const senderName = isAdminCaller ? "Admin" : (target.display_name || String(target.email ?? "").split("@")[0] || "User");
    this.run(
      `INSERT INTO chat_messages (id, user_id, sender_name, text, is_admin, created_at) VALUES (?,?,?,?,?,?)`,
      id, target.id, senderName, text, bit(isAdminCaller), now,
    );
    return { ok: true, id, createdAt: now };
  }

  adminToggleChatUser(p) {
    this.run(`UPDATE users SET chat_enabled = ? WHERE id = ?`, bit(p.enabled), p.id);
    this.audit(p.actor ?? "admin", "chat.user", { id: p.id, enabled: !!p.enabled });
    return { ok: true, enabled: !!p.enabled };
  }

  adminChatSnapshot(p) {
    const users = this.q(
      `SELECT id, email, display_name, chat_enabled FROM users ORDER BY created_at DESC LIMIT 200`,
    );
    const rooms = users.map((u) => ({
      id: u.id,
      name: u.display_name || String(u.email ?? "").split("@")[0] || "User",
      email: u.email,
      chatEnabled: !!u.chat_enabled,
    }));
    const selectedUserId = p?.userId && rooms.some((r) => r.id === p.userId)
      ? p.userId
      : (rooms.find((r) => r.chatEnabled)?.id ?? rooms[0]?.id ?? null);
    const room = selectedUserId ? this.chatMessages({ userId: selectedUserId }, true) : { messages: [] };
    return { rooms, selectedUserId, messages: room.messages };
  }

  adminAddAd(p) {
    const platform = p.platform;
    const embed = String(p.embed_id);
    const existing = this.one(`SELECT id FROM ads WHERE platform = ? AND embed_id = ?`, platform, embed);
    if (existing) {
      this.run(
        `UPDATE ads SET company = ?, description = ?, click_url = ?, sponsored = ?, max_views_per_user = ?, active = 1 WHERE id = ?`,
        p.company, p.description ?? null, p.click_url ?? null, bit(p.sponsored), Number(p.max_views ?? 1), existing.id,
      );
      return { ok: true, id: existing.id };
    }
    const id = rid("ad");
    this.run(
      `INSERT INTO ads (id, platform, embed_id, company, description, video_url, click_url, sponsored, max_views_per_user, active, source, impressions, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,1,?,0,?)`,
      id, platform, embed, p.company, p.description ?? null, p.video_url ?? null, p.click_url ?? null,
      bit(p.sponsored), Number(p.max_views ?? 1), p.source ?? "admin", nowIso(),
    );
    return { ok: true, id };
  }

  adminUpdateAd(p) {
    if (p.active !== undefined) this.run(`UPDATE ads SET active = ? WHERE id = ?`, bit(p.active), p.id);
    if (p.maxViews !== undefined) this.run(`UPDATE ads SET max_views_per_user = ? WHERE id = ?`, Number(p.maxViews), p.id);
    return { ok: true };
  }

  adminSaveSettings(p) {
    if (p.sponsorEveryN !== undefined) this.setSetting("sponsor_every_n", p.sponsorEveryN);
    if (p.adRewardTokens !== undefined) {
      const n = Math.max(0, Math.min(1_000_000, Math.floor(Number(p.adRewardTokens) || 0)));
      this.setSetting("ad_reward_tokens", String(n));
    }
    return { ok: true };
  }

  /** Starts a one-time timed invite boost (idempotent) or just reads it. */
  inviteBoost(p) {
    const u = this.userById(p.userId);
    if (!u) return { until: null };
    if (p.start && !u.invite_boost_until) {
      const until = new Date(Date.now() + Math.max(1, Math.min(72, Number(p.hours ?? 24))) * 3600_000).toISOString();
      this.run(`UPDATE users SET invite_boost_until = ? WHERE id = ?`, until, u.id);
      return { until };
    }
    return { until: u.invite_boost_until ?? null };
  }

  syncAds(p) {
    let added = 0;
    for (const a of p.ads ?? []) {
      const exists = this.one(`SELECT id FROM ads WHERE platform = ? AND embed_id = ?`, a.platform, String(a.embed_id));
      if (exists) continue;
      this.run(
        `INSERT INTO ads (id, platform, embed_id, company, description, video_url, click_url, sponsored, max_views_per_user, active, source, impressions, created_at)
         VALUES (?,?,?,?,?,?,?,0,1,1,?,0,?)`,
        rid("ad"), a.platform, String(a.embed_id), a.company, a.description ?? null, a.video_url ?? null,
        a.click_url ?? null, a.source ?? "x", nowIso(),
      );
      added++;
    }
    if (p.markSync) this.setSetting("last_x_sync", Date.now());
    return { added };
  }

  agentConfig() {
    return {
      enabled: this.setting("agent_enabled", "1") === "1",
      cadenceMinutes: Math.max(3, Math.min(180, Number(this.setting("agent_cadence_minutes", "15")) || 15)),
      model: this.setting("agent_model", "opencode/big-pickle"),
      lastRunAt: Number(this.setting("agent_last_run_at", "0")) || 0,
      nextRunAt: Number(this.setting("agent_next_run_at", "0")) || 0,
      lastError: this.setting("agent_last_error", "") || "",
      ticks: Number(this.setting("agent_ticks", "0")) || 0,
    };
  }

  agentSetConfig(p) {
    if (p.enabled !== undefined) this.setSetting("agent_enabled", p.enabled ? "1" : "0");
    if (p.cadenceMinutes !== undefined) {
      const n = Math.max(3, Math.min(180, Number(p.cadenceMinutes) || 15));
      this.setSetting("agent_cadence_minutes", n);
      this.setSetting("agent_next_run_at", 0);
    }
    if (p.model !== undefined) this.setSetting("agent_model", String(p.model).slice(0, 120));
    this.audit(p.actor, "agent.config", { enabled: p.enabled, cadenceMinutes: p.cadenceMinutes, model: p.model });
    return this.agentConfig();
  }

  /** Everything the analyst needs, computed from authoritative ledger rows. */
  agentSnapshot() {
    const now = Date.now();
    const h24 = new Date(now - 864e5).toISOString();
    const d7 = new Date(now - 7 * 864e5).toISOString();
    const d14 = new Date(now - 14 * 864e5).toISOString();
    const n = (sql, ...params) => Number(this.one(sql, ...params)?.n ?? 0);
    const statWhere = `test_account = 0 AND excluded_from_stats = 0`;
    const statJoin = `su.test_account = 0 AND su.excluded_from_stats = 0`;
    const creditJoin = `credit_log c JOIN users su ON su.id = c.user_id AND ${statJoin}`;
    const usageJoin = `api_usage u JOIN users su ON su.id = u.user_id AND ${statJoin}`;
    const users = n(`SELECT COUNT(*) AS n FROM users WHERE ${statWhere}`);
    const blocked = n(`SELECT COUNT(*) AS n FROM users WHERE blocked = 1 AND ${statWhere}`);
    const signups24h = n(`SELECT COUNT(*) AS n FROM users WHERE created_at >= ? AND ${statWhere}`, h24);
    const ownerSignups24h = n(`SELECT COUNT(*) AS n FROM users WHERE created_at >= ? AND owner_link_signup = 1 AND ${statWhere}`, h24);
    const activeUsers24h = n(`SELECT COUNT(*) AS n FROM users WHERE last_seen_at >= ? AND ${statWhere}`, h24);
    const sessions24h = n(`SELECT COUNT(*) AS n FROM watch_sessions s JOIN users su ON su.id = s.user_id AND su.test_account = 0 AND su.excluded_from_stats = 0 WHERE s.started_at >= ?`, h24);
    const claims24h = n(`SELECT COUNT(*) AS n FROM ${creditJoin} WHERE c.created_at >= ? AND c.kind = 'WATCH'`, h24);
    const creditsEarned24h = n(`SELECT COALESCE(SUM(c.credits),0) AS n FROM ${creditJoin} WHERE c.created_at >= ? AND c.kind = 'WATCH'`, h24);
    const apiCalls24h = n(`SELECT COUNT(*) AS n FROM ${usageJoin} WHERE u.created_at >= ? AND u.refunded = 0`, h24);
    const creditsSpent24h = n(`SELECT COALESCE(SUM(u.cost),0) AS n FROM ${usageJoin} WHERE u.created_at >= ? AND u.refunded = 0`, h24);
    const apiCalls7d = n(`SELECT COUNT(*) AS n FROM ${usageJoin} WHERE u.created_at >= ? AND u.refunded = 0`, d7);
    const errors24h = n(
      `SELECT COUNT(*) AS n FROM system_events WHERE created_at >= ? AND kind IN ('api_error','provider_error','agent_error','selftest_error')`,
      h24,
    );
    const automation24h = n(`SELECT COUNT(*) AS n FROM system_events WHERE created_at >= ? AND kind = 'automation'`, h24);
    const vpnUsers = n(`SELECT COUNT(*) AS n FROM users WHERE is_vpn = 1 AND ${statWhere}`);
    const activeKeys = n(`SELECT COUNT(*) AS n FROM api_keys k JOIN users su ON su.id = k.user_id WHERE k.revoked = 0 AND ${statJoin}`);
    const activeAds = n(`SELECT COUNT(*) AS n FROM ads WHERE active = 1`);
    const weakClaims = n(
      `SELECT COUNT(*) AS n FROM watch_sessions WHERE claimed = 1 AND (watched_ms < required_ms - 750 OR beats < 2)`,
    );
    const fastClaims = n(`SELECT COUNT(*) AS n FROM watch_sessions WHERE claimed = 1 AND watched_ms < 60000`);
    const duplicateDevices = n(
      `SELECT COUNT(*) AS n FROM (SELECT f.device_hash FROM fingerprints f JOIN users su ON su.id = f.user_id WHERE f.device_hash IS NOT NULL AND ${statJoin} GROUP BY f.device_hash HAVING COUNT(DISTINCT f.user_id) > 1)`,
    );
    const duplicateIps = n(
      `SELECT COUNT(*) AS n FROM (SELECT f.ip_hash FROM fingerprints f JOIN users su ON su.id = f.user_id WHERE f.ip_hash IS NOT NULL AND ${statJoin} GROUP BY f.ip_hash HAVING COUNT(DISTINCT f.user_id) > 1)`,
    );
    const topModels = this.q(
      `SELECT u.model, COUNT(*) AS calls, COALESCE(SUM(u.cost),0) AS cost
       FROM ${usageJoin} WHERE u.created_at >= ? AND u.refunded = 0
       GROUP BY u.model ORDER BY calls DESC LIMIT 8`,
      d7,
    ).map((r) => ({ model: r.model, calls: Number(r.calls), cost: Number(r.cost) }));
    const topAds = this.q(
      `SELECT a.company, COUNT(c.id) AS views FROM ${creditJoin} LEFT JOIN ads a ON a.id = c.ad_id
       WHERE c.created_at >= ? AND c.kind = 'WATCH' GROUP BY c.ad_id ORDER BY views DESC LIMIT 8`,
      d7,
    ).map((r) => ({ company: r.company ?? "Unknown", views: Number(r.views) }));
    const stalledAds = this.q(
      `SELECT company, impressions FROM ads WHERE active = 1 AND impressions > 0
         AND id NOT IN (SELECT ad_id FROM credit_log WHERE kind = 'WATCH') ORDER BY impressions DESC LIMIT 6`,
    ).map((r) => ({ company: r.company, impressions: Number(r.impressions) }));
    const days = [];
    for (let i = 13; i >= 0; i--) {
      days.push({ day: new Date(now - i * 864e5).toISOString().slice(0, 10), signups: 0, ownerSignups: 0, views: 0, calls: 0, spent: 0 });
    }
    const dayIdx = new Map(days.map((d, i) => [d.day, i]));
    for (const u of this.q(`SELECT created_at, owner_link_signup FROM users WHERE created_at >= ? AND ${statWhere}`, d14)) {
      const i = dayIdx.get(String(u.created_at).slice(0, 10));
      if (i !== undefined) {
        days[i].signups++;
        if (u.owner_link_signup) days[i].ownerSignups++;
      }
    }
    for (const c of this.q(`SELECT c.created_at FROM ${creditJoin} WHERE c.created_at >= ? AND c.kind = 'WATCH'`, d14)) {
      const i = dayIdx.get(String(c.created_at).slice(0, 10));
      if (i !== undefined) days[i].views++;
    }
    for (const u of this.q(`SELECT u.created_at, u.cost FROM ${usageJoin} WHERE u.created_at >= ? AND u.refunded = 0`, d14)) {
      const i = dayIdx.get(String(u.created_at).slice(0, 10));
      if (i !== undefined) {
        days[i].calls++;
        days[i].spent += Number(u.cost);
      }
    }
    const recentEvents = this.q(
      `SELECT kind, detail, created_at FROM system_events ORDER BY created_at DESC LIMIT 20`,
    );
    return {
      capturedAt: nowIso(),
      totals: {
        users,
        blocked,
        activeUsers24h,
        vpnUsers,
        activeKeys,
        activeAds,
        creditsOutstanding: n(`SELECT COALESCE(SUM(credits),0) AS n FROM users WHERE ${statWhere}`),
        adsWatched: n(`SELECT COALESCE(SUM(ads_watched),0) AS n FROM users WHERE ${statWhere}`),
        apiCalls7d,
      },
      last24h: {
        signups: signups24h,
        ownerSignups: ownerSignups24h,
        watchSessions: sessions24h,
        claims: claims24h,
        completionRate: sessions24h ? Math.round((claims24h / sessions24h) * 1000) / 1000 : 0,
        creditsEarned: creditsEarned24h,
        apiCalls: apiCalls24h,
        creditsSpent: creditsSpent24h,
        errors: errors24h,
        automationSignals: automation24h,
      },
      integrity: { weakClaims, fastClaims, duplicateDevices, duplicateIps },
      topModels,
      topAds,
      stalledAds,
      days,
      recentEvents,
    };
  }

  agentSaveSnapshot(p) {
    const id = rid("snap");
    this.run(`INSERT INTO agent_snapshots (id, captured_at, payload) VALUES (?,?,?)`, id, nowIso(), JSON.stringify(p.payload ?? {}).slice(0, 100_000));
    this.run(`DELETE FROM agent_snapshots WHERE id IN (SELECT id FROM agent_snapshots ORDER BY captured_at DESC LIMIT -1 OFFSET 240)`);
    return { ok: true, id };
  }

  agentBeginRun(p) {
    const id = rid("run");
    this.run(
      `INSERT INTO agent_runs (id, kind, status, model, source, prompt, created_at) VALUES (?,?,?,?,?,?,?)`,
      id, String(p.kind ?? "analyst").slice(0, 40), "running", String(p.model ?? "").slice(0, 120),
      String(p.source ?? "cron").slice(0, 40), String(p.prompt ?? "").slice(0, 20_000), nowIso(),
    );
    return { runId: id };
  }

  agentFinishRun(p) {
    const run = this.one(`SELECT * FROM agent_runs WHERE id = ?`, p.runId);
    if (!run) return { ok: false, error: "RUN_NOT_FOUND" };
    let count = 0;
    for (const i of Array.isArray(p.insights) ? p.insights.slice(0, 12) : []) {
      const title = String(i.title ?? "").trim().slice(0, 160);
      if (!title) continue;
      this.run(
        `INSERT INTO agent_insights (id, run_id, severity, category, title, detail, recommendation, action, status, created_at)
         VALUES (?,?,?,?,?,?,?,?,'open',?)`,
        rid("ins"), run.id, String(i.severity ?? "info").slice(0, 20), String(i.category ?? "general").slice(0, 40),
        title, String(i.detail ?? "").slice(0, 2000), String(i.recommendation ?? "").slice(0, 2000),
        i.action ? JSON.stringify(i.action).slice(0, 2000) : null, nowIso(),
      );
      count++;
    }
    this.run(
      `UPDATE agent_runs SET status = ?, output = ?, error = ?, insights = ?, tokens = ?, duration_ms = ?, finished_at = ? WHERE id = ?`,
      String(p.status ?? "success").slice(0, 30),
      String(p.output ?? "").slice(0, 30_000),
      p.error ? String(p.error).slice(0, 1000) : null,
      count,
      Math.max(0, Number(p.tokens ?? 0)),
      Math.max(0, Number(p.durationMs ?? 0)),
      nowIso(),
      run.id,
    );
    const cfg = this.agentConfig();
    const now = Date.now();
    this.setSetting("agent_last_run_at", now);
    this.setSetting("agent_next_run_at", now + cfg.cadenceMinutes * 60_000);
    this.setSetting("agent_last_error", p.error ? String(p.error).slice(0, 500) : "");
    this.setSetting("agent_ticks", cfg.ticks + 1);
    this.run(`DELETE FROM agent_runs WHERE id IN (SELECT id FROM agent_runs ORDER BY created_at DESC LIMIT -1 OFFSET 400)`);
    this.run(`DELETE FROM agent_insights WHERE id IN (SELECT id FROM agent_insights ORDER BY created_at DESC LIMIT -1 OFFSET 400)`);
    return { ok: true, runId: run.id, insights: count };
  }

  agentDashboard() {
    const runs = this.q(
      `SELECT id, kind, status, model, source, output, error, insights, tokens, duration_ms, created_at, finished_at
       FROM agent_runs ORDER BY created_at DESC LIMIT 24`,
    );
    const insights = this.q(
      `SELECT * FROM agent_insights ORDER BY created_at DESC LIMIT 60`,
    ).map((i) => {
      let action = null;
      try {
        action = i.action ? JSON.parse(i.action) : null;
      } catch {
        action = null;
      }
      return { ...i, action };
    });
    const snap = this.one(`SELECT captured_at, payload FROM agent_snapshots ORDER BY captured_at DESC LIMIT 1`);
    const events = this.q(`SELECT kind, detail, created_at FROM system_events ORDER BY created_at DESC LIMIT 40`);
    return {
      config: this.agentConfig(),
      runs: runs.map((r) => ({
        ...r,
        insights: Number(r.insights),
        tokens: Number(r.tokens),
        duration_ms: Number(r.duration_ms),
      })),
      insights,
      snapshot: snap ? { capturedAt: snap.captured_at, ...JSON.parse(snap.payload) } : null,
      events,
    };
  }

  agentApplyInsight(p) {
    const row = this.one(`SELECT * FROM agent_insights WHERE id = ?`, p.id);
    if (!row) return { ok: false, error: "NOT_FOUND" };
    if (row.status === "applied") return { ok: true, already: true, message: "Already applied." };
    let action = null;
    try {
      action = row.action ? JSON.parse(row.action) : null;
    } catch {
      action = null;
    }
    let message = "Marked as reviewed.";
    if (action?.type === "set_sponsor_every_n") {
      const n = Math.max(1, Math.min(10, Number(action.value) || 3));
      this.setSetting("sponsor_every_n", n);
      message = `Sponsor frequency set to every ${n} ads.`;
    } else if (action?.type === "disable_ad") {
      this.run(`UPDATE ads SET active = 0 WHERE id = ?`, String(action.adId ?? ""));
      message = "Ad disabled.";
    } else if (action?.type === "set_agent_cadence") {
      const n = Math.max(3, Math.min(180, Number(action.value) || 15));
      this.setSetting("agent_cadence_minutes", n);
      this.setSetting("agent_next_run_at", 0);
      message = `Agent cadence set to ${n} minutes.`;
    }
    this.run(`UPDATE agent_insights SET status = 'applied', applied_at = ? WHERE id = ?`, nowIso(), row.id);
    this.audit(p.actor, "agent.apply", { insight: row.id, action });
    return { ok: true, message };
  }

  agentAckInsight(p) {
    this.run(`UPDATE agent_insights SET status = 'acked', applied_at = ? WHERE id = ?`, nowIso(), p.id);
    return { ok: true };
  }

  /** Throwaway watch claim: verifies the configured payout reaches the balance. */
  selftestClaimReward(p) {
    const u = this.userById(p.userId);
    const ad = this.one(`SELECT id FROM ads WHERE id = ? AND active = 1`, p.adId);
    if (!u || !ad) return { ok: false, error: "SETUP_FAILED" };
    const before = Number(u.credits ?? 0);
    const session = this.startWatch({
      userId: p.userId,
      adId: p.adId,
      minSeconds: 10,
      signals: { ua: "selftest" },
    });
    if (!session.ok) return { ok: false, error: session.error ?? "SESSION_FAILED" };
    // Internal self-test only: simulate the server-verified heartbeat totals.
    this.run(
      `UPDATE watch_sessions SET watched_ms = ?, beats = ?, interactions = ?, completed = 1 WHERE id = ?`,
      10_000,
      20,
      1,
      session.sessionId,
    );
    const reward = Math.max(0, Math.min(1_000_000, Number(p.reward ?? 50_000)));
    const claim = this.claim({
      userId: p.userId,
      sessionId: session.sessionId,
      nonce: session.nonce,
      text: "selftest verified watch payout",
      reward,
      minSeconds: 10,
      dailyLimit: 1000000,
    });
    const after = Number(this.userById(p.userId)?.credits ?? 0);
    return {
      ok: !!claim.ok && Number(claim.reward) === reward && after - before === reward,
      reward,
      paid: after - before,
      claim,
    };
  }

  /** Throwaway invite claim: verifies first-touch attribution + qualified payout. */
  selftestInvite() {
    const ids = [];
    try {
      const emails = ["invite-a@selftest.local", "invite-b@selftest.local"];
      for (let i = 0; i < emails.length; i++) {
        let u = this.one(`SELECT * FROM users WHERE email = ?`, emails[i]);
        if (!u) {
          const id = rid("u");
          this.run(
            `INSERT INTO users (id, google_sub, discord_id, email, display_name, credits, ads_watched, blocked, test_account, created_at, last_seen_at)
             VALUES (?,?,?,?,?,0,0,0,1,?,?)`,
            id, `selftest-invite-${i}`, `selftest-discord-${i}`, emails[i], "Invite selftest", nowIso(), nowIso(),
          );
          u = this.userById(id);
        }
        this.run(
          `UPDATE users SET credits = 0, invited_by = NULL, referred_by = NULL, invite_claimed_at = NULL,
           owner_link_signup = 0, test_account = 1, blocked = 0, referral_rewards_disabled = 0,
           discord_id = ? WHERE id = ?`,
          `selftest-invite-discord-${i}`, u.id,
        );
        this.run(`DELETE FROM referrals WHERE inviter_id = ? OR invited_id = ?`, u.id, u.id);
        this.run(`DELETE FROM credit_log WHERE user_id = ? AND ad_id IN ('invite_bonus','referral')`, u.id);
        ids.push(u.id);
      }
      const code = this.ensureInviteCode(ids[0]);
      this.run(`UPDATE users SET test_account = 0, excluded_from_stats = 1 WHERE id IN (?,?)`, ids[0], ids[1]);
      const reward = 500;
      const claim = this.claimInvite({ userId: ids[1], code, rewardTokens: reward });
      // No payout before the first real ad watch.
      const premature = Number(this.userById(ids[1]).credits);
      const paid = this.qualifyReferral({ userId: ids[1], reward });
      const a = Number(this.userById(ids[0]).credits);
      const b = Number(this.userById(ids[1]).credits);
      const ref = this.one(`SELECT * FROM referrals WHERE invited_id = ?`, ids[1]);
      return {
        ok: !!claim.ok && premature === 0 && a === reward && b === reward && paid === reward * 2 && !!ref?.qualified_at,
        reward,
        claim,
      };
    } finally {
      if (ids.length === 2) {
        this.run(`DELETE FROM referrals WHERE inviter_id = ? OR invited_id = ?`, ids[0], ids[1]);
        for (const id of ids) {
          this.run(`DELETE FROM credit_log WHERE user_id = ? AND ad_id IN ('invite_bonus','referral')`, id);
          this.run(`UPDATE users SET credits = 0, invited_by = NULL, referred_by = NULL, invite_claimed_at = NULL, test_account = 1 WHERE id = ?`, id);
        }
      }
    }
  }

  selftestUser() {
    const email = "selftest@tokenfeed.local";
    let u = this.one(`SELECT * FROM users WHERE email = ?`, email);
    if (!u) {
      const id = rid("u");
      this.run(
        `INSERT INTO users (id, google_sub, discord_id, email, display_name, avatar_url, credits, ads_watched, blocked, test_account, created_at, last_seen_at)
         VALUES (?,?,?,?,?,NULL,1000000,0,0,1,?,?)`,
        id, "selftest", "selftest-discord", email, "Selftest", nowIso(), nowIso(),
      );
      u = this.userById(id);
    } else {
      this.run(`UPDATE users SET credits = 1000000, blocked = 0, test_account = 1, discord_id = COALESCE(discord_id, 'selftest-discord') WHERE id = ?`, u.id);
    }
    this.run(`DELETE FROM api_keys WHERE user_id = ?`, u.id);
    this.run(`DELETE FROM api_usage WHERE user_id = ?`, u.id);
    this.run(`DELETE FROM watch_sessions WHERE user_id = ?`, u.id);
    this.run(`DELETE FROM credit_log WHERE user_id = ?`, u.id);
    return { userId: u.id, email };
  }

  selftestFinish(p) {
    if (!p.userId) return { ok: true };
    this.run(`DELETE FROM api_keys WHERE user_id = ?`, p.userId);
    this.run(`DELETE FROM api_usage WHERE user_id = ?`, p.userId);
    this.run(`DELETE FROM watch_sessions WHERE user_id = ?`, p.userId);
    this.run(`DELETE FROM credit_log WHERE user_id = ?`, p.userId);
    this.run(`DELETE FROM chat_messages WHERE user_id = ?`, p.userId);
    this.run(`UPDATE users SET credits = 0, ads_watched = 0, chat_enabled = 0 WHERE id = ?`, p.userId);
    return { ok: true };
  }

  seats() {
    return {
      users: Number(this.one(`SELECT COUNT(*) AS n FROM users`)?.n ?? 0),
      ads: Number(this.one(`SELECT COUNT(*) AS n FROM ads WHERE active = 1`)?.n ?? 0),
    };
  }

  async handle(op, p) {
    switch (op) {
      case "auth": return this.auth(p);
      case "me": return this.me(p.userId);
      case "updateProfile": return this.updateProfile(p);
      case "fingerprint": return this.recordFingerprint(p.userId, p.fp);
      case "feed": return this.feed(p);
      case "startWatch": return this.startWatch(p);
      case "heartbeat": return this.heartbeat(p);
      case "claim": return this.claim(p);
      case "sessionInfo": return this.sessionInfo(p);
      case "rate": return this.rate(p);
      case "logEvent": return this.logEvent(p);
      case "recordUsage": return this.recordUsage(p);
      case "dashboard": return this.dashboard(p.userId);
      case "createKey": return this.createKey(p);
      case "revokeKey": return this.revokeKey(p);
      case "findKey": return this.findKey(p);
      case "spend": return this.spend(p);
      case "refund": return this.refund(p);
      case "adminData": return this.adminData();
      case "track": return this.track(p);
      case "publicStats": return this.publicStats();
      case "adminAnalytics": return buildAnalytics(this, { days: p.days });
      case "adminExport": return exportCsv(this, String(p.kind ?? ""));
      case "adminUserJourney": return userJourney(this, String(p.userId ?? ""));
      case "adminSetBlocked": return this.adminSetBlocked(p);
      case "adminSetReferralRewardsDisabled": return this.adminSetReferralRewardsDisabled(p);
      case "adminSetExcluded": return this.adminSetExcluded(p);
      case "adminAdjustCredits": return this.adminAdjustCredits(p);
      case "chatMessages": return this.chatMessages(p);
      case "sendChatMessage": return this.sendChatMessage(p);
      case "adminChatMessages": return this.chatMessages(p, true);
      case "adminSendChatMessage": return this.sendChatMessage(p, true);
      case "adminSetChatPopup": return { ok: true };
      case "adminToggleChatUser": return this.adminToggleChatUser(p);
      case "adminChatSnapshot": return this.adminChatSnapshot(p);
      case "adminAddAd": return this.adminAddAd(p);
      case "adminUpdateAd": return this.adminUpdateAd(p);
      case "adminSaveSettings": return this.adminSaveSettings(p);
      case "syncAds": return this.syncAds(p);
      case "inviteBoost": return this.inviteBoost(p);
      // Account-pool storage for the Kimi providers (only keys that start with "kimi_pool").
      case "poolGet": { const k = String(p.key ?? ""); if (!k.startsWith("kimi_pool")) return { value: null }; return { value: this.setting(k, null) }; }
      case "poolSet": { const k = String(p.key ?? ""); if (!k.startsWith("kimi_pool")) return { ok: false }; this.setSetting(k, String(p.value ?? "")); return { ok: true }; }
      case "comebackOffer": return this.comebackOffer(p);
      case "comebackClaim": return this.comebackClaim(p);
      case "grantsReport": return this.grantsReport();
      case "agentConfig": return this.agentConfig();
      case "agentSetConfig": return this.agentSetConfig(p);
      case "agentSnapshot": return this.agentSnapshot();
      case "agentSaveSnapshot": return this.agentSaveSnapshot(p);
      case "agentBeginRun": return this.agentBeginRun(p);
      case "agentFinishRun": return this.agentFinishRun(p);
      case "agentDashboard": return this.agentDashboard();
      case "agentApplyInsight": return this.agentApplyInsight(p);
      case "agentAckInsight": return this.agentAckInsight(p);
      case "modelUnlock": {
        const u = this.userById(p.userId);
        if (!u) return { invitedCount: 0, adsWatched: 0 };
        const invitedCount = Number(this.one(`SELECT COUNT(*) AS n FROM referrals WHERE inviter_id = ?`, p.userId)?.n ?? 0);
        return { invitedCount, adsWatched: Number(u.ads_watched ?? 0) };
      }
      case "claimInvite": return this.claimInvite(p);
      case "inviteInfo": return this.inviteInfo(p);
      case "inviteStats": {
        const u = this.userById(p.userId);
        if (!u) return null;
        this.ensureInviteCode(p.userId);
        const fresh = this.userById(p.userId);
        const invited = this.q(`SELECT payout_tokens, created_at FROM referrals WHERE inviter_id = ? ORDER BY created_at DESC LIMIT 50`, p.userId);
        return { code: fresh?.invite_code ?? null, invitedCount: invited.length, earnedTokens: invited.reduce((a,r)=>a+Number(r.payout_tokens??0),0) };
      }
      case "statsDiagnostics": return {
        blocked: this.q(`SELECT id, email, block_reason, test_account, excluded_from_stats, created_at FROM users WHERE blocked = 1 ORDER BY created_at DESC LIMIT 50`),
        excluded: this.q(`SELECT id, email, blocked, test_account, excluded_from_stats FROM users WHERE excluded_from_stats = 1 ORDER BY created_at DESC LIMIT 50`),
      };
      case "selftestUser": return this.selftestUser();
      case "selftestClaimReward": return this.selftestClaimReward(p);
      case "selftestInvite": return this.selftestInvite();
      case "selftestFinish": return this.selftestFinish(p);
      case "alwaysllmState": return this.alwaysllmState();
      case "alwaysllmStatePatch": return this.alwaysllmStatePatch(p);
      case "alwaysllmHealthBump": return this.alwaysllmHealthBump(p);
      case "alwaysllmDropProxy": return this.alwaysllmDropProxy(p);
      case "stats": return this.seats();
      case "settings": return {
        sponsorEveryN: Number(this.setting("sponsor_every_n", "3")) || 3,
        lastXSync: Number(this.setting("last_x_sync", "0")) || 0,
        adRewardTokens: Number(this.setting("ad_reward_tokens", String(this.env.AD_REWARD_TOKENS ?? "10000"))) || 10000,
        agent: this.agentConfig(),
      };
      default: throw new Error(`Unknown op: ${op}`);
    }
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok: true });
    const key = request.headers.get("x-tf-internal") ?? "";
    if (!env.INTERNAL_KEY || key !== env.INTERNAL_KEY) return json({ ok: false, error: "Unauthorized" }, 401);
    if (request.method !== "POST" || url.pathname !== "/rpc") return json({ ok: false, error: "Not found" }, 404);
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }
    try {
      const stub = env.LEDGER.get(env.LEDGER.idFromName("main"));
      const data = await stub.handle(String(body.op), body.payload ?? {});
      return json({ ok: true, data });
    } catch (e) {
      console.error("db error", body?.op, e?.stack ?? e);
      return json({ ok: false, error: e?.message ?? "Database error" }, 500);
    }
  },
};
