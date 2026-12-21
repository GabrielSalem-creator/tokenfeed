import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import {
  getAgentDashboard,
  setAgentConfig,
  runAgentsNow,
  applyAgentInsight,
  ackAgentInsight,
  type AgentInsightView,
} from "@/lib/api/agents.functions";
import { formatUsd } from "@/lib/money";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Bot,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Play,
  RefreshCw,
  CircleAlert,
  CircleCheck,
  Clock,
  Cpu,
  Gauge,
  TrendingUp,
  Ban,
} from "lucide-react";

type Dashboard = Awaited<ReturnType<typeof getAgentDashboard>>;
const agentQuery = (fn: () => Promise<Dashboard>) =>
  queryOptions({ queryKey: ["agents"], queryFn: () => fn(), refetchInterval: 30_000 });

export const Route = createFileRoute("/_authenticated/agents")({
  head: () => ({
    meta: [
      { title: "AI Agents — Videotron" },
      { name: "description", content: "Autonomous agents that monitor Videotron, analyse the funnel and propose improvements." },
      { property: "og:title", content: "AI Agents — Videotron" },
      { property: "og:description", content: "Watch the agents analyse the product and decide what to fix." },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(agentQuery(() => getAgentDashboard())),
  errorComponent: () => (
    <div className="grid min-h-screen place-items-center px-4 text-center">
      <div>
        <ShieldAlert className="mx-auto h-10 w-10 text-hot" />
        <p className="mt-4 text-lg font-semibold">Admins only</p>
        <Link to="/dashboard" className="mt-2 inline-block text-primary underline">Back to dashboard</Link>
      </div>
    </div>
  ),
  component: Agents,
});

const ago = (ms?: number | string | null) => {
  if (!ms) return "never";
  const t = typeof ms === "number" ? (ms < 1e12 ? ms * 1000 : ms) : Date.parse(ms);
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 0) {
    const f = -s;
    if (f < 60) return `in ${Math.ceil(f)}s`;
    if (f < 3600) return `in ${Math.ceil(f / 60)}m`;
    return `in ${Math.ceil(f / 3600)}h`;
  }
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const sevStyle: Record<string, string> = {
  critical: "border-hot/40 bg-hot/10 text-hot",
  watch: "border-amber-400/40 bg-amber-400/10 text-amber-300",
  info: "border-primary/30 bg-primary/10 text-primary",
};

function Stat({ icon: I, label, value, hint }: { icon: typeof Bot; label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-2xl glass p-4 shadow-card">
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><I className="h-3.5 w-3.5 text-primary" />{label}</div>
      <div className="mt-1.5 font-mono text-xl font-semibold">{typeof value === "number" ? value.toLocaleString() : value}</div>
      {hint && <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Agents() {
  const fn = useServerFn(getAgentDashboard);
  const { data } = useSuspenseQuery(agentQuery(fn));
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["agents"] });
  const cfg = data.config;
  const latestRun = data.runs[0];
  const open = data.insights.filter((i) => i.status === "open");
  const snap = data.snapshot;
  const [running, setRunning] = useState(false);
  const runFn = useServerFn(runAgentsNow);
  const configFn = useServerFn(setAgentConfig);
  const [cadence, setCadence] = useState(String(cfg.cadenceMinutes));
  const [model, setModel] = useState(cfg.model);
  const [busy, setBusy] = useState<string | null>(null);

  const health = latestRun?.status === "error" ? "critical" : open.some((i) => i.severity === "critical") ? "critical" : open.some((i) => i.severity === "watch") ? "watch" : "healthy";
  const healthStyle =
    health === "critical"
      ? "border-hot/40 bg-hot/10 text-hot"
      : health === "watch"
        ? "border-amber-400/40 bg-amber-400/10 text-amber-300"
        : "border-primary/40 bg-primary/10 text-primary";

  async function saveConfig() {
    const r = await configFn({ data: { cadenceMinutes: Number(cadence) || cfg.cadenceMinutes, model } });
    if (!r.ok) { toast.error(r.error); return; }
    toast.success("Agent settings saved");
    refresh();
  }

  async function runNow() {
    setRunning(true);
    try {
      const r = await runFn();
      if (r.status === "success") toast.success(`Agent run finished · ${r.insights ?? 0} insights`);
      else if (r.status === "fallback") toast.message("Model unavailable — deterministic analysis saved");
      else toast.error(r.skipped ?? "Agent run failed");
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Agent run failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground"><Bot className="h-4 w-4 text-primary" /> Autonomous ops</div>
            <h1 className="mt-1 text-3xl font-black md:text-4xl">AI Agents</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Agents read the live ledger on a schedule, explain what is happening, and propose safe changes. Nothing is applied without a human click.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${healthStyle}`}>
              {health === "critical" ? <ShieldAlert className="h-3.5 w-3.5" /> : health === "watch" ? <Gauge className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              {health}
            </span>
            <Button variant="glass" size="sm" onClick={refresh}><RefreshCw /> Refresh</Button>
            <Button variant="hero" size="sm" onClick={runNow} disabled={running}>
              {running ? <RefreshCw className="animate-spin" /> : <Play />} {running ? "Analysing…" : "Run now"}
            </Button>
          </div>
        </div>

        {/* Control panel */}
        <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="rounded-3xl glass p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className={`grid h-10 w-10 place-items-center rounded-full ${cfg.enabled ? "bg-primary/15 text-primary" : "bg-secondary text-muted-foreground"}`}><Bot className="h-5 w-5" /></span>
                <div>
                  <div className="font-semibold">Scheduled analyst</div>
                  <div className="text-xs text-muted-foreground">
                    {cfg.enabled ? `Next run ${ago(cfg.nextRunAt)}` : "Paused"} · {cfg.ticks} runs · last {ago(cfg.lastRunAt)}
                  </div>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">{cfg.enabled ? "Enabled" : "Paused"}</span>
                <Switch
                  checked={cfg.enabled}
                  disabled={busy === "toggle"}
                  onCheckedChange={async (v) => {
                    setBusy("toggle");
                    const r = await configFn({ data: { enabled: v } });
                    setBusy(null);
                    if (!r.ok) { toast.error(r.error); return; }
                    toast.success(v ? "Agent enabled" : "Agent paused");
                    refresh();
                  }}
                />
              </label>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-muted-foreground">
                Check every
                <Select value={cadence} onValueChange={setCadence}>
                  <SelectTrigger className="mt-1 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["5", "10", "15", "30", "60", "120"].map((v) => (<SelectItem key={v} value={v}>{v} minutes</SelectItem>))}
                  </SelectContent>
                </Select>
              </label>
              <label className="text-xs text-muted-foreground">
                Model
                <Select value={model} onValueChange={setModel}>
                  <SelectTrigger className="mt-1 rounded-xl"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {data.models.map((m) => (<SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>))}
                  </SelectContent>
                </Select>
              </label>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-[11px] text-muted-foreground">
                {cfg.lastError ? <span className="text-hot">Last issue: {cfg.lastError}</span> : "Reading the ledger through the same private API the site uses."}
              </p>
              <Button variant="glass" size="sm" onClick={saveConfig}>Save</Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Stat icon={CircleAlert} label="Open findings" value={open.length} hint={`${data.insights.length} total`} />
            <Stat icon={Sparkles} label="Last run" value={ago(latestRun?.created_at)} hint={latestRun ? `${latestRun.duration_ms}ms · ${latestRun.tokens} used` : "no runs yet"} />
            <Stat icon={TrendingUp} label="Claims 24h" value={snap?.last24h?.claims ?? 0} hint={`${Math.round((snap?.last24h?.completionRate ?? 0) * 100)}% completion`} />
            <Stat icon={Cpu} label="API calls 24h" value={snap?.last24h?.apiCalls ?? 0} hint={`${formatUsd(snap?.totals?.creditsOutstanding ?? 0)} balance`} />
          </div>
        </section>

        {/* Latest narration */}
        {latestRun?.output && (
          <section className="rounded-3xl glass p-5 shadow-card">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-bold"><Sparkles className="h-4 w-4 text-primary" /> Latest analysis</h2>
              <span className="font-mono text-[11px] text-muted-foreground">{latestRun.model} · {ago(latestRun.created_at)}</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
              {String(latestRun.output).split("\n\n")[0]?.slice(0, 1200)}
            </p>
            {latestRun.error && <p className="mt-2 rounded-xl bg-amber-400/10 p-2 text-xs text-amber-300">{latestRun.error}</p>}
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          {/* Insights */}
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-lg font-bold"><CircleAlert className="h-4 w-4 text-primary" /> Findings & decisions</h2>
            {open.length === 0 && (
              <div className="rounded-3xl glass p-6 text-sm text-muted-foreground shadow-card">
                No open findings. Run the agent or wait for the next scheduled check.
              </div>
            )}
            {open.map((i) => (
              <InsightCard
                key={i.id}
                insight={i}
                busy={busy === i.id}
                onApply={async () => {
                  setBusy(i.id);
                  const r = await applyAgentInsight({ data: { id: i.id } });
                  setBusy(null);
                  if (!r.ok) { toast.error(r.error ?? "Could not apply"); return; }
                  toast.success(r.message ?? "Applied");
                  refresh();
                }}
                onAck={async () => {
                  setBusy(i.id);
                  await ackAgentInsight({ data: { id: i.id } });
                  setBusy(null);
                  refresh();
                }}
              />
            ))}
            {data.insights.filter((i) => i.status !== "open").length > 0 && (
              <details className="rounded-2xl border bg-card/40 p-4 text-sm">
                <summary className="cursor-pointer text-muted-foreground">Resolved findings ({data.insights.filter((i) => i.status !== "open").length})</summary>
                <div className="mt-3 space-y-2">
                  {data.insights.filter((i) => i.status !== "open").slice(0, 12).map((i) => (
                    <div key={i.id} className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
                      <span className="truncate">{i.title}</span>
                      <span className="shrink-0 font-mono uppercase">{i.status}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>

          {/* Snapshot + runs */}
          <aside className="space-y-6">
            <section className="rounded-3xl glass p-5 shadow-card">
              <h2 className="flex items-center gap-2 font-bold"><Gauge className="h-4 w-4 text-primary" /> Live snapshot</h2>
              {snap ? (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    {[
                      ["Users", snap.totals.users],
                      ["Active 24h", snap.totals.activeUsers24h],
                      ["Watch sessions", snap.last24h.watchSessions],
                      ["Weak claims", snap.integrity.weakClaims],
                      ["Duplicate devices", snap.integrity.duplicateDevices],
                      ["API errors 24h", snap.last24h.errors],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{label}</span>
                        <span className={`font-mono ${label === "Weak claims" && Number(value) > 0 ? "text-hot" : ""}`}>{Number(value).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4">
                    <div className="mb-1 text-[11px] uppercase tracking-wider text-muted-foreground">14-day activity</div>
                    <div className="flex h-16 items-end gap-1">
                      {snap.days.map((d) => {
                        const max = Math.max(1, ...snap.days.map((x) => Math.max(x.views, x.calls)));
                        return (
                          <div key={d.day} className="flex flex-1 flex-col justify-end" title={`${d.day}: ${d.views} views, ${d.calls} calls`}>
                            <div className="rounded-t bg-primary" style={{ height: `${(d.views / max) * 60}%` }} />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  {snap.stalledAds.length > 0 && (
                    <div className="mt-4">
                      <div className="mb-1 flex items-center gap-1 text-[11px] uppercase tracking-wider text-muted-foreground"><Ban className="h-3 w-3" /> Seen but never finished</div>
                      <div className="space-y-1 text-xs">
                        {snap.stalledAds.slice(0, 4).map((a) => (
                          <div key={a.company} className="flex justify-between gap-2"><span className="truncate">{a.company}</span><span className="font-mono text-muted-foreground">{a.impressions}</span></div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">No snapshot yet. Run the agent once.</p>
              )}
            </section>

            <section className="rounded-3xl glass p-5 shadow-card">
              <h2 className="flex items-center gap-2 font-bold"><Clock className="h-4 w-4 text-primary" /> Recent runs</h2>
              <div className="mt-3 space-y-2">
                {data.runs.slice(0, 8).map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 text-xs">
                    <span className="flex items-center gap-1.5">
                      {r.status === "success" ? <CircleCheck className="h-3.5 w-3.5 text-primary" /> : <CircleAlert className="h-3.5 w-3.5 text-amber-300" />}
                      <span className="truncate text-muted-foreground">{r.source}</span>
                    </span>
                    <span className="shrink-0 font-mono text-muted-foreground">{r.insights} · {ago(r.created_at)}</span>
                  </div>
                ))}
                {data.runs.length === 0 && <p className="text-sm text-muted-foreground">No runs yet.</p>}
              </div>
            </section>
          </aside>
        </div>

        {/* Events */}
        <section className="rounded-3xl glass p-5 shadow-card">
          <h2 className="flex items-center gap-2 font-bold"><Gauge className="h-4 w-4 text-primary" /> System events</h2>
          <div className="mt-3 space-y-1.5 font-mono text-[11px]">
            {data.events.slice(0, 20).map((e, i) => (
              <div key={`${e.created_at}-${i}`} className="flex gap-3">
                <span className="shrink-0 text-muted-foreground">{ago(e.created_at)}</span>
                <span className={`shrink-0 uppercase ${e.kind.includes("error") || e.kind === "automation" ? "text-hot" : "text-primary"}`}>{e.kind}</span>
                <span className="truncate text-muted-foreground">{e.detail ?? "—"}</span>
              </div>
            ))}
            {data.events.length === 0 && <p className="text-sm text-muted-foreground">No events yet.</p>}
          </div>
        </section>
      </main>
    </div>
  );
}

function InsightCard({
  insight,
  busy,
  onApply,
  onAck,
}: {
  insight: AgentInsightView;
  busy: boolean;
  onApply: () => void;
  onAck: () => void;
}) {
  const Icon = insight.severity === "critical" ? ShieldAlert : insight.severity === "watch" ? Gauge : Sparkles;
  return (
    <article className={`rounded-3xl border p-5 shadow-card ${sevStyle[insight.severity] ?? sevStyle["info"]}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">
          <Icon className="h-3 w-3" /> {insight.severity} · {insight.category}
        </span>
        <span className="font-mono text-[10px] opacity-70">{ago(insight.created_at)}</span>
      </div>
      <h3 className="mt-2 text-base font-bold text-foreground">{insight.title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{insight.detail}</p>
      <p className="mt-2 rounded-xl bg-background/40 p-3 text-sm"><span className="font-semibold text-foreground">Next: </span>{insight.recommendation}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {insight.action ? (
          <Button size="sm" variant="hero" disabled={busy} onClick={onApply}>
            {busy ? <RefreshCw className="animate-spin" /> : <Play />} Apply: {insight.action.type.replaceAll("_", " ")}
          </Button>
        ) : null}
        <Button size="sm" variant="glass" disabled={busy} onClick={onAck}>Dismiss</Button>
        {insight.action && <span className="font-mono text-[10px] text-muted-foreground">{JSON.stringify(insight.action)}</span>}
      </div>
    </article>
  );
}
