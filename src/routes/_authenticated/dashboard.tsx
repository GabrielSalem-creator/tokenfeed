import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getDashboard, createApiKey, revokeApiKey } from "@/lib/api/platform.functions";
import { API_KEY_COOKIE, discordSignInUrl } from "@/lib/auth-client";
import { formatUsd } from "@/lib/money";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { INVITER_BONUS_TOKENS } from "@/lib/rules";
import { Copy } from "lucide-react";

const dashQuery = (fn: () => ReturnType<typeof getDashboard>) => queryOptions({ queryKey: ["dashboard"], queryFn: () => fn() });

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [
    { title: "Dashboard — Videotron" },
    { name: "description", content: "Your balance, API keys and usage." },
    { property: "og:title", content: "Dashboard — Videotron" },
    { property: "og:description", content: "Manage your Videotron balance and API keys." },
  ] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(dashQuery(() => getDashboard())),
  component: Dashboard,
});

const fmt = (n: number) => Number(n || 0).toLocaleString("en-US");

function Dashboard() {
  const fn = useServerFn(getDashboard);
  const { data } = useSuspenseQuery(dashQuery(fn));
  const qc = useQueryClient();
  const createFn = useServerFn(createApiKey);
  const revokeFn = useServerFn(revokeApiKey);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${API_KEY_COOKIE}=([^;]*)`));
    if (!match?.[1]) return;
    setNewKey(decodeURIComponent(match[1]));
    document.cookie = `${API_KEY_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
  }, []);

  const p: any = data.profile ?? {};
  const tokens = Number(p.credits ?? p.tokens ?? 0);
  const hasDiscord = !!p.discord_id;
  const inviteCode = (data as any).invite?.code as string | undefined;
  const inviteUrl = inviteCode ? `${origin || ""}/invite/${inviteCode}` : "Generating your link...";

  async function create() {
    const r = await createFn({ data: { name: name || "My key" } });
    if (!r.ok) { toast.error(r.error); return; }
    setNewKey(r.key); setName(""); qc.invalidateQueries({ queryKey: ["dashboard"] });
  }

  return (
    <div className="min-h-screen">
      <SiteHeader tokens={tokens} />
      <main className="mx-auto max-w-6xl px-5 py-10">
        <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Account / Overview</p>
        <h1 className="mt-3 font-display text-3xl font-bold uppercase sm:text-4xl">Dashboard</h1>

        {p.blocked && (
          <div className="mt-6 border-l-2 border-hot bg-card px-4 py-3 text-sm text-hot">{p.block_reason}</div>
        )}

        <div className="mt-8 grid gap-px bg-border md:grid-cols-3">
          <section className="bg-card p-6 md:col-span-2 md:p-8">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Available balance</p>
              <span className="border border-primary px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-primary">Spendable</span>
            </div>
            <p className="mt-5 font-mono text-5xl font-semibold tabular text-foreground sm:text-6xl">{formatUsd(tokens)}</p>
            <p className="mt-2 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">Ready to spend</p>
            <div className="mt-8 flex flex-wrap gap-3 border-t border-border pt-6">
              <Button variant="hero" asChild><Link to="/watch">Earn more</Link></Button>
              <Button variant="outline" asChild><Link to="/chat">Open chat</Link></Button>
              {data.isAdmin && <Button variant="outline" asChild><Link to="/admin">Admin</Link></Button>}
              {data.isAdmin && <Button variant="outline" asChild><Link to="/agents">Agents</Link></Button>}
            </div>
          </section>
          <section className="bg-card p-6 md:p-8">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Watch ledger</p>
            <p className="mt-5 font-mono text-4xl font-semibold tabular">{fmt(p.ads_watched ?? 0)}</p>
            <p className="mt-1 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">Ads verified</p>
            <div className="mt-6 divide-y border-t border-border text-sm">
              {data.earnings.length === 0 && <p className="py-4 text-muted-foreground">No rewards yet.</p>}
              {data.earnings.map((e) => (
                <div key={e.id} className="flex justify-between gap-4 py-2.5">
                  <span className="truncate text-muted-foreground">{e.company ?? "Ad"}</span>
                  <span className="shrink-0 font-mono tabular text-primary">+{formatUsd((e as any).tokens ?? (e as any).credits ?? 0)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <section className="mt-8 border border-border border-l-2 border-l-primary bg-card p-6 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-primary">Referrals</p>
              <h2 className="mt-3 font-display text-2xl font-bold uppercase">Invite people</h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
                Share your unique link. When a new person joins from it and signs in, you both get {formatUsd(INVITER_BONUS_TOKENS)}.
              </p>
            </div>
          </div>

          <div className="mt-6 grid gap-px bg-border sm:grid-cols-2">
            <div className="bg-background p-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">People invited</p>
              <p className="mt-2 font-mono text-4xl font-semibold tabular text-foreground">{fmt((data as any).invite?.invitedCount ?? 0)}</p>
            </div>
            <div className="bg-background p-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Earned from invites</p>
              <p className="mt-2 font-mono text-4xl font-semibold tabular text-primary">{formatUsd((data as any).invite?.earnedTokens ?? 0)}</p>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Input readOnly value={inviteUrl} aria-label="Your invite link" className="font-mono text-xs" />
            <Button variant="outline" disabled={!inviteCode} onClick={() => {
              if (!inviteCode) return;
              void navigator.clipboard.writeText(`${window.location.origin}/invite/${inviteCode}`);
              toast.success("Invite link copied");
            }}>Copy link</Button>
          </div>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <Button
              variant="hero"
              disabled={!inviteCode}
              className="font-mono text-[11px] uppercase tracking-[0.14em]"
              onClick={() => {
                if (!inviteCode) return;
                const url = `${window.location.origin}/invite/${inviteCode}`;
                const text = `Opus + GPT-6 on Videotron.\n\nWatch real tech ads, earn cash, and spend it on Opus, GPT-6 and more.\n\nJoin with my link:`;
                const intent = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}&related=GabSal8`;
                window.open(intent, "_blank", "noopener,noreferrer,width=600,height=700");
              }}
            >
              Post on X
            </Button>
            <Button
              variant="outline"
              disabled={!inviteCode}
              className="font-mono text-[11px] uppercase tracking-[0.14em]"
              onClick={() => {
                if (!inviteCode) return;
                const url = `${window.location.origin}/invite/${inviteCode}`;
                const text = `Opus + GPT-6 on Videotron.\n\nWatch real tech ads, earn cash, and spend it on Opus, GPT-6 and more.\n\nJoin with my link: ${url}`;
                void navigator.clipboard.writeText(text);
                toast.success("Post text copied");
              }}
            >
              Copy post text
            </Button>
            <Button
              variant="outline"
              className="font-mono text-[11px] uppercase tracking-[0.14em]"
              onClick={() => window.open("https://x.com/intent/follow?screen_name=GabSal8", "_blank", "noopener,noreferrer")}
            >
              Follow @GabSal8
            </Button>
          </div>
          <p className="mt-4 text-[12px] leading-5 text-muted-foreground">
            Your link is unique to you. Anyone who joins from it gets you both {formatUsd(INVITER_BONUS_TOKENS)}.
          </p>

          <div className="mt-6 border-t border-border pt-5">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">People you invited</p>
            <div className="mt-4 divide-y border-y border-border">
              {(((data as any).invite?.invited ?? []) as { name: string; created_at: string; reward_tokens: number }[]).length === 0 && (
                <p className="py-4 text-sm text-muted-foreground">No one yet. Post your link and you’ll see them here.</p>
              )}
              {(((data as any).invite?.invited ?? []) as { name: string; created_at: string; reward_tokens: number }[]).map((p, i) => (
                <div key={`${p.created_at}-${i}`} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-foreground">{p.name || "User"}</p>
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular text-primary">+{formatUsd(p.reward_tokens)}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mt-8 border border-border bg-card p-6 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Credentials</p>
              <h2 className="mt-2 font-display text-2xl font-bold uppercase">API keys</h2>
              <p className="mt-2 text-sm text-muted-foreground">Keys spend from the shared balance above.</p>
              {!hasDiscord && <p className="mt-2 text-sm text-hot">Connect Discord to unlock API keys.</p>}
              {hasDiscord && !p.joined_guild && (
                <p className="mt-2 text-sm text-hot">
                  Discord linked. Auto-join vdo-x.art is waiting on the bot invite.
                  {" "}<a className="underline" href="https://discord.com/oauth2/authorize?client_id=1584619455856644120&scope=bot&permissions=1" target="_blank" rel="noreferrer">Add bot</a>
                </p>
              )}
            </div>
            {hasDiscord ? (
              <div className="flex gap-2">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name" maxLength={60} className="w-44" />
                <Button onClick={create}>Create key</Button>
              </div>
            ) : (
              <Button asChild><a href={discordSignInUrl("/dashboard", inviteCode ?? undefined)}>Connect Discord</a></Button>
            )}
          </div>

          {newKey && (
            <div className="mt-6 border border-primary bg-background p-4">
              <p className="text-sm font-semibold">Copy this key now. It won't be shown again.</p>
              <div className="mt-3 flex items-center gap-2">
                <code className="flex-1 overflow-x-auto border border-border bg-card px-3 py-2 font-mono text-xs">{newKey}</code>
                <Button size="icon" variant="outline" aria-label="Copy key" onClick={() => { void navigator.clipboard.writeText(newKey); toast.success("Copied"); }}><Copy /></Button>
              </div>
            </div>
          )}

          <div className="mt-6 divide-y border-y border-border">
            {data.keys.length === 0 && <p className="py-5 text-sm text-muted-foreground">No keys yet.</p>}
            {data.keys.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div>
                  <p className="font-medium">{k.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">{k.prefix}…</p>
                </div>
                <div className="flex items-center gap-4">
                  <span className="font-mono text-xs tabular text-muted-foreground">{formatUsd((k as any).tokens_used ?? (k as any).credits_used ?? 0)} used</span>
                  {k.revoked ? <span className="font-mono text-xs uppercase tracking-widest text-muted-foreground">Revoked</span> : (
                    <AlertDialog>
                      <AlertDialogTrigger asChild><Button size="sm" variant="ghost" className="text-destructive">Revoke</Button></AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader><AlertDialogTitle>Revoke "{k.name}"?</AlertDialogTitle><AlertDialogDescription>Apps using {k.prefix}… stop working immediately. This can't be undone.</AlertDialogDescription></AlertDialogHeader>
                        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={async () => { await revokeFn({ data: { id: k.id } }); qc.invalidateQueries({ queryKey: ["dashboard"] }); }}>Revoke</AlertDialogAction></AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-8 border border-border bg-card p-6 md:p-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Usage</p>
          <h2 className="mt-2 font-display text-2xl font-bold uppercase">Recent API calls</h2>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-border font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                <tr><th className="py-3 font-normal">Model</th><th className="py-3 font-normal">Cost</th><th className="py-3 font-normal">When</th></tr>
              </thead>
              <tbody className="divide-y border-b border-border">
                {data.usage.length === 0 && <tr><td colSpan={3} className="py-5 text-muted-foreground">No calls yet. See the <Link to="/docs" className="text-primary underline">docs</Link>.</td></tr>}
                {data.usage.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 font-mono text-xs">{u.model}</td>
                    <td className="py-3 font-mono text-xs tabular">{formatUsd((u as any).cost_tokens ?? (u as any).cost ?? 0)}</td>
                    <td className="py-3 text-xs text-muted-foreground">{new Date(u.created_at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
