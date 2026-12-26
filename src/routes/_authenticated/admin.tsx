import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { getAdminData, addAd, updateAd, syncFromX, setUserBlocked, setUserOwnerLink, setUserExcluded, toggleChatUser, getChatSnapshot, adjustTokens, saveSettings, getAnalytics, getUserJourney, checkDiscordBot, type AdminChatSnapshot } from "@/lib/api/admin.functions";
import { TECH_HASHTAGS, SPONSOR_EVERY_OPTIONS } from "@/lib/rules";
import { formatUsd, tokensFromUsd } from "@/lib/money";
import { postChatMessage } from "@/lib/api/chat.functions";
import { ChatPopup } from "@/components/tf/ChatPopup";
import { AnalyticsPanel, analyticsKey, SEGMENT_LABEL, SEGMENT_STYLE } from "@/components/tf/admin/AnalyticsPanel";
import { useQuery } from "@tanstack/react-query";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { RefreshCw, Plus, Users, Eye, Coins, Activity, ShieldAlert, Film, Search, MapPin, ExternalLink, Bot, MessageSquare } from "lucide-react";

type AdminData = Awaited<ReturnType<typeof getAdminData>>;
const adminQuery = (fn: () => Promise<AdminData>) => queryOptions({ queryKey: ["admin"], queryFn: () => fn() });

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({ meta: [
    { title: "Admin — Videotron" },
    { name: "description", content: "Videotron admin dashboard." },
    { property: "og:title", content: "Admin — Videotron" },
    { property: "og:description", content: "Videotron admin dashboard." },
  ] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(adminQuery(() => getAdminData())),
  errorComponent: () => (
    <div className="grid min-h-screen place-items-center px-4 text-center">
      <div><ShieldAlert className="mx-auto h-10 w-10 text-hot" /><p className="mt-4 text-lg font-semibold">Admins only</p><Link to="/dashboard" className="mt-2 inline-block text-primary underline">Back to dashboard</Link></div>
    </div>
  ),
  component: Admin,
});

const ago = (iso?: string | null) => {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

function Stat({ icon: I, label, value }: { icon: typeof Users; label: string; value: string | number }) {
  return (
    <div className="panel p-5 shadow-card">
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><I className="h-4 w-4 text-primary" />{label}</div>
      <div className="mt-2 font-display text-2xl font-bold md:text-3xl">{typeof value === "number" ? value.toLocaleString() : value}</div>
    </div>
  );
}

function Admin() {
  const fn = useServerFn(getAdminData);
  const { data } = useSuspenseQuery(adminQuery(fn));
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const [chatUserId, setChatUserId] = useState<string | null>(null);
  const chatFn = useServerFn(toggleChatUser);
  const max = Math.max(1, ...data.days.map((d) => Math.max(d.signups, d.ownerSignups ?? 0, d.views)));
  const closeChatForUser = async () => {
    if (!chatUserId) return;
    await chatFn({ data: { id: chatUserId, enabled: false } });
    setChatUserId(null);
    toast.success("Live chat closed");
    refresh();
  };

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="font-display text-[32px] font-semibold md:text-[42px]">Admin</h1>
          <div className="flex gap-2">
            <Button variant="hero" size="sm" asChild><Link to="/agents"><Bot /> AI agents</Link></Button>
            <Button variant="glass" size="sm" onClick={refresh}><RefreshCw /> Refresh</Button>
          </div>
        </div>
        <Tabs defaultValue="overview">
          <TabsList className="h-auto flex-wrap rounded-[4px] border border-border bg-card p-1">
            {["overview", "analytics", "users", "activity", "ads", "sponsored", "liveChat", "settings"].map((t) => (
              <TabsTrigger key={t} value={t} className="rounded-[3px] font-mono text-[10px] uppercase tracking-[0.16em] data-[state=active]:bg-foreground data-[state=active]:text-card data-[state=active]:shadow-none">{t === "liveChat" ? "Live chat" : t}</TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="overview" className="mt-6 space-y-6">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat icon={Users} label="Users" value={data.stats.users} />
              <Stat icon={Eye} label="Ads watched" value={data.stats.adsWatched} />
              <Stat icon={Coins} label="Balance held" value={formatUsd((data.stats as any).tokensOutstanding ?? (data.stats as any).creditsOutstanding ?? 0)} />
              <Stat icon={Activity} label="Recent API calls" value={data.stats.apiCalls} />
              <Stat icon={Film} label="Active videos" value={data.stats.ads} />
              <Stat icon={ShieldAlert} label="Blocked users" value={data.stats.blocked} />
              <Stat icon={ShieldAlert} label="VPN hits" value={data.stats.vpnHits} />
              <Stat icon={RefreshCw} label="Signups via owner link" value={data.stats.ownerLinkSignups ?? 0} />
              <Stat icon={RefreshCw} label="Last X sync" value={data.settings.lastXSync ? ago(new Date(data.settings.lastXSync).toISOString()) : "never"} />
            </div>
            <div className="panel p-6 shadow-card">
              <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Last 14 days</h2>
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground"><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-[4px] bg-primary" />Signups</span><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-[4px] bg-signal" />Owner link</span><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-[4px] bg-hot" />Ads watched</span></div>
              </div>
              <div className="mt-6 flex h-40 items-end gap-1.5">
                {data.days.map((d) => (
                  <div key={d.day} className="flex flex-1 flex-col items-center gap-1" title={`${d.day}: ${d.signups} signups, ${d.ownerSignups ?? 0} via owner link, ${d.views} views`}>
                    <div className="flex h-32 w-full items-end gap-0.5">
                      <div className="flex-1 rounded-t bg-primary" style={{ height: `${(d.signups / max) * 100}%` }} />
                      <div className="flex-1 rounded-t bg-signal" style={{ height: `${((d.ownerSignups ?? 0) / max) * 100}%` }} />
                      <div className="flex-1 rounded-t bg-hot" style={{ height: `${(d.views / max) * 100}%` }} />
                    </div>
                    <span className="font-mono text-[9px] text-muted-foreground">{d.day.slice(8)}</span>
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="analytics" className="mt-6"><AnalyticsPanel /></TabsContent>

          <TabsContent value="users" className="mt-6"><UsersTab data={data} refresh={refresh} onOpenChat={(id) => setChatUserId(id)} /></TabsContent>
          <TabsContent value="activity" className="mt-6"><ActivityTab data={data} /></TabsContent>
          <TabsContent value="ads" className="mt-6"><AdsTab data={data} refresh={refresh} sponsored={false} /></TabsContent>
          <TabsContent value="sponsored" className="mt-6"><AdsTab data={data} refresh={refresh} sponsored /></TabsContent>
          <TabsContent value="liveChat" className="mt-6"><LiveChat refresh={refresh} /></TabsContent>
          <TabsContent value="settings" className="mt-6"><SettingsTab data={data} refresh={refresh} /></TabsContent>
        </Tabs>
      </main>
      <ChatPopup
        chatEnabled={!!chatUserId}
        roomUserId={chatUserId ?? undefined}
        title={chatUserId ? `Live chat · ${data.users.find((u) => u.id === chatUserId)?.display_name || data.users.find((u) => u.id === chatUserId)?.email || "User"}` : "Live chat"}
        onAdminClose={() => void closeChatForUser()}
      />
    </div>
  );
}

function UsersTab({ data, refresh, onOpenChat }: { data: AdminData; refresh: () => void; onOpenChat: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const blockFn = useServerFn(setUserBlocked);
  const ownerLinkFn = useServerFn(setUserOwnerLink);
  const excludeFn = useServerFn(setUserExcluded);
  const chatFn = useServerFn(toggleChatUser);
  const creditFn = useServerFn(adjustTokens);
  const [delta, setDelta] = useState("5");
  const analyticsFn = useServerFn(getAnalytics);
  const journeyFn = useServerFn(getUserJourney);
  const an = useQuery({ queryKey: analyticsKey(30), queryFn: () => analyticsFn({ data: { days: 30 } }), staleTime: 60_000 });
  const lifecycle = useMemo(() => new Map((an.data?.users ?? []).map((x) => [x.id, x])), [an.data]);
  const [segFilter, setSegFilter] = useState("all");
  const journey = useQuery({ queryKey: ["journey", open], queryFn: () => journeyFn({ data: { userId: open! } }), enabled: !!open, staleTime: 30_000 });
  const list = useMemo(() => data.users.filter((u) => (segFilter === "all" || lifecycle.get(u.id)?.segment === segFilter) && (!q || `${u.email} ${u.display_name} ${u.devices.map((d: any) => `${d.ip} ${d.city} ${d.country}`).join(" ")}`.toLowerCase().includes(q.toLowerCase()))), [q, data.users, segFilter, lifecycle]);
  const u = data.users.find((x) => x.id === open);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, IP, city…" className="rounded-[4px] pl-9" /></div>
        <select value={segFilter} onChange={(e) => setSegFilter(e.target.value)} className="h-10 rounded-[4px] border border-border bg-card px-3 text-sm" aria-label="Filter by journey stage">
          <option value="all">All stages</option>
          {Object.entries(SEGMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto panel shadow-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="text-left text-xs text-muted-foreground"><tr>{["User", "Stage", "Location", "Balance", "Watched", "Days active", "Invited", "Keys", "Signed up", "Last seen", "Status"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y">
            {list.map((x) => {
              const d = x.devices[0] as any;
              const invitedCount = Number((x as any).invitedCount ?? 0);
              return (
                <tr key={x.id} className="cursor-pointer hover:bg-secondary/50" onClick={() => setOpen(x.id)}>
                  <td className="px-4 py-3"><div className="font-medium">{x.display_name}</div><div className="text-xs text-muted-foreground">{x.email}</div></td>
                  <td className="px-4 py-3">{(() => { const lc = lifecycle.get(x.id); return lc ? <span className={`px-1.5 py-0.5 text-[10px] font-medium ${SEGMENT_STYLE[lc.segment] ?? ""}`}>{SEGMENT_LABEL[lc.segment] ?? lc.segment}</span> : <span className="text-xs text-muted-foreground">…</span>; })()}</td>
                  <td className="px-4 py-3 text-xs">{d ? <>{[d.city, d.region, d.country].filter(Boolean).join(", ") || "—"}<div className="font-mono text-muted-foreground">{d.ip}</div></> : "—"}</td>
                  <td className="px-4 py-3 font-mono">{formatUsd(Number((x as any).credits ?? (x as any).tokens ?? 0))}</td>
                  <td className="px-4 py-3 font-mono">{x.ads_watched}</td>
                  <td className="px-4 py-3 font-mono">{lifecycle.get(x.id)?.daysActive ?? "—"}</td>
                  <td className="px-4 py-3 font-mono">{invitedCount}</td>
                  <td className="px-4 py-3 font-mono">{x.activeKeys}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{new Date(x.created_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{ago(x.last_seen_at)}</td>
                  <td className="px-4 py-3">{x.blocked ? <span className="rounded-[4px] bg-hot/20 px-2 py-0.5 text-xs text-hot">Blocked</span> : <span className="rounded-[4px] bg-primary/15 px-2 py-0.5 text-xs text-primary">Active</span>}</td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={11} className="px-4 py-6 text-muted-foreground">No users.</td></tr>}
          </tbody>
        </table>
      </div>
      <Sheet open={!!u} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {u && <>
            <SheetHeader><SheetTitle>{u.display_name}</SheetTitle><p className="text-sm text-muted-foreground">{u.email}</p></SheetHeader>
            <div className="mt-6 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              <div className="rounded-[4px] bg-secondary p-3"><div className="font-mono text-lg">{formatUsd(Number((u as any).credits ?? (u as any).tokens ?? 0))}</div><div className="text-xs text-muted-foreground">balance</div></div>
              <div className="rounded-[4px] bg-secondary p-3"><div className="font-mono text-lg">{u.ads_watched}</div><div className="text-xs text-muted-foreground">watched</div></div>
              <div className="rounded-[4px] bg-secondary p-3"><div className="font-mono text-lg">{Number((u as any).invitedCount ?? 0)}</div><div className="text-xs text-muted-foreground">invited</div></div>
              <div className="rounded-[4px] bg-secondary p-3"><div className="font-mono text-lg">{u.activeKeys}</div><div className="text-xs text-muted-foreground">keys</div></div>
            </div>
            <p className="mt-2 text-center text-xs text-muted-foreground">Invite earnings: <span className="font-mono text-primary">{formatUsd(Number((u as any).invitedEarned ?? 0))}</span></p>
            {(u as any).referred_by && <p className="mt-1 text-center font-mono text-[10px] text-muted-foreground">First-touch referrer: {(u as any).referred_by}{(u as any).owner_link_signup ? " · owner link" : ""}</p>}
            {u.block_reason && <p className="mt-4 rounded-[4px] bg-hot/10 p-3 text-sm text-hot">{u.block_reason}</p>}
            <div className="mt-6 space-y-2 border-y border-border py-4">
              <div className="flex items-center justify-between gap-4 text-sm">
                <span>{u.chat_enabled ? "Live chat is on" : "Start live chat"} <span className="block text-xs text-muted-foreground">Private popup for this user only. They cannot close it; close it here when you're done.</span></span>
                <Button variant="hero" size="sm" onClick={async () => {
                  if (!u.chat_enabled) await chatFn({ data: { id: u.id, enabled: true } });
                  onOpenChat(u.id);
                  refresh();
                }}><MessageSquare className="h-3.5 w-3.5" /> Live chat</Button>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-4 text-sm">
                <span>No bonus on their invite link <span className="block text-xs text-muted-foreground">Signups via their link get $0 and earn no referral rewards.</span></span>
                <Switch checked={!!(u as any).referral_rewards_disabled} onCheckedChange={async (v) => { await ownerLinkFn({ data: { id: u.id, disabled: v } }); toast.success("Saved"); refresh(); }} />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-4 text-sm">
                <span>Exclude from stats <span className="block text-xs text-muted-foreground">Hide test and throwaway accounts from charts and totals.</span></span>
                <Switch checked={!!(u as any).excluded_from_stats} onCheckedChange={async (v) => { await excludeFn({ data: { id: u.id, excluded: v } }); toast.success("Saved"); refresh(); }} />
              </label>
            </div>
            <div className="mt-6 flex flex-wrap gap-2">
              <Input value={delta} onChange={(e) => setDelta(e.target.value)} className="w-28" inputMode="decimal" aria-label="Dollar adjustment" />
              <Button variant="glass" size="sm" onClick={async () => { await creditFn({ data: { id: u.id, delta: tokensFromUsd(Number(delta) || 0) } }); toast.success("Balance updated"); refresh(); }}>Add / remove $</Button>
              <AlertDialog>
                <AlertDialogTrigger asChild><Button size="sm" variant={u.blocked ? "glass" : "destructive"}>{u.blocked ? "Unblock" : "Block"}</Button></AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader><AlertDialogTitle>{u.blocked ? "Unblock" : "Block"} {u.email}?</AlertDialogTitle><AlertDialogDescription>{u.blocked ? "They'll be able to earn again." : "They won't be able to earn or spend."}</AlertDialogDescription></AlertDialogHeader>
                  <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={async () => { await blockFn({ data: { id: u.id, blocked: !u.blocked } }); refresh(); }}>Confirm</AlertDialogAction></AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
            <h3 className="mt-8 font-bold">Journey</h3>
            {journey.isLoading && <p className="mt-3 text-sm text-muted-foreground">Loading…</p>}
            {journey.data && (
              <div className="mt-3 space-y-4 text-xs">
                {journey.data.row && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-secondary p-2.5">Stage <b className={`ml-1 px-1.5 py-0.5 ${SEGMENT_STYLE[journey.data.row["segment"]] ?? ""}`}>{SEGMENT_LABEL[journey.data.row["segment"]] ?? journey.data.row["segment"]}</b></div>
                    <div className="bg-secondary p-2.5">Active days <b className="font-mono">{journey.data.row["daysActiveCount"]}</b> · away <b className="font-mono">{journey.data.row["inactiveDays"]}d</b></div>
                    <div className="bg-secondary p-2.5">Videos started / finished / paid <b className="font-mono">{journey.data.row["starts"]}/{journey.data.row["completes"]}/{journey.data.row["claims"]}</b></div>
                    <div className="bg-secondary p-2.5">API calls <b className="font-mono">{journey.data.row["apiCalls"]}</b> · {journey.data.row["discord"] ? "Discord linked" : "No Discord"}</div>
                    <div className="bg-secondary p-2.5">{journey.data.row["device"]} · {journey.data.row["browser"]} · {journey.data.row["os"]}</div>
                    <div className="bg-secondary p-2.5">Source <b>{journey.data.row["source"]}</b></div>
                  </div>
                )}
                <div>
                  <p className="eyebrow mb-1.5">Videos</p>
                  {journey.data.sessions.length === 0 && <p className="text-muted-foreground">Never started a video.</p>}
                  {journey.data.sessions.slice(0, 12).map((x, i) => (
                    <div key={i} className="flex justify-between gap-3 border-b border-border py-1"><span>{x.company ?? "Ad"} <span className="text-muted-foreground">({x.platform})</span></span><span className="font-mono text-muted-foreground">{Math.round(x.watched_ms / 1000)}/{Math.round(x.required_ms / 1000)}s · {x.claimed ? <span className="text-primary">paid</span> : x.completed ? <span className="text-hot">no claim</span> : <span className="text-hot">left</span>}</span></div>
                  ))}
                </div>
                <div>
                  <p className="eyebrow mb-1.5">Events</p>
                  {journey.data.events.length === 0 && <p className="text-muted-foreground">No tracked events yet.</p>}
                  <div className="max-h-56 space-y-0.5 overflow-y-auto font-mono">
                    {journey.data.events.filter((e) => e.kind !== "ping").slice(0, 60).map((e, i) => <div key={i} className="flex justify-between gap-2"><span>{e.kind}{e.path ? <span className="text-muted-foreground"> {e.path}</span> : null}</span><span className="shrink-0 text-muted-foreground">{ago(e.created_at)}</span></div>)}
                  </div>
                </div>
              </div>
            )}
            <h3 className="mt-8 font-bold">Devices & locations</h3>
            <div className="mt-3 space-y-2">
              {u.devices.length === 0 && <p className="text-sm text-muted-foreground">None recorded yet.</p>}
              {u.devices.map((d: any, i: number) => (
                <div key={i} className="rounded-[4px] border p-3 text-xs">
                  <div className="flex items-center justify-between"><span className="flex items-center gap-1 font-medium"><MapPin className="h-3 w-3 text-primary" />{[d.city, d.region, d.country].filter(Boolean).join(", ") || "Unknown"}</span>{d.is_vpn && <span className="text-hot">VPN</span>}</div>
                  <div className="mt-1 font-mono text-muted-foreground">{d.ip} · {d.isp ?? "—"}</div>
                  <div className="mt-1 truncate text-muted-foreground">{d.user_agent}</div>
                  <div className="mt-1 text-muted-foreground">First {new Date(d.created_at).toLocaleString()} · Last {ago(d.last_seen)}</div>
                </div>
              ))}
            </div>
            <h3 className="mt-8 font-bold">Recent activity</h3>
            <div className="mt-3 space-y-2">
              {data.activity.filter((a) => a.email === u.email).slice(0, 30).map((a) => (
                <div key={a.id} className="flex justify-between gap-3 text-xs"><span className="text-muted-foreground">{a.detail}</span><span className={`font-mono tabular ${a.amount > 0 ? "text-primary" : "text-hot"}`}>{a.amount > 0 ? "+" : ""}{formatUsd(a.amount)}</span></div>
              ))}
            </div>
          </>}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ActivityTab({ data }: { data: AdminData }) {
  return (
    <div className="divide-y panel shadow-card">
      {data.activity.length === 0 && <p className="p-6 text-muted-foreground">No activity yet.</p>}
      {data.activity.map((a) => (
        <div key={a.id} className="flex items-start justify-between gap-4 p-4 text-sm">
          <div className="min-w-0">
            <div className="flex items-center gap-2"><span className={`rounded-[4px] px-2 py-0.5 font-mono text-[10px] uppercase ${a.kind === "WATCH" ? "bg-primary/15 text-primary" : a.kind === "api" ? "bg-hot/15 text-hot" : "bg-secondary text-foreground"}`}>{a.kind}</span><span className="truncate font-medium">{a.email}</span></div>
            <p className="mt-1 break-words text-muted-foreground">{a.detail}</p>
          </div>
          <div className="shrink-0 text-right"><div className="font-mono tabular">{a.amount > 0 ? "+" : ""}{formatUsd(a.amount)}</div><div className="text-xs text-muted-foreground">{ago(a.at)}</div></div>
        </div>
      ))}
    </div>
  );
}

function AdsTab({ data, refresh, sponsored }: { data: AdminData; refresh: () => void; sponsored: boolean }) {
  const addFn = useServerFn(addAd); const updFn = useServerFn(updateAd); const syncFn = useServerFn(syncFromX);
  const [url, setUrl] = useState(""); const [company, setCompany] = useState(""); const [desc, setDesc] = useState("");
  const [click, setClick] = useState(""); const [maxViews, setMaxViews] = useState(3);
  const [tags, setTags] = useState(TECH_HASHTAGS.join(", ")); const [syncing, setSyncing] = useState(false);
  const [q, setQ] = useState("");
  const list = data.ads.filter((a: any) => a.sponsored === sponsored && (!q || `${a.company} ${a.description}`.toLowerCase().includes(q.toLowerCase())));
  const linkFor = (a: any) => a.platform === "video" ? a.video_url : a.platform === "tiktok" ? `https://www.tiktok.com/video/${a.embed_id}` : `https://x.com/i/status/${a.embed_id}`;

  return (
    <div className="space-y-6">
      <div className={`grid gap-6 ${sponsored ? "" : "md:grid-cols-2"}`}>
        <section className="panel p-6 shadow-card">
          <h2 className="text-xl font-bold">{sponsored ? "Add a sponsored video" : "Add a video"}</h2>
          <p className="text-sm text-muted-foreground">{sponsored ? "Paste a direct video link (.mp4/.webm) or a TikTok/X link from the brand." : "Paste a TikTok video link, an X post link, or a direct video link."}</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/ad.mp4" className="md:col-span-2" />
            <Input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Brand name" />
            {sponsored && <Input value={click} onChange={(e) => setClick(e.target.value)} placeholder="Brand website (optional)" />}
            <Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What the ad is about (used to check answers)" className="md:col-span-2" />
            {sponsored && (
              <label className="flex items-center gap-3 text-sm md:col-span-2">Max times each person sees it
                <Input type="number" min={1} max={100} value={maxViews} onChange={(e) => setMaxViews(parseInt(e.target.value) || 1)} className="w-24" />
              </label>
            )}
          </div>
          {url && /^https:\/\/.+\.(mp4|webm|mov|m4v)/i.test(url) && <video src={url} className="mt-4 aspect-video w-full rounded-[4px] bg-background object-contain" controls muted />}
          <Button variant="hero" className="mt-4" onClick={async () => {
            const r = await addFn({ data: { url, company, description: desc, sponsored, clickUrl: click, maxViews } });
            if (!r.ok) { toast.error(r.error); return; } toast.success("Added"); setUrl(""); setDesc(""); setClick(""); refresh();
          }}><Plus /> Add</Button>
        </section>
        {!sponsored && (
          <section className="panel p-6 shadow-card">
            <h2 className="text-xl font-bold">Auto-collect from X</h2>
            <p className="text-sm text-muted-foreground">The feed also refreshes on its own when a viewer runs low on new videos.</p>
            <textarea value={tags} onChange={(e) => setTags(e.target.value)} rows={4} className="mt-4 w-full rounded-[4px] border bg-input/40 p-3 font-mono text-xs outline-none" />
            <Button variant="hero" disabled={!data.hasTwitter || syncing} onClick={async () => {
              setSyncing(true);
              const list = tags.split(/[,\s]+/).map((t) => t.replace(/^#/, "")).filter(Boolean).slice(0, 30);
              const r = await syncFn({ data: { hashtags: list } }); setSyncing(false);
              if (r.error) toast.error(r.error.slice(0, 300)); else toast.success(`Added ${r.added} new posts`); refresh();
            }}><RefreshCw className={syncing ? "animate-spin" : ""} /> {syncing ? "Syncing…" : "Sync now"}</Button>
          </section>
        )}
      </div>
      <div className="relative max-w-sm"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search videos…" className="rounded-[4px] pl-9" /></div>
      <section className="divide-y panel shadow-card">
        {list.length === 0 && <p className="p-6 text-muted-foreground">Nothing here yet.</p>}
        {list.map((a: any) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-[4px] bg-secondary px-2 py-0.5 font-mono text-[10px] uppercase">{a.platform}</span>
                <span className="font-medium">{a.company}</span>
                <span className="font-mono text-xs text-muted-foreground">{a.impressions} views · {a.source}</span>
              </div>
              <a href={linkFor(a)} target="_blank" rel="noopener noreferrer" className="mt-1 flex items-center gap-1 truncate font-mono text-xs text-primary hover:underline"><ExternalLink className="h-3 w-3 shrink-0" /><span className="truncate">{linkFor(a)}</span></a>
              {a.description && <p className="mt-1 truncate text-sm text-muted-foreground">{a.description}</p>}
            </div>
            <div className="flex items-center gap-3">
              {sponsored && <label className="flex items-center gap-2 text-xs text-muted-foreground">Max/person<Input type="number" min={1} max={100} defaultValue={a.max_views_per_user} className="h-8 w-16" onBlur={async (e) => { await updFn({ data: { id: a.id, maxViews: parseInt(e.target.value) || 1 } }); refresh(); }} /></label>}
              <Switch checked={a.active} onCheckedChange={async (v) => { await updFn({ data: { id: a.id, active: v } }); refresh(); }} />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function LiveChat({ refresh }: { refresh: () => void }) {
  const snapFn = useServerFn(getChatSnapshot);
  const sendFn = useServerFn(postChatMessage);
  const chatFn = useServerFn(toggleChatUser);
  const [snapshot, setSnapshot] = useState<AdminChatSnapshot>({ rooms: [], selectedUserId: null, messages: [] });
  const [selected, setSelected] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    const r = await snapFn({ data: selected ? { userId: selected } : {} });
    setSnapshot(r);
    if (!selected && r.selectedUserId) setSelected(r.selectedUserId);
  }, [snapFn, selected]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load]);

  const active = snapshot.rooms.find((r) => r.id === (selected ?? snapshot.selectedUserId));
  const rooms = snapshot.rooms.filter((r) => !q || `${r.name} ${r.email}`.toLowerCase().includes(q.toLowerCase()));
  const targetId = active?.id ?? null;

  const send = async () => {
    if (!input.trim() || !targetId) return;
    const r = await sendFn({ data: { text: input, userId: targetId } });
    if (r.ok) { setInput(""); await load(); }
    else toast.error(r.error ?? "Could not send");
  };

  return (
    <div className="grid gap-6 md:grid-cols-[280px_1fr]">
      <section className="panel flex h-[540px] flex-col shadow-card">
        <div className="border-b border-border px-4 py-4">
          <div className="flex items-center gap-2"><MessageSquare className="h-4 w-4 text-primary" /><h2 className="text-lg font-bold">User chats</h2></div>
          <div className="relative mt-3"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a user…" className="rounded-[4px] pl-9" /></div>
        </div>
        <div className="flex-1 divide-y overflow-y-auto">
          {rooms.map((r) => (
            <button key={r.id} onClick={() => setSelected(r.id)} className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-secondary/50 ${r.id === targetId ? "bg-secondary" : ""}`}>
              <div className="min-w-0">
                <div className="truncate font-medium">{r.name}</div>
                <div className="truncate font-mono text-[10px] text-muted-foreground">{r.email}</div>
              </div>
              {r.chatEnabled && <span className="shrink-0 rounded-[4px] bg-primary/15 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-primary">On</span>}
            </button>
          ))}
          {rooms.length === 0 && <p className="p-4 text-sm text-muted-foreground">No users.</p>}
        </div>
      </section>
      <section className="panel flex h-[540px] flex-col shadow-card">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">{active ? active.name : "Private chat"}</h2>
          {active && <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{active.email}</span>}
          <div className="ml-auto flex items-center gap-3">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{snapshot.messages.length} messages</span>
            {active && (
              <Button size="sm" variant={active.chatEnabled ? "destructive" : "hero"} onClick={async () => {
                await chatFn({ data: { id: active.id, enabled: !active.chatEnabled } });
                await load();
                refresh();
                toast.success(active.chatEnabled ? "Live chat closed" : "Live chat enabled");
              }}>{active.chatEnabled ? "Close live chat" : "Enable live chat"}</Button>
            )}
          </div>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {!active && <p className="text-sm text-muted-foreground">Select a user to open their private chat room.</p>}
          {active && snapshot.messages.length === 0 && <p className="text-sm text-muted-foreground">No messages yet. Enable live chat for this user from their profile drawer or here.</p>}
          {snapshot.messages.map((m) => (
            <div key={m.id} className={`rounded-[4px] border p-3 text-sm ${m.isAdmin ? "ml-8 border-primary/40 bg-primary/10" : "mr-8 bg-secondary/50"}`}>
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">{m.name}{m.isAdmin ? " · Admin" : ""}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{ago(m.createdAt)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{m.text}</p>
            </div>
          ))}
        </div>
        <div className="flex gap-2 border-t border-border p-4">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder={active ? `Reply to ${active.name}…` : "Select a user first"} disabled={!active} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void send(); } }} />
          <Button variant="hero" onClick={() => void send()} disabled={!input.trim() || !active}>Send</Button>
        </div>
      </section>
    </div>
  );
}

function SettingsTab({ data, refresh }: { data: AdminData; refresh: () => void }) {
  return (<div className="space-y-6"><SettingsMain data={data} refresh={refresh} /><DiscordCheck /></div>);
}

function DiscordCheck() {
  const fn = useServerFn(checkDiscordBot);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Awaited<ReturnType<typeof checkDiscordBot>> | null>(null);
  return (
    <div className="panel p-6 shadow-card">
      <h2 className="text-xl font-bold">Discord auto-join</h2>
      <p className="mt-1 text-sm text-muted-foreground">Checks every prerequisite for adding new users to your server and says what to fix.</p>
      <Button className="mt-4" disabled={busy} onClick={async () => { setBusy(true); try { setRes(await fn()); } catch { toast.error("Check failed"); } finally { setBusy(false); } }}>{busy ? "Checking…" : "Check Discord bot"}</Button>
      {res && (
        <div className="mt-5 space-y-2 text-sm">
          {res.steps.map((s) => <div key={s.label} className="flex items-start gap-3 border-b border-border pb-2"><span className={`font-mono ${s.ok ? "text-primary" : "text-hot"}`}>{s.ok ? "OK" : "FAIL"}</span><span className="flex-1">{s.label}<span className="block text-xs text-muted-foreground">{s.detail}</span></span></div>)}
          {res.fix && <p className={`mt-3 border-l-2 px-3 py-2 ${res.ok ? "border-primary" : "border-hot"}`}>{res.fix}</p>}
        </div>
      )}
    </div>
  );
}

function SettingsMain({ data, refresh }: { data: AdminData; refresh: () => void }) {
  const saveFn = useServerFn(saveSettings);
  const [n, setN] = useState(data.settings.sponsorEveryN);
  const [payout, setPayout] = useState(formatUsd(data.settings.adRewardTokens ?? 2500).replace("$", ""));
  return (
    <div className="max-w-xl space-y-6">
      <section className="panel p-6 shadow-card">
        <h2 className="text-xl font-bold">Sponsored ad frequency</h2>
        <p className="mt-1 text-sm text-muted-foreground">Show one sponsored video after every N regular videos.</p>
        <div className="mt-5 flex flex-wrap gap-2">
          {SPONSOR_EVERY_OPTIONS.map((o) => (
            <button key={o} onClick={() => setN(o)} className={`rounded-[4px] px-4 py-2 font-mono text-sm transition ${n === o ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>every {o}</button>
          ))}
          <Input type="number" min={1} max={50} value={n} onChange={(e) => setN(parseInt(e.target.value) || 1)} className="w-20 rounded-[4px]" />
        </div>
        <h2 className="mt-8 text-xl font-bold">Ad payout</h2>
        <p className="mt-1 text-sm text-muted-foreground">Dollars paid for each verified ad. Keep below sponsor revenue per view.</p>
        <label className="mt-4 flex items-center gap-3 text-sm">$<Input type="number" min={0} max={50} step="0.05" value={payout} onChange={(e) => setPayout(e.target.value)} className="w-28 rounded-[4px]" /></label>
        <Button variant="hero" className="mt-6" onClick={async () => { await saveFn({ data: { sponsorEveryN: n, adRewardTokens: tokensFromUsd(Number(payout) || 0) } }); toast.success("Saved"); refresh(); }}>Save</Button>
      </section>
    </div>
  );
}
