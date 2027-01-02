import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Download, AlertTriangle, Info, TrendingDown } from "lucide-react";
import { getAnalytics, exportData, type AdminAnalytics } from "@/lib/api/admin.functions";
import { formatUsd } from "@/lib/money";
import { Button } from "@/components/ui/button";

export const analyticsKey = (days: number) => ["analytics", days] as const;
export const SEGMENT_STYLE: Record<string, string> = {
  active: "bg-primary/15 text-primary", cooling: "bg-signal/20 text-foreground", dormant: "bg-hot/15 text-hot", one_and_done: "bg-hot/15 text-hot",
  finished_no_claim: "bg-hot/20 text-hot", quit_mid_video: "bg-hot/20 text-hot", never_started: "bg-hot/20 text-hot", new_unstarted: "bg-secondary text-muted-foreground", blocked: "bg-secondary text-foreground",
};
export const SEGMENT_LABEL: Record<string, string> = {
  active: "Active", cooling: "Cooling", dormant: "Dormant", one_and_done: "One & done", finished_no_claim: "Never paid", quit_mid_video: "Quit mid-video",
  never_started: "Never started", new_unstarted: "New", blocked: "Blocked",
};

const pctFmt = (n: number | null | undefined) => (n == null ? "—" : `${n}%`);
const minFmt = (m: number | null | undefined) => (m == null ? "—" : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${(m / 60).toFixed(1)}h` : `${(m / 1440).toFixed(1)}d`);

function Card({ title, sub, children, className = "" }: { title: string; sub?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel p-5 md:p-6 ${className}`}>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      {sub && <p className="mt-1 text-xs leading-5 text-muted-foreground">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Kpi({ label, value, hint, tone }: { label: string; value: string | number; hint?: string | undefined; tone?: "bad" | "good" | undefined }) {
  return (
    <div className="panel p-4">
      <p className="eyebrow">{label}</p>
      <p className={`readout mt-2 text-[28px] font-medium leading-none ${tone === "bad" ? "text-hot" : tone === "good" ? "text-primary" : ""}`}>{typeof value === "number" ? value.toLocaleString() : value}</p>
      {hint && <p className="mt-2 text-[11px] leading-4 text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Bars({ rows, max, fmt = (n: number) => `${n}%`, tone = "bg-primary" }: { rows: { label: string; value: number; note?: string }[]; max?: number; fmt?: (n: number) => string; tone?: string }) {
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-sm text-muted-foreground">No data yet.</p>}
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[110px_1fr_auto] items-center gap-3 text-xs">
          <span className="truncate text-muted-foreground" title={r.label}>{r.label}</span>
          <div className="h-2.5 bg-secondary"><div className={`h-full ${tone}`} style={{ width: `${Math.max(1, (r.value / m) * 100)}%` }} /></div>
          <span className="w-24 text-right font-mono tabular">{fmt(r.value)}{r.note ? <span className="ml-1 text-muted-foreground">{r.note}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

function Funnel({ steps }: { steps: { label: string; n: number; ofStart: number; ofPrev: number; hint?: string }[] }) {
  return (
    <div className="space-y-2.5">
      {steps.map((s, i) => {
        const bad = i > 0 && s.ofPrev < 50;
        return (
          <div key={s.label}>
            <div className="flex items-baseline justify-between text-xs">
              <span className="font-medium">{s.label}</span>
              <span className="font-mono tabular">{s.n.toLocaleString()} <span className="text-muted-foreground">· {s.ofStart}%</span>{i > 0 && <span className={`ml-2 ${bad ? "text-hot" : "text-muted-foreground"}`}>{bad && <TrendingDown className="mr-0.5 inline h-3 w-3" />}{s.ofPrev}% of prev</span>}</span>
            </div>
            <div className="mt-1 h-3 bg-secondary"><div className={`h-full ${bad ? "bg-hot" : "bg-primary"}`} style={{ width: `${Math.max(s.n ? 1.5 : 0, s.ofStart)}%` }} /></div>
            {s.hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{s.hint}</p>}
          </div>
        );
      })}
    </div>
  );
}

function DauChart({ series }: { series: { day: string; dau: number; newUsers: number; returning: number; signups: number }[] }) {
  const max = Math.max(1, ...series.map((s) => s.dau), ...series.map((s) => s.signups));
  const W = 640, H = 150, bw = W / series.length;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full" role="img" aria-label="Daily active users, new versus returning">
        {series.map((s, i) => {
          const hr = (s.returning / max) * H, hn = (s.newUsers / max) * H;
          return (
            <g key={s.day}>
              <title>{`${s.day}: ${s.dau} active (${s.newUsers} new, ${s.returning} returning), ${s.signups} signups`}</title>
              <rect x={i * bw + 2} y={H - hr} width={bw - 4} height={hr} className="fill-primary" />
              <rect x={i * bw + 2} y={H - hr - hn} width={bw - 4} height={hn} className="fill-signal" />
              {i % Math.ceil(series.length / 8) === 0 && <text x={i * bw + bw / 2} y={H + 13} textAnchor="middle" className="fill-muted-foreground font-mono" fontSize="9">{s.day.slice(5)}</text>}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex gap-4 text-[11px] text-muted-foreground"><span><span className="mr-1 inline-block h-2 w-2 bg-primary" />Returning users</span><span><span className="mr-1 inline-block h-2 w-2 bg-signal" />New users</span></div>
    </div>
  );
}

function Heat({ heat }: { heat: number[][] }) {
  const max = Math.max(1, ...heat.flat());
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[520px]">
        {heat.map((row, d) => (
          <div key={d} className="flex items-center gap-[2px] py-[1px]">
            <span className="w-8 font-mono text-[9px] text-muted-foreground">{names[d]}</span>
            {row.map((v, h) => <div key={h} title={`${names[d]} ${h}:00 UTC — ${v} video starts`} className="h-3.5 flex-1 bg-primary" style={{ opacity: v ? 0.12 + 0.88 * (v / max) : 0.05 }} />)}
          </div>
        ))}
        <div className="ml-8 mt-1 flex justify-between font-mono text-[9px] text-muted-foreground"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h UTC</span></div>
      </div>
    </div>
  );
}

function Cohorts({ rows, avg }: { rows: { day: string; size: number; d1: number | null; d2: number | null; d3: number | null; d7: number | null }[]; avg: Record<string, number | null> }) {
  const cell = (v: number | null) => (
    <td className="px-2 py-1.5 text-center font-mono tabular text-xs" style={v == null ? undefined : { background: `color-mix(in oklab, var(--primary) ${Math.min(80, v * 0.9)}%, transparent)` }}>{v == null ? <span className="text-muted-foreground">·</span> : `${v}%`}</td>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-xs">
        <thead className="text-left text-muted-foreground"><tr><th className="px-2 py-2 font-medium">Signup day</th><th className="px-2 text-center font-medium">Users</th>{["Day 1", "Day 2", "Day 3", "Day 7"].map((h) => <th key={h} className="px-2 text-center font-medium">{h}</th>)}</tr></thead>
        <tbody>
          <tr className="border-b border-border font-semibold"><td className="px-2 py-1.5">All matured users</td><td className="text-center font-mono">{avg["n1"] ?? 0}</td>{cell(avg["d1"] ?? null)}<td />{cell(avg["d3"] ?? null)}{cell(avg["d7"] ?? null)}</tr>
          {rows.filter((r) => r.size > 0).map((r) => <tr key={r.day}><td className="px-2 py-1.5 font-mono">{r.day.slice(5)}</td><td className="text-center font-mono">{r.size}</td>{cell(r.d1)}{cell(r.d2)}{cell(r.d3)}{cell(r.d7)}</tr>)}
          {rows.every((r) => r.size === 0) && <tr><td colSpan={6} className="px-2 py-4 text-muted-foreground">No signups in this window.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function DimTable({ rows, label }: { rows: { key: string; users: number; activationRate: number; returnRate: number; ads: number }[]; label: string }) {
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted-foreground"><tr><th className="py-1.5 font-medium">{label}</th><th className="text-right font-medium">Users</th><th className="text-right font-medium">Earned</th><th className="text-right font-medium">Returned</th></tr></thead>
      <tbody className="divide-y divide-border">
        {rows.map((r) => <tr key={r.key}><td className="py-1.5 pr-2 capitalize">{r.key}</td><td className="text-right font-mono">{r.users}</td><td className="text-right font-mono">{r.activationRate}%</td><td className="text-right font-mono">{r.returnRate}%</td></tr>)}
        {rows.length === 0 && <tr><td colSpan={4} className="py-3 text-muted-foreground">No data yet.</td></tr>}
      </tbody>
    </table>
  );
}

const SEV: Record<string, { cls: string; icon: typeof Info }> = {
  high: { cls: "border-l-hot", icon: AlertTriangle }, medium: { cls: "border-l-signal", icon: AlertTriangle }, info: { cls: "border-l-border", icon: Info },
};

export function AnalyticsPanel() {
  const [days, setDays] = useState(30);
  const fn = useServerFn(getAnalytics);
  const exportFn = useServerFn(exportData);
  const q = useQuery({ queryKey: analyticsKey(days), queryFn: () => fn({ data: { days } }), staleTime: 60_000 });
  const [openSeg, setOpenSeg] = useState<string | null>(null);

  async function download(kind: "users" | "events" | "sessions" | "api") {
    try {
      const r = await exportFn({ data: { kind } });
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: r.filename });
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch { toast.error("Export failed"); }
  }

  if (q.isLoading) return <div className="panel animate-pulse p-10 text-sm text-muted-foreground">Crunching your data…</div>;
  if (q.isError || !q.data) return <div className="panel p-6 text-sm text-hot">Could not load analytics. <button className="underline" onClick={() => q.refetch()}>Retry</button></div>;
  const d = q.data as AdminAnalytics;
  const o = d.overview as Record<string, any>;
  const w = d.watch as Record<string, any>;
  const api = d.api as Record<string, any>;
  const au = d.audience as Record<string, any>;
  const tr = d.traffic as Record<string, any>;
  const seg = (d.segments as any[]).find((s) => s.id === openSeg);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 border border-border p-1">
          {[7, 30, 90].map((n) => <button key={n} onClick={() => setDays(n)} className={`px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] ${days === n ? "bg-foreground text-card" : "text-muted-foreground hover:text-foreground"}`}>{n}d</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted-foreground">Export CSV</span>
          {(["users", "events", "sessions", "api"] as const).map((k) => <Button key={k} variant="outline" size="sm" className="font-mono text-[10px] uppercase tracking-[0.12em]" onClick={() => download(k)}><Download className="h-3 w-3" /> {k}</Button>)}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Real users" value={o["users"]} hint={`${o["signupsWindow"]} in last ${d.windowDays}d`} />
        <Kpi label="Got paid ≥ once" value={pctFmt(o["activationRate"])} hint={`${o["activated"]} users`} tone={o["activationRate"] < 40 ? "bad" : "good"} />
        <Kpi label="Came back" value={pctFmt(o["returnedRate"])} hint="Active on 2+ days" tone={o["returnedRate"] < 30 ? "bad" : undefined} />
        <Kpi label="DAU / MAU" value={`${o["dau"]} / ${o["mau"]}`} hint={`Stickiness ${o["stickiness"]}%`} />
        <Kpi label="Ads per paid user" value={o["avgAdsPerActivated"]} hint="Goal: lots of ads" />
        <Kpi label="Idle money" value={formatUsd(o["idleMoney"])} hint={`${o["idleUsers"]} inactive 3d+`} tone={o["idleUsers"] ? "bad" : undefined} />
      </div>

      <Card title="What's going wrong" sub="Generated from the numbers below. Highest impact first.">
        <div className="space-y-3">
          {d.insights.length === 0 && <p className="text-sm text-muted-foreground">Nothing alarming yet.</p>}
          {d.insights.map((i, n) => {
            const S = SEV[i.severity] ?? SEV["info"]!;
            const Icon = S.icon;
            return (
              <div key={n} className={`border-l-2 bg-secondary/40 px-4 py-3 ${S.cls}`}>
                <p className="flex items-start gap-2 text-sm font-semibold"><Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${i.severity === "high" ? "text-hot" : "text-muted-foreground"}`} />{i.title}</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">{i.evidence}</p>
                <p className="mt-1.5 text-xs leading-5"><span className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">Fix </span>{i.fix}</p>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Economics" sub="What watching pays versus what using the product costs. This is where retention is won or lost.">
        {(() => { const e = d.economics as any; if (!e) return <p className="text-sm text-muted-foreground">Economics appears once the database worker is deployed with the latest version.</p>; return (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi label="Pay per ad" value={`$${e.rewardUsd.toFixed(2)}`} />
              {e.effortMinPerMessage != null && <Kpi label="Minutes per message" value={`${e.effortMinPerMessage}`} hint={`${e.payRate}% of videos pay`} tone={e.effortMinPerMessage >= 5 ? "bad" : "good"} />}
              <Kpi label="Median call cost" value={`$${e.medianCallUsd.toFixed(2)}`} hint={`≈ ${e.adsPerMedianCall} ads`} tone={e.adsPerMedianCall >= 2 ? "bad" : "good"} />
              <Kpi label="Burned bonus on 1 call" value={`${e.bonusBurners}/${e.firstCallUsers}`} hint={`${e.burnedAndWatched} then watched`} tone={e.firstCallUsers && e.bonusBurners / e.firstCallUsers >= 0.4 ? "bad" : undefined} />
              <Kpi label="Credit outstanding" value={`$${e.liabilityUsd.toFixed(0)}`} hint={`top 5 hold ${e.top5SharePct}%`} />
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              <div><div className="eyebrow mb-2">Ads needed per call, by model</div>
                <Bars rows={e.adsPerCall.map((m: any) => ({ label: m.model, value: m.adsNeeded, note: `$${m.medianUsd.toFixed(2)} · ${m.calls} calls` }))} fmt={(n) => `${n} ads`} tone="bg-hot" /></div>
              <div><div className="eyebrow mb-2">Reward rate history</div>
                <div className="space-y-1 text-sm">{e.rewardHistory.map((r: any) => <div key={r.first + r.usd} className="flex justify-between border-b border-border py-1"><span className="font-mono">${r.usd.toFixed(2)} / ad</span><span className="text-muted-foreground">{r.n} paid · {r.first}{r.last !== r.first ? ` → ${r.last}` : ""}</span></div>)}</div>
                <div className="eyebrow mb-2 mt-5">Signups per day</div>
                <Bars rows={e.signupSeries.map((x: any) => ({ label: x.day.slice(5), value: x.n }))} fmt={(n) => String(n)} />
              </div>
            </div>
          </div>
        ); })()}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Earn funnel" sub={`Users who signed up in the last ${d.windowDays} days. Red = more than half lost at that step.`}><Funnel steps={(d.funnels as any).earn} /></Card>
        <Card title="Spend funnel (API)" sub="From signup to actually calling a model."><Funnel steps={(d.funnels as any).spend} />
          <div className="mt-5 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
            <div className="bg-secondary p-2.5"><b className="font-mono text-foreground">{api["noDiscordWithBalance"]}</b> have balance but no Discord</div>
            <div className="bg-secondary p-2.5"><b className="font-mono text-foreground">{api["keyNoCall"]}</b> made a key, never called</div>
            <div className="bg-secondary p-2.5">Median to 1st call <b className="font-mono text-foreground">{minFmt(api["medianMinToFirstCall"])}</b></div>
            <div className="bg-secondary p-2.5">Median to 1st paid ad <b className="font-mono text-foreground">{minFmt(o["medianMinToFirstClaim"])}</b></div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Daily active users" sub="New vs returning. A thin teal base means people don't come back."><DauChart series={d.series} /></Card>
        <Card title="Retention by signup day" sub="Share of each day's signups active exactly N days later."><Cohorts rows={d.cohorts} avg={d.avgRet} /><div className="mt-5"><Funnel steps={(d.funnels as any).retain} /></div></Card>
      </div>

      <Card title="Where every user is stuck" sub="Each user lands in exactly one bucket. Click a bucket to see who.">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(d.segments as any[]).map((s) => (
            <button key={s.id} onClick={() => setOpenSeg(openSeg === s.id ? null : s.id)} className={`border p-3 text-left transition-colors hover:border-primary ${openSeg === s.id ? "border-primary bg-secondary" : "border-border"}`}>
              <div className="flex items-baseline justify-between"><span className={`px-1.5 py-0.5 text-[10px] font-medium ${SEGMENT_STYLE[s.id] ?? ""}`}>{s.label}</span><span className="readout text-xl">{s.n}</span></div>
              <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">{s.desc}</p>
              <p className="mt-1 font-mono text-[10px] text-muted-foreground">{s.pct}% of users · avg {formatUsd(s.avgBalance)} held</p>
            </button>
          ))}
        </div>
        {seg && (
          <div className="mt-4 overflow-x-auto border border-border">
            <table className="w-full min-w-[520px] text-xs">
              <thead className="bg-secondary text-left text-muted-foreground"><tr><th className="px-3 py-2 font-medium">User</th><th className="font-medium">Signed up</th><th className="font-medium">Last active</th><th className="font-medium">Ads</th><th className="font-medium">Held</th><th className="font-medium">Device</th></tr></thead>
              <tbody className="divide-y divide-border">{seg.sample.map((u: any) => <tr key={u.id}><td className="px-3 py-1.5">{u.email}</td><td>{new Date(u.created_at).toLocaleDateString()}</td><td>{new Date(u.lastActive).toLocaleDateString()}</td><td className="font-mono">{u.claims}</td><td className="font-mono">{formatUsd(u.credits)}</td><td className="capitalize">{u.device}</td></tr>)}
                {seg.sample.length === 0 && <tr><td colSpan={6} className="px-3 py-3 text-muted-foreground">Nobody here. 🎉</td></tr>}</tbody>
            </table>
            {seg.n > seg.sample.length && <p className="px-3 py-2 text-[11px] text-muted-foreground">Showing {seg.sample.length} of {seg.n}. Export users CSV for the full list.</p>}
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Watch quality" sub={`${w["sessions"]} video sessions · ${pctFmt(w["completionRate"])} finish · ${w["finishedNoClaim"]} finished but never paid`}>
          <p className="eyebrow mb-2">Finish rate by required watch time</p>
          <Bars rows={(w["byLength"] as any[]).map((r) => ({ label: r.key, value: r.completionRate, note: `n=${r.starts}` }))} max={100} />
          <p className="eyebrow mb-2 mt-5">Finish rate by platform</p>
          <Bars rows={(w["byPlatform"] as any[]).map((r) => ({ label: r.key, value: r.completionRate, note: `n=${r.starts}` }))} max={100} />
          <p className="eyebrow mb-2 mt-5">How far unfinished sessions got</p>
          <Bars rows={(w["abandon"] as any[]).map((r) => ({ label: r.label, value: r.n }))} fmt={(n) => String(n)} tone="bg-hot" />
        </Card>
        <Card title="Why payouts fail" sub={`${w["claimOk"]} paid · ${w["claimAttempts"] - w["claimOk"]} rejected of ${w["claimAttempts"]} attempts (server-tracked)`}>
          <Bars rows={(w["claimFails"] as any[]).slice(0, 8).map((r) => ({ label: r.key, value: r.n, note: `${r.users}u` }))} fmt={(n) => String(n)} tone="bg-hot" />
          <p className="eyebrow mb-2 mt-5">Couldn't start a video</p>
          <Bars rows={(w["watchStartFails"] as any[]).slice(0, 6).map((r) => ({ label: r.key, value: r.n, note: `${r.users}u` }))} fmt={(n) => String(n)} tone="bg-hot" />
          <p className="eyebrow mb-2 mt-5">Video load errors / skips</p>
          <p className="text-xs text-muted-foreground">{(w["videoErrors"] as any[]).reduce((a, r) => a + r.n, 0)} load errors · {w["skips"]} manual skips</p>
          <p className="eyebrow mb-2 mt-5">Did the player even load?</p>
          {w["player"]?.tracked ? (
            <ul className="space-y-1 text-xs">
              {(w["player"].rows as any[]).map((r) => (
                <li key={r.platform} className="flex justify-between gap-3"><span className="capitalize">{r.platform}</span><span className={r.noReadyPct >= 20 ? "text-hot" : "text-muted-foreground"}>{r.noReadyPct}% blank after 10s · {r.medianReadyMs != null ? `${(r.medianReadyMs / 1000).toFixed(1)}s to load` : "n/a"} · n={r.ready + r.noReady}</span></li>
              ))}
            </ul>
          ) : <p className="text-xs text-muted-foreground">Collecting. Starts counting from the next deploy.</p>}
        </Card>
      </div>

      <Card title="Growth experiments" sub="Each user is assigned one variant for good. Control sees nothing, so lifts are real. A result only counts as confident with 30+ users per arm and z of 1.96 or more.">
        {!d.experiments || !Object.keys(d.experiments).length ? (
          <p className="text-xs text-muted-foreground">Collecting. Popups start logging exposure after the next deploy and show up here.</p>
        ) : (
          <div className="space-y-6">
            {Object.entries(d.experiments as Record<string, any>).map(([exp, e]) => (
              <div key={exp}>
                <p className="eyebrow mb-2">{exp === "invite_pop" ? "Invite popup (goal: copied the invite link)" : "Low-balance popup (goal: watched a video within 24h)"}</p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-xs">
                    <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-3">Variant</th><th className="pr-3">Exposed</th><th className="pr-3">Clicked</th><th className="pr-3">{exp === "invite_pop" ? "Copied" : "Watched"}</th><th className="pr-3">{exp === "invite_pop" ? "Invited anyone" : "Earned"}</th>{exp === "invite_pop" && <th className="pr-3">Friend verified</th>}<th>vs control</th></tr></thead>
                    <tbody>
                      {(e.rows as any[]).map((r) => (
                        <tr key={r.variant} className="border-t border-border">
                          <td className="py-1.5 pr-3 font-mono">{r.variant}</td><td className="pr-3">{r.exposed}</td><td className="pr-3">{r.clicked}</td>
                          <td className="pr-3">{exp === "invite_pop" ? r.copied : r.watched} <span className="text-muted-foreground">({r.primaryRate}%)</span></td>
                          <td className="pr-3">{exp === "invite_pop" ? r.referrals : r.earned}</td>
                          {exp === "invite_pop" && <td className="pr-3">{r.qualified}</td>}
                          <td>{r.vsControl ? <span className={r.vsControl.confident ? (r.vsControl.liftPts > 0 ? "text-primary" : "text-hot") : "text-muted-foreground"}>{r.vsControl.liftPts > 0 ? "+" : ""}{r.vsControl.liftPts} pts {r.vsControl.confident ? "· confident" : "· not enough data"}</span> : "baseline"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {d.love && (
        <Card title="Do people like it?" sub={d.love.verdict}>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="text-xs">
              <p className="eyebrow mb-1">Reply thumbs</p>
              <p className="text-lg">{d.love.thumbs.pctUp == null ? "no votes yet" : `${d.love.thumbs.pctUp}% up`} <span className="text-muted-foreground">({d.love.thumbs.up} up, {d.love.thumbs.down} down)</span></p>
              {d.love.thumbs.reasons.length > 0 && <p className="mt-1 text-muted-foreground">Why down: {d.love.thumbs.reasons.map((r: any) => `${r.reason} ${r.n}`).join(", ")}</p>}
              {d.love.thumbs.byModel.slice(0, 6).map((m: any) => <p key={m.model} className="text-muted-foreground">{m.model}: {m.pctUp ?? "-"}% up ({m.up + m.down})</p>)}
            </div>
            <div className="text-xs">
              <p className="eyebrow mb-1">Would recommend (0-10)</p>
              <p className="text-lg">{d.love.nps.score == null ? "no answers yet" : `NPS ${d.love.nps.score}`} <span className="text-muted-foreground">({d.love.nps.n} answers)</span></p>
              <p className="text-muted-foreground">{d.love.nps.promoters} promoters, {d.love.nps.detractors} detractors</p>
              <p className="eyebrow mb-1 mt-3">Comes back after day 1</p>
              <p>Chatted: {d.love.behaviour.chatReturnPct ?? "-"}% ({d.love.behaviour.chatUsers}) · never chatted: {d.love.behaviour.nonChatReturnPct ?? "-"}%</p>
              <p className="text-muted-foreground">Thumbs up: {d.love.behaviour.thumbsUpReturnPct ?? "-"}% · thumbs down: {d.love.behaviour.thumbsDownReturnPct ?? "-"}%</p>
            </div>
            <div className="text-xs">
              <p className="eyebrow mb-1">Accounting</p>
              <p>Credit issued ${d.love.accounting.issuedUsd.toFixed(2)} · used ${d.love.accounting.spentUsd.toFixed(2)} ({d.love.accounting.usedPct}%)</p>
              <p>Left in wallets ${d.love.accounting.outstandingUsd.toFixed(2)}</p>
              <p>Est. provider cost ${d.love.accounting.estProviderCostUsd.toFixed(2)} (ratio {d.love.accounting.costRatio})</p>
              <p>Est. revenue ${d.love.accounting.estRevenueUsd.toFixed(2)} ({d.love.accounting.videos} videos x ${d.love.accounting.revPerVideo})</p>
              <p className={d.love.accounting.estMarginUsd < 0 ? "text-hot" : ""}>Est. margin ${d.love.accounting.estMarginUsd.toFixed(2)} · cost per active user ${d.love.accounting.costPerActiveUserUsd.toFixed(3)}</p>
              <p className="mt-1 text-muted-foreground">{d.love.accounting.assumptions} Settings: cost_ratio, revenue_per_video_usd.</p>
            </div>
          </div>
        </Card>
      )}
      {d.grants && (
        <Card title="Automatic credit grants" sub={`Real credit added to wallets by experiments. Budget today: ${(d.grants.spentToday / 10000).toFixed(2)} of $${(d.grants.dailyCap / 10000).toFixed(2)} (face value). ${d.grants.enabled ? "Switch is ON." : "Switch is OFF, nothing is paid."} Control = holdout, gets nothing.`}>
          {!Object.keys(d.grants.offers ?? {}).length ? <p className="text-xs text-muted-foreground">No grants logged yet. Offers appear once eligible users (7+ days old, 3+ videos, away 2+ days; or reaching their 3rd video) show up.</p> : (
            <div className="space-y-5">
              {Object.entries(d.grants.offers as Record<string, any[]>).map(([offer, rows]) => (
                <div key={offer}>
                  <p className="eyebrow mb-2">{offer === "comeback" ? "Welcome back bonus (pays after next verified video)" : "3rd video milestone bonus"}</p>
                  <table className="w-full min-w-[420px] text-xs">
                    <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-3">Arm</th><th className="pr-3">Users</th><th className="pr-3">Paid</th><th className="pr-3">Credit given</th><th>Came back within 7d</th></tr></thead>
                    <tbody>{rows.map((r) => <tr key={r.variant} className="border-t border-border"><td className="py-1.5 pr-3 font-mono">{r.variant}</td><td className="pr-3">{r.n}</td><td className="pr-3">{r.paid}</td><td className="pr-3">${(r.tokens / 10000).toFixed(2)}</td><td>{r.returned} <span className="text-muted-foreground">({r.n ? Math.round((r.returned / r.n) * 100) : 0}%)</span></td></tr>)}</tbody>
                  </table>
                </div>
              ))}
              <p className="text-[11px] text-muted-foreground">Kill switch: set app setting grants_enabled to 0. Daily budget: grants_daily_cap (tokens). Lifetime cap is $5 per user.</p>
            </div>
          )}
        </Card>
      )}

      <Card title="Videos to fix or drop" sub="Lowest finish rate first (3+ starts). Replace these in the Videos tab.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="text-left text-muted-foreground"><tr>{["Brand", "Platform", "Starts", "Finish", "Paid", "Avg watched", "Skips", "Errors"].map((h) => <th key={h} className="py-1.5 pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">
              {(w["worstAds"] as any[]).map((a) => <tr key={a.adId}><td className="py-1.5 pr-3">{a.company}{a.sponsored && <span className="ml-1 text-[9px] text-primary">SPONSORED</span>}</td><td className="capitalize">{a.platform}</td><td className="font-mono">{a.starts}</td><td className={`font-mono ${a.completionRate < 30 ? "text-hot" : ""}`}>{a.completionRate}%</td><td className="font-mono">{a.claimRate}%</td><td className="font-mono">{a.avgWatchedSec}s</td><td className="font-mono">{a.skips}</td><td className="font-mono">{a.errors}</td></tr>)}
              {(w["worstAds"] as any[]).length === 0 && <tr><td colSpan={8} className="py-3 text-muted-foreground">Not enough views per video yet (need 3+).</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Models & API demand" sub="What people call, what they hit locked, and what they ask for.">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1.5 font-medium">Model</th><th className="text-right font-medium">Calls</th><th className="text-right font-medium">Users</th><th className="text-right font-medium">Failed</th><th className="text-right font-medium">p50</th></tr></thead>
            <tbody className="divide-y divide-border">
              {(api["models"] as any[]).map((m) => <tr key={m.model}><td className="py-1.5">{m.model}</td><td className="text-right font-mono">{m.calls}</td><td className="text-right font-mono">{m.users}</td><td className={`text-right font-mono ${m.failRate >= 20 ? "text-hot" : ""}`}>{m.failRate}%</td><td className="text-right font-mono">{m.p50Ms ? `${(m.p50Ms / 1000).toFixed(1)}s` : "—"}</td></tr>)}
              {(api["models"] as any[]).length === 0 && <tr><td colSpan={5} className="py-3 text-muted-foreground">No API calls in this window.</td></tr>}
            </tbody>
          </table>
          <p className="eyebrow mb-2 mt-5">Locked-model attempts (wanted, couldn't use)</p>
          <Bars rows={(api["lockedAttempts"] as any[]).slice(0, 6).map((r) => ({ label: r.key, value: r.n, note: `${r.users}u` }))} fmt={(n) => String(n)} tone="bg-signal" />
          <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
            <div className="bg-secondary p-2.5"><b className="font-mono text-foreground">{api["discordRequired"].n}</b> refused: Discord not linked</div>
            <div className="bg-secondary p-2.5"><b className="font-mono text-foreground">{api["insufficient"].n}</b> refused: no balance</div>
          </div>
          {(api["modelRequests"] as any[]).length > 0 && <>
            <p className="eyebrow mb-2 mt-5">Requested by users</p>
            <ul className="space-y-1 text-xs">{(api["modelRequests"] as any[]).slice(0, 8).map((r, i) => <li key={i} className="border-l-2 border-primary pl-2">“{r.text}”</li>)}</ul>
          </>}
        </Card>
        <Card title="Traffic → signup" sub={tr["trackingLive"] ? `${tr["events"].toLocaleString()} events tracked in window` : "Tracking just went live — page-level data appears as people visit."}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi label="Visitors" value={tr["visitors"]} /><Kpi label="Saw sign-in" value={tr["sawAuth"]} /><Kpi label="Clicked login" value={tr["clickedAuth"]} /><Kpi label="Signed up" value={tr["signups"]} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
            <div className="bg-secondary p-2.5">Visitor → signup <b className="font-mono text-foreground">{pctFmt(tr["visitorToSignup"])}</b></div>
            <div className="bg-secondary p-2.5">Bounce <b className="font-mono text-foreground">{pctFmt(tr["bounceRate"])}</b></div>
            <div className="bg-secondary p-2.5">Active min / day <b className="font-mono text-foreground">{tr["avgEngagedMinPerActiveDay"] ?? "—"}</b></div>
            <div className="bg-secondary p-2.5">Page views <b className="font-mono text-foreground">{tr["pageViews"]}</b></div>
          </div>
          <p className="eyebrow mb-2 mt-5">Top pages</p>
          <Bars rows={(tr["topPages"] as any[]).map((r) => ({ label: r.path, value: r.n }))} fmt={(n) => String(n)} />
          {(tr["authErrors"] as any[]).length > 0 && <><p className="eyebrow mb-2 mt-5">Sign-in errors</p><Bars rows={(tr["authErrors"] as any[]).map((r) => ({ label: r.key, value: r.n }))} fmt={(n) => String(n)} tone="bg-hot" /></>}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Who they are" sub="Earned = got paid at least once. Returned = active on 2+ days.">
          <div className="space-y-5"><DimTable rows={au["source"]} label="Source" /><DimTable rows={au["country"]} label="Country" /><DimTable rows={au["device"]} label="Device" /><DimTable rows={au["os"]} label="OS" /></div>
        </Card>
        <Card title="When they watch" sub="Video starts by weekday and hour (UTC). Schedule new videos and win-back messages for the bright cells.">
          <Heat heat={au["heat"]} />
          <div className="mt-5 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
            <div className="bg-secondary p-2.5">Blocked <b className="font-mono text-foreground">{au["blocked"].n}</b> ({au["blocked"].rate}%)</div>
            <div className="bg-secondary p-2.5">Blocked for VPN <b className="font-mono text-foreground">{au["vpn"]}</b></div>
          </div>
          {au["blocked"].reasons.length > 0 && <div className="mt-3"><Bars rows={au["blocked"].reasons.slice(0, 4).map((r: any) => ({ label: r.reason.slice(0, 40), value: r.n }))} fmt={(n) => String(n)} tone="bg-hot" /></div>}
          {au["topInviters"].length > 0 && <><p className="eyebrow mb-2 mt-5">Top inviters</p><ul className="space-y-1 text-xs">{au["topInviters"].map((t: any) => <li key={t.email} className="flex justify-between"><span>{t.email}</span><span className="font-mono">{t.sent} sent · {t.qualified} qualified</span></li>)}</ul></>}
        </Card>
      </div>
    </div>
  );
}
