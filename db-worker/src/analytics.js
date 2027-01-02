// Product analytics for the admin panel. Pure read-only functions over the Ledger's SQLite tables.
// `L` is the Ledger (needs L.q / L.one). Everything here is bounded and never mutates data.

const DAY = 864e5;
const HOUR = 36e5;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const median = (xs) => {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const dayOf = (iso) => String(iso ?? "").slice(0, 10);
const ms = (iso) => (iso ? Date.parse(iso) : NaN);
const inc = (m, k, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

export function parseUa(ua) {
  const s = String(ua ?? "");
  if (!s) return { device: "unknown", browser: "unknown", os: "unknown" };
  const bot = /bot|crawler|spider|headless|lighthouse|preview|curl|wget|python-requests|node-fetch/i.test(s);
  const device = bot ? "bot" : /ipad|tablet|(android(?!.*mobile))/i.test(s) ? "tablet" : /mobi|iphone|ipod|android/i.test(s) ? "mobile" : "desktop";
  const browser = /edg\//i.test(s) ? "Edge" : /opr\/|opera/i.test(s) ? "Opera" : /samsungbrowser/i.test(s) ? "Samsung" : /firefox|fxios/i.test(s) ? "Firefox"
    : /chrome|crios/i.test(s) ? "Chrome" : /safari/i.test(s) ? "Safari" : "other";
  const os = /windows/i.test(s) ? "Windows" : /iphone|ipad|ipod|ios/i.test(s) ? "iOS" : /android/i.test(s) ? "Android" : /mac os|macintosh/i.test(s) ? "macOS" : /linux|cros/i.test(s) ? "Linux" : "other";
  return { device, browser, os };
}

export function sourceOf(u) {
  if (u.invited_by) return "invite";
  let ft = null;
  try { ft = u.first_touch ? JSON.parse(u.first_touch) : null; } catch { /* ignore */ }
  if (ft?.utm_source) return `utm:${String(ft.utm_source).toLowerCase().slice(0, 30)}`;
  if (ft?.referrer) {
    try { return `ref:${new URL(ft.referrer).hostname.replace(/^www\./, "")}`; } catch { /* ignore */ }
  }
  return ft ? "direct" : "unknown";
}

/** One enriched row per real (non-test, non-excluded) user. Shared by analytics, the Users tab and CSV export. */
export function loadUserRows(L, now = Date.now()) {
  const users = L.q(
    `SELECT id, email, display_name, created_at, last_seen_at, credits, ads_watched, blocked, block_reason, is_vpn, country,
            discord_id, joined_guild, invited_by, owner_link_signup, profile, first_touch
     FROM users WHERE test_account = 0 AND excluded_from_stats = 0 ORDER BY created_at DESC LIMIT 5000`,
  );
  const by = (rows) => new Map(rows.map((r) => [r.user_id, r]));
  const sess = by(L.q(
    `SELECT user_id, COUNT(*) AS starts, SUM(CASE WHEN completed = 1 OR claimed = 1 THEN 1 ELSE 0 END) AS completes,
            SUM(claimed) AS claims, MIN(started_at) AS first_start, MAX(started_at) AS last_start, COALESCE(SUM(watched_ms),0) AS watched_ms
     FROM watch_sessions GROUP BY user_id`,
  ));
  const claims = by(L.q(`SELECT user_id, MIN(created_at) AS first_claim, MAX(created_at) AS last_claim FROM credit_log WHERE kind = 'WATCH' GROUP BY user_id`));
  const api = by(L.q(`SELECT user_id, COUNT(*) AS calls, MIN(created_at) AS first_call, MAX(created_at) AS last_call, COALESCE(SUM(cost),0) AS cost FROM api_usage WHERE refunded = 0 GROUP BY user_id`));
  const keys = by(L.q(`SELECT user_id, COUNT(*) AS n, MIN(created_at) AS first_key FROM api_keys GROUP BY user_id`));
  const fps = by(L.q(`SELECT user_id, user_agent, MIN(created_at) AS t FROM fingerprints GROUP BY user_id`));
  const refs = by(L.q(`SELECT inviter_id AS user_id, COUNT(*) AS n, SUM(CASE WHEN qualified_at IS NOT NULL THEN 1 ELSE 0 END) AS q FROM referrals GROUP BY inviter_id`));

  // Activity days: the daily ledger plus history reconstructed from sessions / usage / claims.
  const cutoff = new Date(now - 120 * DAY).toISOString();
  const days = new Map();
  const addDay = (uid, d) => { if (!d) return; let s = days.get(uid); if (!s) days.set(uid, (s = new Set())); s.add(d); };
  for (const r of L.q(`SELECT user_id, day FROM activity_days WHERE day >= ?`, cutoff.slice(0, 10))) addDay(r.user_id, r.day);
  for (const r of L.q(`SELECT user_id, substr(started_at,1,10) AS d FROM watch_sessions WHERE started_at >= ? GROUP BY user_id, d`, cutoff)) addDay(r.user_id, r.d);
  for (const r of L.q(`SELECT user_id, substr(created_at,1,10) AS d FROM api_usage WHERE created_at >= ? GROUP BY user_id, d`, cutoff)) addDay(r.user_id, r.d);
  for (const r of L.q(`SELECT user_id, substr(created_at,1,10) AS d FROM credit_log WHERE kind = 'WATCH' AND created_at >= ? GROUP BY user_id, d`, cutoff)) addDay(r.user_id, r.d);

  return users.map((u) => {
    const s = sess.get(u.id); const c = claims.get(u.id); const a = api.get(u.id); const k = keys.get(u.id); const f = fps.get(u.id); const rf = refs.get(u.id);
    const created = ms(u.created_at);
    addDay(u.id, dayOf(u.created_at));
    const dset = days.get(u.id) ?? new Set();
    const lastActiveMs = Math.max(ms(u.last_seen_at) || 0, ms(s?.last_start) || 0, ms(c?.last_claim) || 0, ms(a?.last_call) || 0, [...dset].reduce((m, d) => Math.max(m, ms(d + "T12:00:00Z") || 0), 0), created || 0);
    const starts = Number(s?.starts ?? 0), completes = Number(s?.completes ?? 0), claimN = Number(s?.claims ?? 0);
    const calls = Number(a?.calls ?? 0);
    const ua = parseUa(f?.user_agent);
    const inactiveDays = Math.max(0, (now - lastActiveMs) / DAY);
    const ageH = (now - created) / HOUR;
    const credits = Number(u.credits);
    let segment;
    if (u.blocked) segment = "blocked";
    else if (starts === 0) segment = ageH < 24 ? "new_unstarted" : "never_started";
    else if (completes === 0) segment = "quit_mid_video";
    else if (claimN === 0) segment = "finished_no_claim";
    else if (inactiveDays < 2) segment = "active";
    else if (claimN === 1 && calls === 0) segment = "one_and_done";
    else if (inactiveDays < 7) segment = "cooling";
    else segment = "dormant";
    return {
      id: u.id, email: u.email, name: u.display_name, created_at: u.created_at, country: u.country, blocked: !!u.blocked, block_reason: u.block_reason,
      credits, adsWatched: Number(u.ads_watched), discord: !!u.discord_id, inGuild: !!u.joined_guild, hasProfile: !!u.profile, invited: !!u.invited_by,
      starts, completes, claims: claimN, watchedSec: Math.round(Number(s?.watched_ms ?? 0) / 1000),
      firstStart: s?.first_start ?? null, firstClaim: c?.first_claim ?? null, firstCall: a?.first_call ?? null, firstKey: k?.first_key ?? null,
      keys: Number(k?.n ?? 0), apiCalls: calls, apiCost: Number(a?.cost ?? 0),
      invitesSent: Number(rf?.n ?? 0), invitesQualified: Number(rf?.q ?? 0),
      activeDays: [...dset].sort(), daysActiveCount: dset.size, lastActive: new Date(lastActiveMs).toISOString(), inactiveDays: Math.round(inactiveDays * 10) / 10,
      device: ua.device, browser: ua.browser, os: ua.os, source: sourceOf(u), segment,
      idleBalance: credits >= 2500 && inactiveDays >= 3,
    };
  });
}

const SEGMENTS = [
  ["active", "Active", "Seen in the last 2 days and has earned"],
  ["cooling", "Cooling off", "Earned before, away 2–7 days"],
  ["dormant", "Dormant", "Earned before, away 7+ days"],
  ["one_and_done", "One and done", "Earned once, never used the API, gone 2+ days"],
  ["finished_no_claim", "Watched, never paid", "Finished a video but never got through the proof step"],
  ["quit_mid_video", "Quit mid-video", "Started a video, never finished one"],
  ["never_started", "Never started", "Signed up, never began a video (24h+ ago)"],
  ["new_unstarted", "New (<24h)", "Signed up in the last day, hasn't started yet"],
  ["blocked", "Blocked", "Blocked by VPN / duplicate device / admin"],
];

export function buildAnalytics(L, opts = {}) {
  const now = opts.now ?? Date.now();
  const windowDays = Math.max(7, Math.min(90, Number(opts.days) || 30));
  const since = new Date(now - windowDays * DAY).toISOString();
  const today = new Date(now).toISOString().slice(0, 10);
  const rows = loadUserRows(L, now);
  const win = rows.filter((u) => u.created_at >= since);
  const total = rows.length;

  // ---------- Overview ----------
  const activeOn = (d) => rows.filter((u) => u.activeDays.includes(d)).length;
  const dayList = (n) => Array.from({ length: n }, (_, i) => new Date(now - (n - 1 - i) * DAY).toISOString().slice(0, 10));
  const series = dayList(Math.min(windowDays, 30)).map((d) => {
    const act = rows.filter((u) => u.activeDays.includes(d));
    const fresh = act.filter((u) => dayOf(u.created_at) === d).length;
    return { day: d, dau: act.length, newUsers: fresh, returning: act.length - fresh, signups: rows.filter((u) => dayOf(u.created_at) === d).length };
  });
  const dau = activeOn(today) || series[series.length - 1]?.dau || 0;
  const within = (n) => rows.filter((u) => u.inactiveDays < n).length;
  const wau = within(7), mau = within(30);
  const everClaimed = rows.filter((u) => u.claims > 0);
  const overview = {
    users: total, signupsWindow: win.length, dau, wau, mau, stickiness: pct(dau, mau),
    activated: everClaimed.length, activationRate: pct(everClaimed.length, total),
    returnedRate: pct(rows.filter((u) => u.daysActiveCount >= 2).length, total),
    avgAdsPerUser: total ? Math.round((rows.reduce((a, u) => a + u.claims, 0) / total) * 100) / 100 : 0,
    avgAdsPerActivated: everClaimed.length ? Math.round((everClaimed.reduce((a, u) => a + u.claims, 0) / everClaimed.length) * 100) / 100 : 0,
    moneyHeld: rows.reduce((a, u) => a + u.credits, 0),
    idleMoney: rows.filter((u) => u.idleBalance).reduce((a, u) => a + u.credits, 0),
    idleUsers: rows.filter((u) => u.idleBalance).length,
    apiUsers: rows.filter((u) => u.apiCalls > 0).length,
    medianMinToFirstStart: median(win.filter((u) => u.firstStart).map((u) => (ms(u.firstStart) - ms(u.created_at)) / 60000)),
    medianMinToFirstClaim: median(win.filter((u) => u.firstClaim).map((u) => (ms(u.firstClaim) - ms(u.created_at)) / 60000)),
  };

  // ---------- Funnels (cohort = users who signed up inside the window) ----------
  const step = (label, n, prev, hint) => ({ label, n, ofStart: pct(n, win.length), ofPrev: prev == null ? 100 : pct(n, prev), hint });
  const earn = [];
  const addEarn = (label, f, hint) => { const n = win.filter(f).length; earn.push(step(label, n, earn.length ? earn[earn.length - 1].n : null, hint)); };
  addEarn("Signed up", () => true);
  addEarn("Started a video", (u) => u.starts > 0, "Opened /watch and a session began");
  addEarn("Finished a video", (u) => u.completes > 0, "Timer reached the required watch time");
  addEarn("Got paid once", (u) => u.claims > 0, "Passed the proof-of-watch answer");
  addEarn("Got paid 3+ times", (u) => u.claims >= 3);
  addEarn("Got paid 10+ times", (u) => u.claims >= 10, "Needed for premium models");
  const spend = [];
  const addSpend = (label, f, hint) => { const n = win.filter(f).length; spend.push(step(label, n, spend.length ? spend[spend.length - 1].n : null, hint)); };
  addSpend("Signed up", () => true);
  addSpend("Connected Discord", (u) => u.discord, "Optional now: only for joining the community server");
  addSpend("Created an API key", (u) => u.keys > 0);
  addSpend("Made an API call", (u) => u.apiCalls > 0);
  addSpend("Made 10+ API calls", (u) => u.apiCalls >= 10);
  const retain = [];
  const addRet = (label, f, hint) => { const n = win.filter(f).length; retain.push(step(label, n, retain.length ? retain[retain.length - 1].n : null, hint)); };
  addRet("Signed up", () => true);
  addRet("Active on a 2nd day", (u) => u.daysActiveCount >= 2);
  addRet("Active on 3+ days", (u) => u.daysActiveCount >= 3);
  addRet("Active on 7+ days", (u) => u.daysActiveCount >= 7);

  // ---------- Retention cohorts ----------
  const cohorts = [];
  for (const d of dayList(Math.min(windowDays, 21))) {
    const cohort = rows.filter((u) => dayOf(u.created_at) === d);
    const row = { day: d, size: cohort.length };
    for (const n of [1, 2, 3, 7]) {
      const target = new Date(ms(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
      row["d" + n] = target > today || !cohort.length ? null : pct(cohort.filter((u) => u.activeDays.includes(target)).length, cohort.length);
    }
    cohorts.push(row);
  }
  const matured = (n) => rows.filter((u) => ms(dayOf(u.created_at) + "T00:00:00Z") + n * DAY <= ms(today + "T00:00:00Z"));
  const avgRet = {};
  for (const n of [1, 3, 7]) {
    const m = matured(n);
    avgRet["d" + n] = m.length ? pct(m.filter((u) => u.activeDays.includes(new Date(ms(dayOf(u.created_at) + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10))).length, m.length) : null;
    avgRet["n" + n] = m.length;
  }

  // ---------- Segments ----------
  const segments = SEGMENTS.map(([id, label, desc]) => {
    const list = rows.filter((u) => u.segment === id);
    return {
      id, label, desc, n: list.length, pct: pct(list.length, total),
      avgBalance: list.length ? Math.round(list.reduce((a, u) => a + u.credits, 0) / list.length) : 0,
      avgAds: list.length ? Math.round((list.reduce((a, u) => a + u.claims, 0) / list.length) * 10) / 10 : 0,
      sample: list.slice(0, 8).map((u) => ({ id: u.id, email: u.email, created_at: u.created_at, lastActive: u.lastActive, claims: u.claims, credits: u.credits, country: u.country, device: u.device })),
    };
  });

  // ---------- Watch quality ----------
  const sessions = L.q(
    `SELECT s.id, s.user_id, s.ad_id, s.started_at, s.claimed, s.completed, s.watched_ms, s.required_ms, s.beats, a.platform, a.company, a.sponsored
     FROM watch_sessions s JOIN users u ON u.id = s.user_id AND u.test_account = 0 AND u.excluded_from_stats = 0
     LEFT JOIN ads a ON a.id = s.ad_id WHERE s.started_at >= ? LIMIT 20000`,
    since,
  );
  const done = (s) => Number(s.claimed) === 1 || Number(s.completed) === 1;
  const group = (keyFn, order) => {
    const m = new Map();
    for (const s of sessions) {
      const k = keyFn(s);
      const g = m.get(k) ?? { key: k, starts: 0, completed: 0, claimed: 0, watchedPct: [] };
      g.starts++; if (done(s)) g.completed++; if (Number(s.claimed)) g.claimed++;
      g.watchedPct.push(Math.min(1, Number(s.watched_ms) / Math.max(1, Number(s.required_ms))));
      m.set(k, g);
    }
    const out = [...m.values()].map((g) => ({ key: g.key, starts: g.starts, completionRate: pct(g.completed, g.starts), claimRate: pct(g.claimed, g.starts), avgWatchedPct: Math.round((g.watchedPct.reduce((a, b) => a + b, 0) / g.watchedPct.length) * 100) }));
    return order ? out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) : out.sort((a, b) => b.starts - a.starts);
  };
  const lenBucket = (s) => { const r = Number(s.required_ms) / 1000; return r <= 15 ? "≤15s" : r <= 30 ? "16–30s" : r < 60 ? "31–59s" : "60s"; };
  const byLength = group(lenBucket, ["≤15s", "16–30s", "31–59s", "60s"]);
  const byPlatform = group((s) => s.platform ?? "unknown");
  const unfinished = sessions.filter((s) => !done(s));
  const abBuckets = ["<10%", "10–25%", "25–50%", "50–75%", "75–100%"];
  const abandon = abBuckets.map((label) => ({ label, n: 0 }));
  for (const s of unfinished) {
    const p = Number(s.watched_ms) / Math.max(1, Number(s.required_ms));
    abandon[p < 0.1 ? 0 : p < 0.25 ? 1 : p < 0.5 ? 2 : p < 0.75 ? 3 : 4].n++;
  }
  const finishedNoClaim = sessions.filter((s) => Number(s.completed) === 1 && !Number(s.claimed)).length;
  const perAd = new Map();
  for (const s of sessions) {
    const g = perAd.get(s.ad_id) ?? { adId: s.ad_id, company: s.company ?? "?", platform: s.platform ?? "?", sponsored: !!s.sponsored, starts: 0, completed: 0, claimed: 0, watched: 0 };
    g.starts++; if (done(s)) g.completed++; if (Number(s.claimed)) g.claimed++; g.watched += Number(s.watched_ms);
    perAd.set(s.ad_id, g);
  }
  const evCount = (kind, groupBy) => {
    const rowsE = L.q(`SELECT kind, props, user_id, anon_id FROM events WHERE kind = ? AND created_at >= ? LIMIT 20000`, kind, since);
    const m = new Map();
    for (const e of rowsE) {
      let p = {}; try { p = e.props ? JSON.parse(e.props) : {}; } catch { /* ignore */ }
      const key = groupBy ? String(p[groupBy] ?? "unknown").slice(0, 80) : "all";
      const g = m.get(key) ?? { key, n: 0, users: new Set() };
      g.n++; g.users.add(e.user_id ?? e.anon_id ?? "?");
      m.set(key, g);
    }
    return [...m.values()].map((g) => ({ key: g.key, n: g.n, users: g.users.size })).sort((a, b) => b.n - a.n);
  };
  const skipsByAd = new Map(); const errsByAd = new Map();
  for (const e of L.q(`SELECT kind, props FROM events WHERE kind IN ('ad_skip','ad_error') AND created_at >= ? LIMIT 20000`, since)) {
    try { const p = JSON.parse(e.props ?? "{}"); if (p.adId) inc(e.kind === "ad_skip" ? skipsByAd : errsByAd, p.adId); } catch { /* ignore */ }
  }
  const adRows = [...perAd.values()].map((g) => ({
    adId: g.adId, company: g.company, platform: g.platform, sponsored: g.sponsored, starts: g.starts,
    completionRate: pct(g.completed, g.starts), claimRate: pct(g.claimed, g.starts),
    avgWatchedSec: Math.round(g.watched / g.starts / 1000), skips: skipsByAd.get(g.adId) ?? 0, errors: errsByAd.get(g.adId) ?? 0,
  }));
  const claimFails = evCount("claim_fail", "reason");
  const claimOk = evCount("claim_ok")[0]?.n ?? 0;
  const claimAttempts = claimOk + claimFails.reduce((a, r) => a + r.n, 0);
  const watchStartFails = evCount("watch_start_fail", "reason");
  // Did the player ever show signs of life? (ad_ready / ad_error:no_ready, added Dec 28)
  const player = (() => {
    const by = {}; const get = (k) => (by[k] ??= { ready: 0, noReady: 0, ms: [] });
    for (const e of L.q(`SELECT kind, props FROM events WHERE kind IN ('ad_ready','ad_error') AND created_at >= ? LIMIT 20000`, since)) {
      try {
        const p = JSON.parse(e.props ?? "{}"); const g = get(p.platform ?? "unknown");
        if (e.kind === "ad_ready") { g.ready++; if (Number.isFinite(p.ms)) g.ms.push(p.ms); }
        else if (p.kind === "no_ready") g.noReady++;
      } catch { /* ignore */ }
    }
    const rows = Object.entries(by).map(([platform, g]) => {
      g.ms.sort((a, b) => a - b);
      return { platform, ready: g.ready, noReady: g.noReady, noReadyPct: pct(g.noReady, g.ready + g.noReady), medianReadyMs: g.ms.length ? g.ms[Math.floor(g.ms.length / 2)] : null };
    });
    return { rows, tracked: rows.reduce((a, r) => a + r.ready + r.noReady, 0) };
  })();
  const watch = {
    player,
    sessions: sessions.length, completed: sessions.filter(done).length, claimed: sessions.filter((s) => Number(s.claimed)).length,
    completionRate: pct(sessions.filter(done).length, sessions.length),
    finishedNoClaim, byLength, byPlatform, abandon,
    worstAds: adRows.filter((a) => a.starts >= 3).sort((a, b) => a.completionRate - b.completionRate || b.starts - a.starts).slice(0, 12),
    bestAds: adRows.filter((a) => a.starts >= 3).sort((a, b) => b.claimRate - a.claimRate || b.starts - a.starts).slice(0, 8),
    claimAttempts, claimOk, claimFails, watchStartFails,
    skips: evCount("ad_skip", "reason")[0]?.n ?? 0, videoErrors: evCount("ad_error", "kind").slice(0, 6),
    hours: Array.from({ length: 24 }, (_, h) => sessions.filter((s) => new Date(s.started_at).getUTCHours() === h).length),
  };

  // ---------- API & models ----------
  const usage = L.q(
    `SELECT a.model, a.user_id, a.cost, a.refunded, a.tokens_in, a.tokens_out, a.latency_ms FROM api_usage a
     JOIN users u ON u.id = a.user_id AND u.test_account = 0 AND u.excluded_from_stats = 0 WHERE a.created_at >= ? LIMIT 30000`,
    since,
  );
  const mm = new Map();
  for (const r of usage) {
    const g = mm.get(r.model) ?? { model: r.model, calls: 0, failed: 0, users: new Set(), cost: 0, tin: 0, tout: 0, lat: [] };
    if (Number(r.refunded)) g.failed++; else { g.calls++; g.cost += Number(r.cost); g.tin += Number(r.tokens_in ?? 0); g.tout += Number(r.tokens_out ?? 0); if (Number(r.latency_ms) > 0) g.lat.push(Number(r.latency_ms)); }
    g.users.add(r.user_id); mm.set(r.model, g);
  }
  const models = [...mm.values()].map((g) => ({ model: g.model, calls: g.calls, failed: g.failed, failRate: pct(g.failed, g.calls + g.failed), users: g.users.size, cost: g.cost, tokensIn: g.tin, tokensOut: g.tout, p50Ms: Math.round(median(g.lat) ?? 0) })).sort((a, b) => b.calls - a.calls);
  const lockedAttempts = evCount("model_locked", "model");
  const modelRequests = L.q(`SELECT user_id, props, created_at FROM events WHERE kind = 'model_request' AND created_at >= ? ORDER BY created_at DESC LIMIT 100`, since)
    .map((e) => { let t = ""; try { t = String(JSON.parse(e.props ?? "{}").text ?? ""); } catch { /* ignore */ } return { text: t.slice(0, 200), at: e.created_at, userId: e.user_id }; }).filter((r) => r.text);
  const api = {
    callers: rows.filter((u) => u.apiCalls > 0).length,
    keyNoCall: rows.filter((u) => u.keys > 0 && u.apiCalls === 0).length,
    connectedNoKey: rows.filter((u) => u.discord && u.keys === 0).length,
    noDiscordWithBalance: rows.filter((u) => !u.discord && u.credits >= 2500).length,
    medianMinToFirstCall: median(rows.filter((u) => u.firstCall).map((u) => (ms(u.firstCall) - ms(u.created_at)) / 60000)),
    models, lockedAttempts, modelRequests,
    discordRequired: evCount("discord_required")[0] ?? { n: 0, users: 0 },
    insufficient: evCount("insufficient_balance")[0] ?? { n: 0, users: 0 },
    apiErrors: evCount("api_error", "reason").slice(0, 8),
  };

  const dj = L.q(`SELECT kind, detail FROM system_events WHERE kind IN ('discord_join_ok','discord_join_fail','discord_join_skipped') AND created_at >= ?`, since);
  const djFail = new Map();
  for (const e of dj) if (e.kind !== "discord_join_ok") inc(djFail, e.kind === "discord_join_skipped" ? String(e.detail) : String(e.detail).replace(/\d{6,}/g, "#"));
  api.discordJoin = {
    ok: dj.filter((e) => e.kind === "discord_join_ok").length,
    failed: dj.filter((e) => e.kind !== "discord_join_ok").length,
    reasons: [...djFail].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n).slice(0, 6),
    linkedNotInServer: rows.filter((u) => u.discord && !u.inGuild).length,
  };


  // ---------- Economics: is the price of using the product in line with what watching pays? ----------
  const TOK_PER_USD = 10000;
  const watchRows = L.q(`SELECT credits, created_at, user_id FROM credit_log WHERE kind = 'WATCH' ORDER BY created_at ASC`);
  const rewardMap = new Map();
  for (const r of watchRows) { const g = rewardMap.get(r.credits) ?? { tokens: r.credits, n: 0, first: r.created_at, last: r.created_at }; g.n++; g.last = r.created_at; rewardMap.set(r.credits, g); }
  const rewardHistory = [...rewardMap.values()].map((g) => ({ usd: g.tokens / TOK_PER_USD, n: g.n, first: dayOf(g.first), last: dayOf(g.last) })).sort((a, b) => a.first.localeCompare(b.first));
  const currentReward = watchRows.length ? watchRows[watchRows.length - 1].credits : 2500;
  const callRows = L.q(`SELECT user_id, model, cost, created_at FROM api_usage WHERE refunded = 0 AND cost > 0 ORDER BY created_at ASC`);
  const costs = callRows.map((u) => u.cost).sort((a, b) => a - b);
  const medianCost = costs.length ? costs[Math.floor(costs.length / 2)] : 0;
  const byModelCost = new Map();
  for (const u of callRows) { const g = byModelCost.get(u.model) ?? []; g.push(u.cost); byModelCost.set(u.model, g); }
  const adsPerCall = [...byModelCost].map(([model, arr]) => { arr.sort((a, b) => a - b); const med = arr[Math.floor(arr.length / 2)]; return { model, calls: arr.length, medianUsd: med / TOK_PER_USD, adsNeeded: Math.round((med / currentReward) * 10) / 10 }; }).sort((a, b) => b.calls - a.calls).slice(0, 8);
  // Real price of one message in minutes of attention: ads needed x seconds per
  // ad / share of started videos that actually pay. Includes the failed attempts.
  const reqSecs = sessions.map((x) => Number(x.required_ms) / 1000).filter((n) => n > 0).sort((a, b) => a - b);
  const medReqSec = reqSecs.length ? reqSecs[Math.floor(reqSecs.length / 2)] : 60;
  const payShare = watch.sessions ? Math.max(0.05, watch.claimed / watch.sessions) : 0.25;
  const effortMinPerMessage = Math.round((((medianCost / currentReward) * medReqSec) / payShare / 60) * 10) / 10;
  const firstCallByUser = new Map();
  for (const u of callRows) if (!firstCallByUser.has(u.user_id)) firstCallByUser.set(u.user_id, u.cost);
  const bonusTokens = Number(L.one(`SELECT COALESCE(MAX(credits),10000) AS n FROM credit_log WHERE kind = 'SIGNUP'`)?.n ?? 10000);
  const firstCalls = [...firstCallByUser.values()];
  const burners = firstCalls.filter((c) => c >= bonusTokens * 0.6).length;
  const afterBurn = rows.filter((u) => firstCallByUser.has(u.id) && firstCallByUser.get(u.id) >= bonusTokens * 0.6);
  const burnedAndWatched = afterBurn.filter((u) => u.completes > 0 || u.claims > 0).length;
  const sortedBal = rows.filter((u) => !u.isTest).map((u) => ({ id: u.id, credits: u.credits })).sort((a, b) => b.credits - a.credits);
  const totalBal = sortedBal.reduce((a, b) => a + b.credits, 0);
  const top5 = sortedBal.slice(0, 5).reduce((a, b) => a + b.credits, 0);
  const idleBonus = rows.filter((u) => u.credits >= bonusTokens && !u.apiCalls && !u.claims && !u.completes).length;
  const signupDays = new Map();
  for (const u of rows) inc(signupDays, dayOf(u.created_at));
  const signupSeries = [...signupDays].sort((a, b) => a[0].localeCompare(b[0])).slice(-14).map(([day, n]) => ({ day, n }));
  const peakDay = [...signupDays].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const economics = {
    effortMinPerMessage, payRate: watch.sessions ? Math.round((watch.claimed / watch.sessions) * 1000) / 10 : null,
    rewardUsd: currentReward / TOK_PER_USD, bonusUsd: bonusTokens / TOK_PER_USD, medianCallUsd: medianCost / TOK_PER_USD,
    adsPerMedianCall: currentReward ? Math.round((medianCost / currentReward) * 10) / 10 : 0,
    rewardHistory, adsPerCall, firstCallUsers: firstCalls.length, bonusBurners: burners, burnedAndWatched,
    liabilityUsd: totalBal / TOK_PER_USD, top5SharePct: totalBal ? Math.round((top5 / totalBal) * 100) : 0, idleBonusUsers: idleBonus,
    signupSeries, peakDay: { day: peakDay[0], n: peakDay[1] }, peakShare: pct(peakDay[1], rows.length),
  };

  // ---------- Audience ----------
  const dim = (keyFn) => {
    const m = new Map();
    for (const u of rows) { const k = keyFn(u) ?? "unknown"; const g = m.get(k) ?? { key: k, users: 0, activated: 0, returned: 0, ads: 0 }; g.users++; if (u.claims > 0) g.activated++; if (u.daysActiveCount >= 2) g.returned++; g.ads += u.claims; m.set(k, g); }
    return [...m.values()].map((g) => ({ ...g, activationRate: pct(g.activated, g.users), returnRate: pct(g.returned, g.users) })).sort((a, b) => b.users - a.users).slice(0, 12);
  };
  const dow = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const s of sessions) { const d = new Date(s.started_at); dow[d.getUTCDay()][d.getUTCHours()]++; }
  const blockedReasons = new Map();
  for (const u of rows.filter((x) => x.blocked)) inc(blockedReasons, String(u.block_reason ?? "Blocked by admin").slice(0, 80));
  const topInviters = rows.filter((u) => u.invitesSent > 0).sort((a, b) => b.invitesSent - a.invitesSent).slice(0, 8).map((u) => ({ email: u.email, sent: u.invitesSent, qualified: u.invitesQualified }));
  const audience = {
    country: dim((u) => u.country), device: dim((u) => u.device), browser: dim((u) => u.browser), os: dim((u) => u.os), source: dim((u) => u.source),
    heat: dow, blocked: { n: rows.filter((u) => u.blocked).length, rate: pct(rows.filter((u) => u.blocked).length, total), reasons: [...blockedReasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n) },
    vpn: rows.filter((u) => u.block_reason && /vpn/i.test(u.block_reason)).length, topInviters,
  };

  // ---------- Traffic (pre-signup) ----------
  const ev = L.q(`SELECT kind, path, anon_id, user_id, props, created_at FROM events WHERE created_at >= ? LIMIT 60000`, since);
  const visitors = new Set(ev.filter((e) => e.kind === "page_view").map((e) => e.anon_id ?? e.user_id));
  const sawAuth = new Set(ev.filter((e) => e.kind === "page_view" && e.path === "/auth").map((e) => e.anon_id ?? e.user_id));
  const clickedAuth = new Set(ev.filter((e) => e.kind === "auth_click").map((e) => e.anon_id ?? e.user_id));
  const pages = new Map(); const pageVisitors = new Map();
  for (const e of ev) if (e.kind === "page_view") { inc(pages, e.path ?? "?"); }
  const pvPerVisitor = new Map(); for (const e of ev) if (e.kind === "page_view") inc(pvPerVisitor, e.anon_id ?? e.user_id);
  const bounced = [...pvPerVisitor.values()].filter((n) => n === 1).length;
  const engagedMin = new Map();
  for (const e of ev) if (e.kind === "ping") inc(engagedMin, `${e.user_id ?? e.anon_id}|${dayOf(e.created_at)}`);
  const traffic = {
    trackingLive: ev.length > 0, events: ev.length, visitors: visitors.size, pageViews: [...pages.values()].reduce((a, b) => a + b, 0),
    sawAuth: sawAuth.size, clickedAuth: clickedAuth.size, signups: win.length,
    visitorToSignup: visitors.size && win.length <= visitors.size ? pct(win.length, visitors.size) : null, bounceRate: pvPerVisitor.size ? pct(bounced, pvPerVisitor.size) : null,
    avgEngagedMinPerActiveDay: engagedMin.size ? Math.round(([...engagedMin.values()].reduce((a, b) => a + b, 0) / engagedMin.size) * 10) / 10 : null,
    topPages: [...pages].map(([path, n]) => ({ path, n })).sort((a, b) => b.n - a.n).slice(0, 8),
    authErrors: evCount("auth_error", "error").slice(0, 8),
    authClicks: evCount("auth_click", "provider"),
  };

  // ---------- Insights ----------
  const seg = Object.fromEntries(segments.map((s) => [s.id, s]));
  const insights = [];
  const add = (severity, area, title, evidence, fix) => insights.push({ severity, area, title, evidence, fix });
  const settled = rows.filter((u) => u.segment !== "new_unstarted");
  if (total < 10) add("info", "data", "Small sample", `Only ${total} real users so far, so percentages below swing wildly. Treat them as hints.`, "Keep collecting; most signals stabilise past ~50 users.");
  if (!traffic.trackingLive) add("info", "data", "Behaviour tracking just went live", "No client events recorded yet. Funnels from the database (signup → watch → paid → API) already work; page-level data fills in as people visit.", "Check back in 24h.");
  const ns = seg.never_started;
  if (settled.length >= 5 && pct(ns.n, settled.length) >= 25) add("high", "activation", `${pct(ns.n, settled.length)}% of signups never start a video`, `${ns.n} of ${settled.length} users created an account and never began watching.`, "Send new users straight to /watch after sign-in (skip the survey detour), and show the $1 balance + 'earn $1 in 60s' on the first screen.");
  const qm = seg.quit_mid_video;
  if (pct(qm.n, settled.length) >= 10) add("high", "watch", `${qm.n} users quit before finishing a single video`, `Median unfinished session reached only ${Math.round(median(unfinished.map((s) => Math.min(1, Number(s.watched_ms) / Math.max(1, Number(s.required_ms))) * 100)) ?? 0)}% of the timer.`, "Prefer short videos first, make sure sound/autoplay works, and keep the timer visible. Check the per-ad table for videos that fail to load.");
  const fnc = seg.finished_no_claim;
  if (fnc.n > 0 && (pct(fnc.n, settled.length) >= 8 || finishedNoClaim >= 5)) add("high", "proof", `The proof-of-watch answer is a wall: ${fnc.n} users finished a video and never got paid`, `${finishedNoClaim} sessions completed the timer without a payout${claimAttempts ? `; ${pct(claimFails.reduce((a, r) => a + r.n, 0), claimAttempts)}% of claim attempts failed` : ""}.`, "Make the answer shorter (one tap multiple-choice about the ad) or auto-pay the first 1–2 ads so people feel the reward before typing.");
  const cf = claimFails[0];
  if (cf && cf.n >= 3) add("medium", "proof", `Top claim failure: “${cf.key}”`, `${cf.n} failures across ${cf.users} users.`, "Fix the message or the rule that causes it; every failed claim is a lost payout moment.");
  const fastBucket = byLength.find((b) => b.key === "60s");
  const shortBucket = byLength.find((b) => b.key === "≤15s" || b.key === "16–30s");
  if (fastBucket && shortBucket && fastBucket.starts >= 5 && shortBucket.starts >= 5 && shortBucket.completionRate - fastBucket.completionRate >= 15) add("medium", "watch", "Long videos lose people", `${shortBucket.key} videos finish ${shortBucket.completionRate}% of the time vs ${fastBucket.completionRate}% for 60s.`, "Serve shorter videos first or reduce the minimum watch time for the first few ads.");
  const loserAds = watch.worstAds.filter((a) => a.starts >= 5 && a.completionRate < 30);
  if (loserAds.length) add("medium", "watch", `${loserAds.length} videos almost never finish`, loserAds.slice(0, 3).map((a) => `${a.company} (${a.platform}) ${a.completionRate}% of ${a.starts}`).join("; "), "Replace or disable them in Admin → Videos. They waste a viewer's first impression.");
  if (api.keyNoCall >= 2) add("medium", "api", `${api.keyNoCall} users made a key and never called the API`, "They got through setup and stopped — usually no working code snippet or an unclear base URL.", "Show a copy-paste curl with their real key on the dashboard right after key creation.");
  if (overview.idleUsers >= 2) add("high", "retention", `$${(overview.idleMoney / 10000).toFixed(2)} sits unspent in ${overview.idleUsers} idle accounts`, "They earned a balance and left it. Money they can't or won't spend is not pulling them back.", "Win-back email/Discord DM: 'You have $X ready — here's a model you can use now'. Add the models people ask for.");
  const lk = lockedAttempts.reduce((a, r) => a + r.n, 0);
  if (lk >= 3) add("high", "models", `People keep trying locked models (${lk} attempts)`, lockedAttempts.slice(0, 4).map((r) => `${r.key} ×${r.n}`).join(", "), "Premium models need 5 invites + 10 ads. If this is what people want, unlock the top one sooner (e.g., after 3 ads) and keep the rest gated.");
  if (modelRequests.length) add("medium", "models", `${modelRequests.length} model requests from users`, modelRequests.slice(0, 4).map((r) => `“${r.text}”`).join(" · "), "Add the most requested model first.");
  if (avgRet.d1 != null && avgRet.n1 >= 5 && avgRet.d1 < 25) add("high", "retention", `Day-1 return is only ${avgRet.d1}%`, `Across ${avgRet.n1} users old enough to measure. Healthy consumer apps sit around 25–40%.`, "Give a reason to return: daily bonus ad, streak, or a Discord reminder when new videos land.");
  if (overview.activationRate < 40 && total >= 10) add("high", "activation", `Only ${overview.activationRate}% of users ever get paid for an ad`, `${overview.activated} of ${total} users.`, "This is the core goal metric. Fix the biggest funnel drop (see Funnel).");
  if (audience.blocked.rate >= 8) add("high", "trust", `${audience.blocked.rate}% of signups are blocked`, audience.blocked.reasons.slice(0, 3).map((r) => `${r.reason} ×${r.n}`).join("; "), "Shared Wi-Fi (dorms, offices) trips the one-device rule and blocks real people. Allow a small number of accounts per network and rely on watch verification instead.");
  const mob = audience.device.find((d) => d.key === "mobile"); const desk = audience.device.find((d) => d.key === "desktop");
  if (mob && desk && mob.users >= 5 && desk.users >= 5 && desk.activationRate - mob.activationRate >= 20) add("medium", "design", `Mobile users activate ${desk.activationRate - mob.activationRate} pts less than desktop`, `${mob.activationRate}% vs ${desk.activationRate}%.`, "Audit the mobile watch screen: sound tap, textarea, keyboard covering the Claim button.");
  const bad = models.filter((m) => m.calls + m.failed >= 5 && m.failRate >= 20);
  if (bad.length) add("high", "api", `Failing models: ${bad.map((m) => `${m.model} ${m.failRate}%`).join(", ")}`, "Refunded (failed) calls divided by all calls.", "Check the provider/fallback for these models; failures are the fastest way to lose an API user.");
  if (traffic.visitors >= 20 && traffic.visitorToSignup != null && traffic.visitorToSignup < 8) add("medium", "design", `Only ${traffic.visitorToSignup}% of visitors sign up`, `${traffic.visitors} visitors, ${traffic.sawAuth} reached sign-in, ${traffic.clickedAuth} clicked a provider.`, "Tighten the hero, show the payout and a live example above the fold.");
  if (traffic.authErrors.length && traffic.authErrors.reduce((a, r) => a + r.n, 0) >= 3) add("medium", "auth", "Sign-in errors are costing signups", traffic.authErrors.slice(0, 3).map((r) => `${r.key} ×${r.n}`).join(", "), "Fix the top error first.");
  if (api.discordJoin.failed >= 1) add("high", "discord", `Auto-add to the Discord server is failing (${api.discordJoin.failed} attempts)`, api.discordJoin.reasons.map((r) => `${r.reason} ×${r.n}`).join("; ") || "no detail", "Admin → Settings → 'Check Discord bot' tells you exactly which prerequisite is broken (token, bot not in server, or missing Create Invite).");
  else if (api.discordJoin.linkedNotInServer >= 2) add("medium", "discord", `${api.discordJoin.linkedNotInServer} users linked Discord but aren't in your server`, "Their join either failed before logging was added or they linked before the bot was set up.", "Run 'Check Discord bot' in Settings; users get a manual invite button once you set discordInviteUrl in brand.ts.");
  if (economics.firstCallUsers >= 3 && economics.bonusBurners / economics.firstCallUsers >= 0.4) add("high", "economics", `${economics.bonusBurners} of ${economics.firstCallUsers} first-time API users spent 60%+ of their signup bonus on ONE call`, `A median call costs $${economics.medianCallUsd.toFixed(2)} = ${economics.adsPerMedianCall} ads at $${economics.rewardUsd.toFixed(2)} each. Only ${economics.burnedAndWatched} of those users ever watched an ad.`, "Make the first calls feel cheap: default new users to a 1x model, show 'this message costs about N ads' before sending, and cap Opus-class reservations for new accounts.");
  if (economics.effortMinPerMessage >= 5) add("high", "economics", `One message costs about ${economics.effortMinPerMessage} minutes of attention`, `${economics.adsPerMedianCall} ads x a ${"60"}s timer, and only ${economics.payRate}% of started videos end in a payout. Free API keys elsewhere cost 0 minutes, so this is what you are competing with.`, "Cut the minutes, not the dollars: shorter first videos, auto-pay the first ads, fix blank players, and make the default model cost a fraction of an ad.");
  if (economics.adsPerMedianCall >= 2) add("high", "economics", `One typical message costs ${economics.adsPerMedianCall} ads`, `Reward $${economics.rewardUsd.toFixed(2)}/ad vs median call $${economics.medianCallUsd.toFixed(2)}. People who run dry can't see a path back to another message.`, "Aim for 1 ad ≈ 1-3 messages on the default model. Lower multipliers, or raise reward for the first 5 ads, or add a daily streak bonus.");
  if (economics.rewardHistory.length >= 2) add("medium", "economics", `The ad reward changed ${economics.rewardHistory.length - 1}× (${economics.rewardHistory.map((r) => "$" + r.usd.toFixed(2)).join(" → ")})`, "Users who learned the $5 rate see the new rate as a change; trust drops with every change.", "Pick one rate and state it. If it must drop, grandfather active users for a week and say why.");
  if (economics.peakShare >= 30 && rows.length >= 10) add("medium", "acquisition", `${economics.peakShare}% of all signups arrived on one day (${economics.peakDay.day})`, "A single spike was most of your audience, and they are the cohort whose retention decides whether it was worth it.", "Re-engage that exact cohort now (Discord ping, email, or a 'your bonus is waiting' banner) and find which post or invite drove it.");
  if (economics.idleBonusUsers >= 5) add("medium", "activation", `${economics.idleBonusUsers} users still hold their full $${economics.bonusUsd.toFixed(0)} bonus and did nothing`, "They signed up, saw nothing worth spending on, and left.", "Land new users straight in a chat with one prefilled prompt and a free model.");
  if (economics.top5SharePct >= 50) add("info", "economics", `Top 5 users hold ${economics.top5SharePct}% of the $${economics.liabilityUsd.toFixed(0)} credit outstanding`, "Outstanding credit is a liability if each token costs you real money.", "Check whether those balances came from the higher past reward rate or referrals, and decide on expiry.");
  const sev = { high: 0, medium: 1, info: 2 };
  insights.sort((a, b) => sev[a.severity] - sev[b.severity]);


  // ---------- Growth experiments (popups) ----------
  const experiments = (() => {
    const out = {};
    const ev = L.q(`SELECT user_id, kind, props, created_at FROM events WHERE kind IN ('exp_exposure','exp_click','exp_dismiss','invite_link_copied') AND user_id IS NOT NULL AND created_at >= ? ORDER BY created_at ASC LIMIT 50000`, since);
    const refs = L.q(`SELECT inviter_id, created_at, qualified_at FROM referrals`);
    const sess = L.q(`SELECT user_id, started_at, claimed FROM watch_sessions WHERE started_at >= ?`, since);
    const after = (rows, uid, at, key = "created_at") => rows.filter((r) => (r.user_id ?? r.inviter_id) === uid && r[key] >= at);
    const exposures = {};
    for (const e of ev) {
      if (e.kind !== "exp_exposure") continue;
      let p; try { p = JSON.parse(e.props ?? "{}"); } catch { continue; }
      if (!p.exp || !p.variant) continue;
      const m = (exposures[p.exp] ??= new Map());
      if (!m.has(e.user_id)) m.set(e.user_id, { variant: p.variant, at: e.created_at });
    }
    const z = (x1, n1, x2, n2) => {
      if (!n1 || !n2) return 0;
      const p1 = x1 / n1, p2 = x2 / n2, pp = (x1 + x2) / (n1 + n2), se = Math.sqrt(pp * (1 - pp) * (1 / n1 + 1 / n2));
      return se ? (p1 - p2) / se : 0;
    };
    for (const [exp, m] of Object.entries(exposures)) {
      const rowsBy = {};
      for (const [uid, x] of m) {
        const r = (rowsBy[x.variant] ??= { variant: x.variant, exposed: 0, clicked: 0, dismissed: 0, copied: 0, referrals: 0, qualified: 0, watched: 0, earned: 0 });
        r.exposed++;
        const mine = ev.filter((e) => e.user_id === uid && e.created_at >= x.at);
        const has = (kind) => mine.some((e) => { if (e.kind !== kind) return false; if (kind === "invite_link_copied") return true; try { return JSON.parse(e.props ?? "{}").exp === exp; } catch { return false; } });
        if (has("exp_click")) r.clicked++;
        if (has("exp_dismiss")) r.dismissed++;
        if (exp === "invite_pop") {
          if (mine.some((e) => e.kind === "invite_link_copied")) r.copied++;
          const rr = refs.filter((q) => q.inviter_id === uid && q.created_at >= x.at);
          if (rr.length) r.referrals++;
          if (rr.some((q) => q.qualified_at)) r.qualified++;
        } else {
          const day = new Date(Date.parse(x.at) + 86400000).toISOString();
          const ss = sess.filter((q) => q.user_id === uid && q.started_at >= x.at && q.started_at <= day);
          if (ss.length) r.watched++;
          if (ss.some((q) => Number(q.claimed))) r.earned++;
        }
      }
      const primary = exp === "invite_pop" ? "copied" : "watched";
      const rows = Object.values(rowsBy).map((r) => ({ ...r, primaryRate: pct(r[primary], r.exposed) }));
      const control = rows.find((r) => r.variant === "control");
      for (const r of rows) {
        r.vsControl = null;
        if (control && r !== control) {
          const zz = z(r[primary], r.exposed, control[primary], control.exposed);
          r.vsControl = { liftPts: Math.round((r.primaryRate - control.primaryRate) * 10) / 10, z: Math.round(zz * 100) / 100, confident: r.exposed >= 30 && control.exposed >= 30 && Math.abs(zz) >= 1.96 };
        }
      }
      out[exp] = { primary, rows: rows.sort((a, b) => a.variant.localeCompare(b.variant)) };
    }
    return out;
  })();

  // ---------- Do people like it? Satisfaction signals + the accounting behind them ----------
  const love = (() => {
    const ev = L.q(`SELECT user_id, kind, props, created_at FROM events WHERE kind IN ('chat_feedback','chat_feedback_reason','nps') AND user_id IS NOT NULL AND created_at >= ? ORDER BY created_at ASC LIMIT 50000`, since);
    const parse = (e) => { try { return JSON.parse(e.props ?? "{}"); } catch { return {}; } };
    const byModel = new Map(); const reasons = new Map(); const nps = new Map(); const voters = { up: new Set(), down: new Set() };
    for (const e of ev) {
      const p = parse(e);
      if (e.kind === "chat_feedback") {
        const m = String(p.model ?? "?"); const g = byModel.get(m) ?? { model: m, up: 0, down: 0 };
        if (p.value === "up") { g.up++; voters.up.add(e.user_id); } else if (p.value === "down") { g.down++; voters.down.add(e.user_id); }
        byModel.set(m, g);
      } else if (e.kind === "chat_feedback_reason") reasons.set(String(p.reason ?? "?"), (reasons.get(String(p.reason ?? "?")) ?? 0) + 1);
      else if (e.kind === "nps" && Number.isFinite(Number(p.score))) nps.set(e.user_id, Math.max(0, Math.min(10, Math.round(Number(p.score))))); // latest answer per user
    }
    const scores = [...nps.values()];
    const promoters = scores.filter((x) => x >= 9).length, detractors = scores.filter((x) => x <= 6).length;
    const up = [...byModel.values()].reduce((a, g) => a + g.up, 0), down = [...byModel.values()].reduce((a, g) => a + g.down, 0);
    const retained = (ids) => { const us = rows.filter((u) => ids.has(u.id)); return us.length ? Math.round((us.filter((u) => u.daysActiveCount > 1).length / us.length) * 100) : null; };
    const chatUsers = new Set(callRows.map((c) => c.user_id));
    const chatters = rows.filter((u) => chatUsers.has(u.id)), others = rows.filter((u) => !chatUsers.has(u.id));
    const ret = (us) => us.length ? Math.round((us.filter((u) => u.daysActiveCount > 1).length / us.length) * 100) : null;

    // Accounting: what we issued, what was actually used, what it plausibly costs us.
    const issued = Number(L.one(`SELECT COALESCE(SUM(credits),0) AS n FROM credit_log WHERE credits > 0`)?.n ?? 0);
    const spent = callRows.reduce((a, c) => a + c.cost, 0);
    const outstanding = rows.reduce((a, u) => a + Number(u.credits ?? 0), 0);
    const costRatio = Math.max(0, Number(L.setting("cost_ratio", "0.05")) || 0);          // real $ we pay per $1 of credit spent (replace with provider invoices)
    const revPerVideo = Math.max(0, Number(L.setting("revenue_per_video_usd", "0")) || 0); // what one verified video earns us (ad revenue or sponsor fee)
    const videos = Number(L.one(`SELECT COUNT(*) AS n FROM credit_log WHERE kind = 'WATCH'`)?.n ?? 0);
    const active30 = rows.filter((u) => u.inactiveDays <= 30 && u.activeDays.length).length || 1;
    const spentUsd = spent / TOK_PER_USD, revenueUsd = videos * revPerVideo;
    const accounting = {
      issuedUsd: issued / TOK_PER_USD, spentUsd, outstandingUsd: outstanding / TOK_PER_USD,
      usedPct: issued ? Math.round((spent / issued) * 100) : 0,
      costRatio, estProviderCostUsd: spentUsd * costRatio, revPerVideo, videos, estRevenueUsd: revenueUsd,
      estMarginUsd: revenueUsd - spentUsd * costRatio,
      costPerActiveUserUsd: (spentUsd * costRatio) / active30,
      assumptions: "Provider cost = credit spent x cost_ratio. Revenue = verified videos x revenue_per_video_usd. Both are settings until you enter real invoices and ad income.",
    };
    const byModelRows = [...byModel.values()].map((g) => ({ ...g, pctUp: g.up + g.down ? Math.round((g.up / (g.up + g.down)) * 100) : null })).sort((a, b) => b.up + b.down - (a.up + a.down));
    return {
      thumbs: { up, down, pctUp: up + down ? Math.round((up / (up + down)) * 100) : null, byModel: byModelRows, reasons: [...reasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n) },
      nps: { n: scores.length, score: scores.length ? Math.round(((promoters - detractors) / scores.length) * 100) : null, promoters, detractors },
      behaviour: { chatUsers: chatters.length, chatReturnPct: ret(chatters), nonChatReturnPct: ret(others), thumbsUpReturnPct: retained(voters.up), thumbsDownReturnPct: retained(voters.down) },
      accounting,
      verdict: (() => {
        if (scores.length < 20 && up + down < 30) return "Not enough feedback yet to judge. Need about 30 thumbs or 20 survey answers; the prompts are now live.";
        const good = [];
        if (up + down >= 30) good.push(up / (up + down) >= 0.75 ? "replies are liked (75%+ thumbs up)" : "replies are not liked enough (under 75% thumbs up)");
        if (scores.length >= 20) good.push(((promoters - detractors) / scores.length) >= 0.3 ? "survey score is healthy (NPS 30+)" : "survey score is weak (NPS under 30)");
        return good.join("; ");
      })(),
    };
  })();

  return {
    generatedAt: new Date(now).toISOString(), windowDays, love, overview, series, funnels: { earn, spend, retain }, cohorts, avgRet, segments,
    watch, api, audience, traffic, economics, experiments, insights,
    users: rows.map((u) => ({ id: u.id, segment: u.segment, inactiveDays: u.inactiveDays, starts: u.starts, completes: u.completes, claims: u.claims, apiCalls: u.apiCalls, daysActive: u.daysActiveCount, device: u.device, source: u.source })),
  };
}

const csvCell = (v) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (cols, data) => [cols.join(","), ...data.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n");

export function exportCsv(L, kind, now = Date.now()) {
  if (kind === "users") {
    const cols = ["email", "name", "created_at", "country", "segment", "claims", "starts", "completes", "apiCalls", "keys", "credits", "discord", "invited", "source", "device", "browser", "os", "daysActiveCount", "lastActive", "inactiveDays", "blocked", "block_reason", "firstStart", "firstClaim", "firstCall"];
    return { filename: "users.csv", csv: toCsv(cols, loadUserRows(L, now)) };
  }
  if (kind === "events") {
    const cols = ["created_at", "kind", "path", "user_id", "anon_id", "country", "device", "browser", "os", "referrer", "utm_source", "utm_medium", "utm_campaign", "props"];
    return { filename: "events.csv", csv: toCsv(cols, L.q(`SELECT ${cols.join(",")} FROM events ORDER BY created_at DESC LIMIT 50000`)) };
  }
  if (kind === "sessions") {
    const cols = ["started_at", "email", "company", "platform", "required_s", "watched_s", "beats", "completed", "claimed"];
    const data = L.q(
      `SELECT s.started_at, u.email, a.company, a.platform, s.required_ms/1000 AS required_s, s.watched_ms/1000 AS watched_s, s.beats, s.completed, s.claimed
       FROM watch_sessions s JOIN users u ON u.id = s.user_id LEFT JOIN ads a ON a.id = s.ad_id WHERE u.test_account = 0 ORDER BY s.started_at DESC LIMIT 50000`,
    );
    return { filename: "watch_sessions.csv", csv: toCsv(cols, data) };
  }
  if (kind === "api") {
    const cols = ["created_at", "email", "model", "cost", "refunded", "tokens_in", "tokens_out", "latency_ms"];
    const data = L.q(
      `SELECT a.created_at, u.email, a.model, a.cost, a.refunded, a.tokens_in, a.tokens_out, a.latency_ms FROM api_usage a JOIN users u ON u.id = a.user_id WHERE u.test_account = 0 ORDER BY a.created_at DESC LIMIT 50000`,
    );
    return { filename: "api_usage.csv", csv: toCsv(cols, data) };
  }
  throw new Error("Unknown export");
}

/** Everything we know about one user: used by the Users drawer. */
export function userJourney(L, userId, now = Date.now()) {
  const row = loadUserRows(L, now).find((u) => u.id === userId) ?? null;
  const events = L.q(`SELECT created_at, kind, path, props FROM events WHERE user_id = ? ORDER BY created_at DESC LIMIT 80`, userId);
  const sessions = L.q(
    `SELECT s.started_at, s.watched_ms, s.required_ms, s.beats, s.completed, s.claimed, a.company, a.platform FROM watch_sessions s LEFT JOIN ads a ON a.id = s.ad_id
     WHERE s.user_id = ? ORDER BY s.started_at DESC LIMIT 40`, userId,
  );
  const usage = L.q(`SELECT created_at, model, cost, refunded FROM api_usage WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`, userId);
  return { row, events, sessions, usage };
}
