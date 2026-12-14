import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { getDashboard, createApiKey, revokeApiKey } from "@/lib/api/platform.functions";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Copy, KeyRound, Play, Plus, ShieldAlert, Settings } from "lucide-react";

const dashQuery = (fn: () => ReturnType<typeof getDashboard>) => queryOptions({ queryKey: ["dashboard"], queryFn: () => fn() });

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [
    { title: "Dashboard — TokenFeed" },
    { name: "description", content: "Your token balance, API keys and usage." },
    { property: "og:title", content: "Dashboard — TokenFeed" },
    { property: "og:description", content: "Manage your TokenFeed API keys and credits." },
  ] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(dashQuery(() => getDashboard())),
  component: Dashboard,
});

function Dashboard() {
  const fn = useServerFn(getDashboard);
  const { data } = useSuspenseQuery(dashQuery(fn));
  const qc = useQueryClient();
  const createFn = useServerFn(createApiKey);
  const revokeFn = useServerFn(revokeApiKey);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const p = data.profile;
  const credits = p?.credits ?? 0;
  const toNext = 10000 - (credits % 10000);

  async function create() {
    const r = await createFn({ data: { name: name || "My key" } });
    if (!r.ok) { toast.error(r.error); return; }
    setNewKey(r.key); setName(""); qc.invalidateQueries({ queryKey: ["dashboard"] });
  }

  return (
    <div className="min-h-screen">
      <SiteHeader credits={credits} />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-10">
        {p?.blocked && (
          <div className="flex items-start gap-3 rounded-2xl border border-hot/40 bg-hot/10 p-4 text-sm"><ShieldAlert className="h-5 w-5 shrink-0 text-hot" />{p.block_reason}</div>
        )}
        <div className="grid gap-6 md:grid-cols-3">
          <section className="relative overflow-hidden rounded-3xl glass p-8 shadow-card md:col-span-2">
            <div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-primary/20 blur-3xl" />
            <p className="text-sm text-muted-foreground">Hey {p?.display_name ?? "there"} — your balance</p>
            <div className="mt-2 font-display text-6xl font-black md:text-7xl"><span className="text-gradient-primary">{credits.toLocaleString()}</span></div>
            <p className="mt-1 font-mono text-xs tracking-widest text-muted-foreground">TOKENS</p>
            <div className="mt-8 h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-gradient-primary" style={{ width: `${((credits % 10000) / 10000) * 100}%` }} /></div>
            <p className="mt-2 text-xs text-muted-foreground">{toNext.toLocaleString()} to your next 10k</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button variant="hero" asChild><Link to="/watch"><Play /> Earn more</Link></Button>
              {data.isAdmin && <Button variant="glass" asChild><Link to="/admin"><Settings /> Admin</Link></Button>}
            </div>
          </section>
          <section className="rounded-3xl glass p-8 shadow-card">
            <p className="text-sm text-muted-foreground">Ads watched</p>
            <div className="mt-2 font-display text-5xl font-black">{p?.ads_watched ?? 0}</div>
            <ul className="mt-6 space-y-2 text-sm">
              {data.earnings.length === 0 && <li className="text-muted-foreground">No ads yet.</li>}
              {data.earnings.map((e) => (
                <li key={e.id} className="flex justify-between"><span className="text-muted-foreground">{e.company ?? "Ad"}</span><span className="font-mono text-primary">+{e.credits}</span></li>
              ))}
            </ul>
          </section>
        </div>

        <section className="rounded-3xl glass p-8 shadow-card">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div><h2 className="text-2xl font-bold">API keys</h2><p className="text-sm text-muted-foreground">Create as many as you need. Keys spend from one shared balance.</p></div>
            <div className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name" maxLength={60} className="w-48 rounded-full" />
              <Button variant="hero" onClick={create}><Plus /> Create key</Button>
            </div>
          </div>
          {newKey && (
            <div className="mt-6 rounded-2xl border border-primary/40 bg-primary/10 p-4">
              <p className="text-sm font-semibold">Copy your key now — you won't see it again.</p>
              <div className="mt-2 flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded-xl bg-background/60 px-3 py-2 font-mono text-sm">{newKey}</code>
                <Button size="icon" variant="glass" aria-label="Copy key" onClick={() => { navigator.clipboard.writeText(newKey); toast.success("Copied"); }}><Copy /></Button>
              </div>
            </div>
          )}
          <div className="mt-6 divide-y rounded-2xl border">
            {data.keys.length === 0 && <p className="p-6 text-sm text-muted-foreground">No keys yet.</p>}
            {data.keys.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-3">
                  <KeyRound className={`h-4 w-4 ${k.revoked ? "text-muted-foreground" : "text-primary"}`} />
                  <div><div className="font-medium">{k.name}</div><div className="font-mono text-xs text-muted-foreground">{k.prefix}…</div></div>
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span className="font-mono text-muted-foreground">{Number(k.credits_used).toLocaleString()} used</span>
                  {k.revoked ? <span className="text-xs text-muted-foreground">Revoked</span> : (
                    <AlertDialog>
                      <AlertDialogTrigger asChild><Button size="sm" variant="ghost" className="text-destructive">Revoke</Button></AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader><AlertDialogTitle>Revoke "{k.name}"?</AlertDialogTitle><AlertDialogDescription>Apps using {k.prefix}… will stop working immediately. This can't be undone.</AlertDialogDescription></AlertDialogHeader>
                        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={async () => { await revokeFn({ data: { id: k.id } }); qc.invalidateQueries({ queryKey: ["dashboard"] }); }}>Revoke</AlertDialogAction></AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-3xl glass p-8 shadow-card">
          <h2 className="text-2xl font-bold">Recent API calls</h2>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground"><tr><th className="pb-3 font-medium">Model</th><th className="pb-3 font-medium">Cost</th><th className="pb-3 font-medium">When</th></tr></thead>
              <tbody className="divide-y">
                {data.usage.length === 0 && <tr><td colSpan={3} className="py-4 text-muted-foreground">No calls yet — see the <Link to="/docs" className="text-primary underline">docs</Link>.</td></tr>}
                {data.usage.map((u) => (
                  <tr key={u.id}><td className="py-3 font-mono">{u.model}</td><td className="py-3 font-mono">{u.cost}</td><td className="py-3 text-muted-foreground">{new Date(u.created_at).toLocaleString()}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
