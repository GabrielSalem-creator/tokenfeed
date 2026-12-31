import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getDashboard, createApiKey, revokeApiKey, requestModel } from "@/lib/api/platform.functions";
import { track } from "@/lib/track";
import { BRAND } from "@/lib/brand";
import { API_KEY_COOKIE, discordSignInUrl } from "@/lib/auth-client";
import { formatUsd } from "@/lib/money";
import { SiteHeader } from "@/components/tf/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { INVITER_BONUS_TOKENS, INVITED_BONUS_TOKENS, REFERRAL_MIN_VIDEOS } from "@/lib/rules";
import { QuickStart } from "@/components/tf/QuickStart";
import { Copy } from "lucide-react";
import { ChatPopup } from "@/components/tf/ChatPopup";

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
  const requestFn = useServerFn(requestModel);
  const [wanted, setWanted] = useState("");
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
    track("key_shown"); setNewKey(r.key); setName(""); qc.invalidateQueries({ queryKey: ["dashboard"] });
  }

  return (
    <div className="min-h-screen">
      <SiteHeader tokens={tokens} />
      <main className="mx-auto max-w-6xl px-5 py-10">
        <p className="eyebrow text-primary">Account / Overview</p>
        <h1 className="mt-3 font-display text-[32px] font-semibold sm:text-[42px]">Dashboard</h1>

        {p.blocked && (
          <div className="mt-6 border-l-2 border-hot bg-card px-4 py-3 text-sm text-hot">{p.block_reason}</div>
        )}

        <div className="panel mt-8 grid gap-px overflow-hidden bg-border md:grid-cols-3">
          <section className="aperture rounded-none border-0 p-6 md:col-span-2 md:p-9">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-signal/70">Available balance</p>
              <span className="border border-signal/35 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.2em] text-signal">Spendable</span>
            </div>
            <p className="readout mt-6 text-[clamp(3.5rem,9vw,6rem)] font-medium leading-none text-[#f1ead9]">{formatUsd(tokens)}</p>
            <p className="mt-3 font-mono text-[10px] uppercase tracking-[0.2em] text-signal/60">Ready to spend</p>
            <div className="mt-9 flex flex-wrap gap-2.5 border-t border-signal/20 pt-6">
              <Button variant="hero" className="bg-signal text-[#101b15] hover:bg-white" asChild><Link to="/watch">Earn more</Link></Button>
              <Button variant="outline" className="border-signal/30 bg-transparent text-[#f1ead9] hover:border-signal hover:bg-signal/10 hover:text-[#f1ead9]" asChild><Link to="/chat">Open chat</Link></Button>
              {data.isAdmin && <Button variant="outline" className="border-signal/30 bg-transparent text-[#f1ead9] hover:border-signal hover:bg-signal/10 hover:text-[#f1ead9]" asChild><Link to="/admin">Admin</Link></Button>}
              {data.isAdmin && <Button variant="outline" className="border-signal/30 bg-transparent text-[#f1ead9] hover:border-signal hover:bg-signal/10 hover:text-[#f1ead9]" asChild><Link to="/agents">Agents</Link></Button>}
            </div>
          </section>
          <section className="bg-card p-6 md:p-8">
            <p className="eyebrow">Watch ledger</p>
            <p className="readout mt-5 text-4xl font-medium">{fmt(p.ads_watched ?? 0)}</p>
            <p className="mt-1 eyebrow">Ads verified</p>
            <div className="mt-6 divide-y border-t border-border text-[13px]">
              {data.earnings.length === 0 && <p className="py-4 text-muted-foreground">No rewards yet.</p>}
              {data.earnings.map((e) => (
                <div key={e.id} className="flex justify-between gap-4 py-2.5">
                  <span className="truncate text-muted-foreground">
                    <span className="mr-2 font-mono text-[9px] uppercase tracking-[0.14em] text-primary/80">{(e as any).label ?? "WATCH"}</span>
                    {(e as any).label === "SIGNUP" ? "Signup bonus" : (e as any).label === "REFERRAL" ? "Referral bonus" : (e.company ?? "Ad")}
                  </span>
                  <span className="shrink-0 font-mono tabular text-primary">+{formatUsd((e as any).tokens ?? (e as any).credits ?? 0)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>

        <section className="panel mt-8 border-l-2 border-l-primary p-6 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow text-primary">Referrals</p>
              <h2 className="mt-3 font-display text-[26px] font-semibold">Invite people</h2>
              <p className="mt-2 max-w-xl text-[13px] leading-6 text-muted-foreground">
                Share your unique link. You get {formatUsd(INVITER_BONUS_TOKENS)} of AI credit for every friend who joins from it and verifies {REFERRAL_MIN_VIDEOS} videos, and they get {formatUsd(INVITED_BONUS_TOKENS)}. No Discord needed. Up to 25 paid invites per person.
              </p>
              {p.referral_rewards_disabled && (
                <p className="mt-3 border-l-2 border-hot bg-hot/8 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-hot">
                  No bonus on this invite link
                </p>
              )}
            </div>
          </div>

          <div className="mt-6 grid gap-px border border-border bg-border sm:grid-cols-2">
            <div className="bg-background p-5">
              <p className="eyebrow">People invited</p>
              <p className="readout mt-2 text-4xl font-medium">{fmt((data as any).invite?.invitedCount ?? 0)}</p>
            </div>
            <div className="bg-background p-5">
              <p className="eyebrow">Earned from invites</p>
              <p className="readout mt-2 text-4xl font-medium text-primary">{formatUsd((data as any).invite?.earnedTokens ?? 0)}</p>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Input readOnly value={inviteUrl} aria-label="Your invite link" className="font-mono text-xs" />
            <Button variant="outline" disabled={!inviteCode} onClick={() => {
              if (!inviteCode) return;
              track("invite_copied");
              void navigator.clipboard.writeText(`${window.location.origin}/invite/${inviteCode}`);
              track("invite_link_copied");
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
                const text = `Opus + GPT-6 on Videotron.\n\nWatch real tech ads, earn AI credit, and spend it on models in chat or the API.\n\nJoin with my link:`;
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
                const text = `Opus + GPT-6 on Videotron.\n\nWatch real tech ads, earn AI credit, and spend it on models in chat or the API.\n\nJoin with my link: ${url}`;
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
            Your link is unique to you. First-touch attribution, one account per person, Discord link and one verified ad required before either side is paid.
          </p>

          <div className="mt-6 border-t border-border pt-5">
            <p className="eyebrow">People you invited</p>
            <div className="mt-4 divide-y border-y border-border">
              {(((data as any).invite?.invited ?? []) as { name: string; created_at: string; reward_tokens: number; qualified?: boolean; owner_link?: boolean }[]).length === 0 && (
                <p className="py-4 text-sm text-muted-foreground">No one yet. Post your link and you’ll see them here.</p>
              )}
              {(((data as any).invite?.invited ?? []) as { name: string; created_at: string; reward_tokens: number; qualified?: boolean; owner_link?: boolean }[]).map((p, i) => (
                <div key={`${p.created_at}-${i}`} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-foreground">{p.name || "User"}</p>
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
                  </div>
                  <span className={`shrink-0 font-mono text-xs tabular ${p.qualified ? "text-primary" : "text-muted-foreground"}`}>
                    {p.owner_link ? "No bonus" : p.qualified ? `+${formatUsd(p.reward_tokens)}` : "Pending first ad"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="panel mt-8 p-6 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Credentials</p>
              <h2 className="mt-2 font-display text-[26px] font-semibold">API keys</h2>
              <p className="mt-2 text-sm text-muted-foreground">Keys spend from the shared balance above.</p>
              {!hasDiscord && <p className="mt-2 text-sm text-muted-foreground">Optional: <a className="underline" href={discordSignInUrl("/dashboard", inviteCode ?? undefined)}>connect Discord</a> to join our community server.</p>}
              {hasDiscord && !p.joined_guild && (
                <p className="mt-2 text-sm text-hot">
                  You're not in our Discord server yet.{" "}
                  <a className="underline" href={discordSignInUrl("/dashboard")}>Join with one click</a>
                  {BRAND.discordInviteUrl ? <>{" "}<a className="underline" href={BRAND.discordInviteUrl} target="_blank" rel="noreferrer">Join manually</a></> : null}
                  {data.isAdmin && <>{" "}<span className="text-muted-foreground">(Admin: run “Check Discord bot” in Admin → Settings.)</span></>}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name" maxLength={60} className="w-44" />
              <Button onClick={create}>Create key</Button>
            </div>
          </div>

          {newKey && (
            <div className="mt-6 border border-primary bg-background p-4">
              <p className="text-sm font-semibold">Copy this key now. It won't be shown again.</p>
              <div className="mt-3 flex items-center gap-2">
                <code className="flex-1 overflow-x-auto border border-border bg-card px-3 py-2 font-mono text-xs">{newKey}</code>
                <Button size="icon" variant="outline" aria-label="Copy key" onClick={() => { track("key_copied"); void navigator.clipboard.writeText(newKey); toast.success("Copied"); }}><Copy /></Button>
              </div>
            </div>
          )}

          <QuickStart origin={origin} apiKey={newKey} />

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

        <section className="panel mt-8 p-6 md:p-8">
          <p className="eyebrow">Roadmap</p>
          <h2 className="mt-2 font-display text-[26px] font-semibold">Which model do you want?</h2>
          <p className="mt-2 text-sm text-muted-foreground">We add the most requested models first. One line is enough.</p>
          <form className="mt-5 flex flex-wrap gap-2" onSubmit={async (e) => {
            e.preventDefault();
            if (wanted.trim().length < 2) return;
            const r = await requestFn({ data: { text: wanted.trim() } }).catch(() => null);
            if (r?.ok) { toast.success("Thanks — we'll prioritise it"); setWanted(""); } else toast.error("Could not send that. Try again.");
          }}>
            <Input value={wanted} onChange={(e) => setWanted(e.target.value)} placeholder="e.g. Claude Sonnet, Llama 4, image generation" maxLength={160} className="min-w-[240px] flex-1" />
            <Button type="submit" disabled={wanted.trim().length < 2}>Request</Button>
          </form>
        </section>

        <section className="panel mt-8 p-6 md:p-8">
          <p className="eyebrow">Usage</p>
          <h2 className="mt-2 font-display text-[26px] font-semibold">Recent API calls</h2>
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
        <section className="panel mt-8 p-6 md:p-8">
          <p className="eyebrow">Live Chat</p>
          <h2 className="mt-2 font-display text-[26px] font-semibold">Private live chat</h2>
          <p className="mt-2 text-sm text-muted-foreground">When admin enables live chat for your account, this popup opens here and stays until admin closes it.</p>
          <div className="mt-4 flex items-center gap-2">
            <span className="text-xs font-mono uppercase">Chat enabled: </span>
            <span className={`font-mono text-sm ${p.chat_enabled ? "text-primary" : "text-muted-foreground"}`}>${p.chat_enabled ? "ON" : "OFF"}</span>
          </div>
        </section>
        <ChatPopup chatEnabled={!!p.chat_enabled} />
      </main>
    </div>
  );
}
