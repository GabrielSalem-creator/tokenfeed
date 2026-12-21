/** Short-lived, non-HttpOnly cookie used only to show a freshly created API key once. */
export const API_KEY_COOKIE = "tf_key_once";

export type MeUser = {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  credits: number;
  ads_watched: number;
  blocked: boolean;
  block_reason: string | null;
  country: string | null;
  is_vpn: boolean;
  discord_id?: string | null;
  joined_guild?: boolean;
  created_at: string;
  last_seen_at: string;
};

export type Me = { user: MeUser | null; isAdmin: boolean };

export async function fetchMe(): Promise<Me> {
  try {
    const r = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return { user: null, isAdmin: false };
    return (await r.json()) as Me;
  } catch {
    return { user: null, isAdmin: false };
  }
}

export function safeNext(next?: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/watch";
}

export function cleanInviteCode(code?: string | null): string | null {
  const value = String(code ?? "").trim().toUpperCase();
  return /^[A-Z0-9-]{4,32}$/.test(value) ? value : null;
}

export function googleSignInUrl(next?: string | null, invite?: string | null): string {
  const code = cleanInviteCode(invite) ?? (typeof window !== "undefined" ? cleanInviteCode(localStorage.getItem("videotron_invite")) : null);
  const params = new URLSearchParams({ next: safeNext(next) });
  if (code) params.set("invite", code);
  return `/api/auth/google/start?${params.toString()}`;
}

export function discordSignInUrl(next?: string | null, invite?: string | null): string {
  const code = cleanInviteCode(invite) ?? (typeof window !== "undefined" ? cleanInviteCode(localStorage.getItem("videotron_invite")) : null);
  const params = new URLSearchParams({ next: safeNext(next) });
  if (code) params.set("invite", code);
  return `/api/auth/discord/start?${params.toString()}`;
}

export async function signOut(): Promise<void> {
  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    /* ignore */
  }
}
