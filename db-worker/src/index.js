import { DurableObject } from "cloudflare:workers";
import { SEED_ADS } from "./seed.js";

const nowIso = () => new Date().toISOString();
const rid = (p) => `${p}_${crypto.randomUUID()}`;
const bit = (v) => (v ? 1 : 0);
const today = () => new Date().toISOString().slice(0, 10);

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

  migrate() {
    const stmts = [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, google_sub TEXT UNIQUE, email TEXT UNIQUE,
        display_name TEXT, avatar_url TEXT, credits INTEGER NOT NULL DEFAULT 0,
        ads_watched INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0,
        block_reason TEXT, country TEXT, is_vpn INTEGER NOT NULL DEFAULT 0,
        created_at TEXT, last_seen_at TEXT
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
        response_text TEXT, created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS cl_user ON credit_log(user_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS api_usage (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, key_id TEXT, model TEXT,
        cost INTEGER NOT NULL, created_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS au_user ON api_usage(user_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)`,
    ];
    for (const s of stmts) this.run(s);
    this.run(
      `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('sponsor_every_n','3',?)`,
      nowIso(),
    );
    this.run(
      `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('last_x_sync','0',?)`,
      nowIso(),
    );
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
      created_at: u.created_at,
      last_seen_at: u.last_seen_at,
    };
  }
  isAdmin(email) {
    const list = String(this.env.ADMIN_EMAILS ?? "gsal4066@gmail.com")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return list.includes(String(email ?? "").toLowerCase());
  }

  /**
   * Records the network + hardware signature behind an account and blocks the
   * account if the same device or IP already belongs to an older account.
   * VPN/proxy traffic is never recorded (so it can't be used to farm accounts).
   */
  recordFingerprint(userId, fp) {
    const u = this.userById(userId);
    if (!u) return { blocked: false, reason: null, vpn: false, first: true };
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

  /** Auth: create or resume a Google account. */
  auth(p) {
    const email = String(p.email ?? "").toLowerCase().trim();
    const sub = String(p.sub ?? "").trim();
    if (!email || !sub) throw new Error("Missing Google identity");
    let user = this.one(`SELECT * FROM users WHERE google_sub = ?`, sub);
    let created = false;
    if (!user) {
      user = this.one(`SELECT * FROM users WHERE email = ?`, email);
      if (user) {
        if (!user.google_sub) this.run(`UPDATE users SET google_sub = ? WHERE id = ?`, sub, user.id);
      } else {
        const id = rid("u");
        this.run(
          `INSERT INTO users (id, google_sub, email, display_name, avatar_url, credits, ads_watched, blocked, country, created_at, last_seen_at)
           VALUES (?,?,?,?,?,0,0,0,?,?,?)`,
          id, sub, email, p.name ?? email.split("@")[0], p.picture ?? null, p.country ?? null, nowIso(), nowIso(),
        );
        user = this.userById(id);
        created = true;
      }
    }
    if (!created) {
      this.run(
        `UPDATE users SET display_name = ?, avatar_url = ?, last_seen_at = ? WHERE id = ?`,
        p.name ?? user.display_name ?? null,
        p.picture ?? user.avatar_url ?? null,
        nowIso(),
        user.id,
      );
    }
    const fp = this.recordFingerprint(user.id, p.fp ?? {});
    const fresh = this.userById(user.id);
    return {
      user: this.publicUser(fresh),
      created,
      isAdmin: this.isAdmin(fresh.email),
      blocked: fp.blocked,
      reason: fp.reason,
      vpn: fp.vpn,
    };
  }

  me(userId) {
    const u = this.userById(userId);
    if (!u) return null;
    return { user: this.publicUser(u), isAdmin: this.isAdmin(u.email) };
  }

  feed(p) {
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
         AND (SELECT COUNT(*) FROM credit_log c WHERE c.user_id = ? AND c.ad_id = ads.id) < max_views_per_user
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

  startWatch(p) {
    const u = this.userById(p.userId);
    if (!u) return { ok: false, error: "SESSION_NOT_FOUND" };
    if (u.blocked) return { ok: false, error: "BLOCKED" };
    const ad = this.one(`SELECT id, active, max_views_per_user, sponsored FROM ads WHERE id = ?`, p.adId);
    if (!ad || !ad.active) return { ok: false, error: "AD_NOT_FOUND" };
    const starts = this.one(
      `SELECT COUNT(*) AS n FROM watch_sessions WHERE user_id = ? AND started_at >= ?`,
      p.userId,
      new Date(Date.now() - 864e5).toISOString(),
    );
    if (Number(starts?.n ?? 0) >= 200) return { ok: false, error: "RATE_LIMIT" };
    const id = rid("ws");
    this.run(`INSERT INTO watch_sessions (id, user_id, ad_id, started_at, claimed) VALUES (?,?,?,?,0)`, id, p.userId, p.adId, nowIso());
    this.run(`UPDATE ads SET impressions = impressions + 1 WHERE id = ?`, p.adId);
    return { ok: true, sessionId: id, startedAt: nowIso() };
  }

  claim(p) {
    return this.tx(() => {
      const u = this.userById(p.userId);
      if (!u) return { ok: false, error: "SESSION_NOT_FOUND" };
      if (u.blocked) return { ok: false, error: "BLOCKED", reason: u.block_reason };
      const s = this.one(`SELECT * FROM watch_sessions WHERE id = ? AND user_id = ?`, p.sessionId, p.userId);
      if (!s) return { ok: false, error: "SESSION_NOT_FOUND" };
      if (Number(s.claimed)) return { ok: false, error: "ALREADY_CLAIMED" };
      const elapsed = (Date.now() - new Date(s.started_at).getTime()) / 1000;
      if (elapsed + 1.5 < Number(p.minSeconds)) return { ok: false, error: "TOO_FAST", left: Math.ceil(Number(p.minSeconds) - elapsed) };
      const claimedToday = this.one(
        `SELECT COUNT(*) AS n FROM credit_log WHERE user_id = ? AND created_at >= ?`,
        p.userId,
        today(),
      );
      if (Number(claimedToday?.n ?? 0) >= Number(p.dailyLimit ?? 50)) return { ok: false, error: "DAILY_LIMIT" };
      const reward = Number(p.reward ?? 1000);
      this.run(`UPDATE watch_sessions SET claimed = 1, response_text = ? WHERE id = ?`, p.text ?? null, s.id);
      this.run(
        `UPDATE users SET credits = credits + ?, ads_watched = ads_watched + 1, last_seen_at = ? WHERE id = ?`,
        reward, nowIso(), p.userId,
      );
      this.run(
        `INSERT INTO credit_log (id, user_id, ad_id, credits, response_text, created_at) VALUES (?,?,?,?,?,?)`,
        rid("cl"), p.userId, s.ad_id, reward, p.text ?? null, nowIso(),
      );
      const fresh = this.userById(p.userId);
      return { ok: true, total: Number(fresh.credits), reward, adsWatched: Number(fresh.ads_watched) };
    });
  }

  sessionInfo(p) {
    const s = this.one(
      `SELECT s.id, s.ad_id, s.started_at, s.claimed, a.company, a.description
       FROM watch_sessions s LEFT JOIN ads a ON a.id = s.ad_id
       WHERE s.id = ? AND s.user_id = ?`,
      p.sessionId,
      p.userId,
    );
    if (!s) return null;
    return {
      adId: s.ad_id,
      company: s.company,
      description: s.description,
      startedAt: s.started_at,
      claimed: !!s.claimed,
    };
  }

  dashboard(userId) {    const u = this.userById(userId);
    if (!u) return null;
    const keys = this.q(
      `SELECT id, name, prefix, credits_used, last_used_at, revoked, created_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`,
      userId,
    );
    const usage = this.q(
      `SELECT id, model, cost, created_at FROM api_usage WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`,
      userId,
    );
    const earnings = this.q(
      `SELECT c.id, c.credits, c.created_at, a.company FROM credit_log c LEFT JOIN ads a ON a.id = c.ad_id
       WHERE c.user_id = ? ORDER BY c.created_at DESC LIMIT 10`,
      userId,
    );
    return {
      profile: this.publicUser(u),
      keys: keys.map((k) => ({ ...k, revoked: !!k.revoked, credits_used: Number(k.credits_used) })),
      usage: usage.map((x) => ({ ...x, cost: Number(x.cost) })),
      earnings: earnings.map((x) => ({ ...x, credits: Number(x.credits) })),
      isAdmin: this.isAdmin(u.email),
    };
  }

  createKey(p) {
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
    const k = this.one(`SELECT id, user_id, revoked FROM api_keys WHERE key_hash = ?`, p.keyHash);
    if (!k) return null;
    return { id: k.id, userId: k.user_id, revoked: !!k.revoked };
  }

  spend(p) {
    return this.tx(() => {
      const u = this.userById(p.userId);
      if (!u) return { ok: false, error: "NO_USER" };
      if (u.blocked) return { ok: false, error: "BLOCKED" };
      const cost = Number(p.cost);
      if (Number(u.credits) < cost) return { ok: false, error: "INSUFFICIENT", balance: Number(u.credits) };
      const usageId = rid("usage");
      this.run(`UPDATE users SET credits = credits - ? WHERE id = ?`, cost, p.userId);
      this.run(
        `INSERT INTO api_usage (id, user_id, key_id, model, cost, created_at) VALUES (?,?,?,?,?,?)`,
        usageId, p.userId, p.keyId ?? null, p.model, cost, nowIso(),
      );
      this.run(
        `UPDATE api_keys SET credits_used = credits_used + ?, last_used_at = ? WHERE id = ?`,
        cost, nowIso(), p.keyId ?? "",
      );
      return { ok: true, remaining: Number(u.credits) - cost, usageId };
    });
  }

  refund(p) {
    return this.tx(() => {
      const row = this.one(`SELECT * FROM api_usage WHERE id = ?`, p.usageId);
      if (!row) return { ok: false };
      this.run(`DELETE FROM api_usage WHERE id = ?`, p.usageId);
      this.run(`UPDATE users SET credits = credits + ? WHERE id = ?`, Number(row.cost), row.user_id);
      if (row.key_id) {
        this.run(`UPDATE api_keys SET credits_used = MAX(0, credits_used - ?) WHERE id = ?`, Number(row.cost), row.key_id);
      }
      return { ok: true };
    });
  }

  adminData() {
    const users = this.q(`SELECT * FROM users ORDER BY created_at DESC LIMIT 1000`);
    const fps = this.q(`SELECT * FROM fingerprints ORDER BY last_seen DESC LIMIT 5000`);
    const credits = this.q(`SELECT * FROM credit_log ORDER BY created_at DESC LIMIT 300`);
    const usage = this.q(`SELECT * FROM api_usage ORDER BY created_at DESC LIMIT 300`);
    const ads = this.q(`SELECT * FROM ads ORDER BY created_at DESC LIMIT 2000`);
    const keys = this.q(`SELECT user_id, revoked FROM api_keys`);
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
      days.push({ day: d, signups: 0, views: 0 });
    }
    const dayIdx = new Map(days.map((d, i) => [d.day, i]));
    for (const u of users) {
      const i = dayIdx.get(String(u.created_at).slice(0, 10));
      if (i !== undefined) days[i].signups++;
    }
    for (const c of credits) {
      const i = dayIdx.get(String(c.created_at).slice(0, 10));
      if (i !== undefined) days[i].views++;
    }
    return {
      stats: {
        users: users.length,
        blocked: users.filter((u) => u.blocked).length,
        creditsOutstanding: users.reduce((a, u) => a + Number(u.credits), 0),
        adsWatched: users.reduce((a, u) => a + Number(u.ads_watched), 0),
        apiCalls: usage.length,
        ads: ads.filter((a) => a.active).length,
        vpnHits: fps.filter((f) => f.is_vpn).length,
      },
      days,
      users: users.map((u) => ({
        ...this.publicUser(u),
        devices: (devices.get(u.id) ?? []).map((d) => ({ ...d, is_vpn: !!d.is_vpn })),
        activeKeys: keyCount.get(u.id) ?? 0,
      })),
      activity: [
        ...credits.map((c) => ({
          id: c.id,
          kind: "watch",
          email: emailOf.get(c.user_id) ?? c.user_id,
          detail: `${adOf.get(c.ad_id) ?? "Ad"} — "${String(c.response_text ?? "").slice(0, 120)}"`,
          amount: Number(c.credits),
          at: c.created_at,
        })),
        ...usage.map((u) => ({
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
      },
    };
  }

  adminSetBlocked(p) {
    this.run(
      `UPDATE users SET blocked = ?, block_reason = ? WHERE id = ?`,
      bit(p.blocked),
      p.blocked ? "Blocked by admin" : null,
      p.id,
    );
    return { ok: true };
  }

  adminAdjustCredits(p) {
    const u = this.userById(p.id);
    if (!u) return { ok: false };
    this.run(`UPDATE users SET credits = MAX(0, credits + ?) WHERE id = ?`, Number(p.delta) || 0, p.id);
    return { ok: true };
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
    return { ok: true };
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
      case "fingerprint": return this.recordFingerprint(p.userId, p.fp);
      case "feed": return this.feed(p);
      case "startWatch": return this.startWatch(p);
      case "claim": return this.claim(p);
      case "sessionInfo": return this.sessionInfo(p);
      case "dashboard": return this.dashboard(p.userId);
      case "createKey": return this.createKey(p);
      case "revokeKey": return this.revokeKey(p);
      case "findKey": return this.findKey(p);
      case "spend": return this.spend(p);
      case "refund": return this.refund(p);
      case "adminData": return this.adminData();
      case "adminSetBlocked": return this.adminSetBlocked(p);
      case "adminAdjustCredits": return this.adminAdjustCredits(p);
      case "adminAddAd": return this.adminAddAd(p);
      case "adminUpdateAd": return this.adminUpdateAd(p);
      case "adminSaveSettings": return this.adminSaveSettings(p);
      case "syncAds": return this.syncAds(p);
      case "stats": return this.seats();
      case "settings": return { sponsorEveryN: Number(this.setting("sponsor_every_n", "3")) || 3, lastXSync: Number(this.setting("last_x_sync", "0")) || 0 };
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
