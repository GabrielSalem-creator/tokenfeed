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

export function googleSignInUrl(next?: string | null): string {
  return `/api/auth/google/start?next=${encodeURIComponent(safeNext(next))}`;
}

export async function signOut(): Promise<void> {
  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    /* ignore */
  }
}
