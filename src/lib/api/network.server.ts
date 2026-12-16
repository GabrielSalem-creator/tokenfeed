import { db, cfEnv } from "./cf.server";
import { requestMeta } from "./auth.server";
import { sha256 } from "@/lib/hash";
export { sha256 };

export async function clientIp() {
  return (await requestMeta()).ip;
}
export async function clientCountry() {
  return (await requestMeta()).country;
}

type IpInfo = {
  vpn: boolean;
  city: string | null;
  region: string | null;
  country: string | null;
  isp: string | null;
  asn: number | null;
};

// Hosting / VPN network names Cloudflare often reports as the ASN org.
const VPN_HINTS = [
  "digitalocean", "amazon", "aws", "google cloud", "google llc", "microsoft azure", "azure",
  "ovh", "hetzner", "linode", "vultr", "contabo", "leaseweb", "m247", "nordvpn", "surfshark",
  "expressvpn", "cyberghost", "private internet access", "protonvpn", "datacamp", "choopa",
  "colocation", "server", "hosting", "cloudflare warp", "oracle cloud", "alibaba", "tencent cloud",
];

function looksLikeDatacenter(org: string | null | undefined): boolean {
  const s = String(org ?? "").toLowerCase();
  return !!s && VPN_HINTS.some((h) => s.includes(h));
}

/**
 * Free IP intelligence lookup (VPN / proxy / datacenter + location).
 * Cached per IP in KV for 12h. Fails open: a dead lookup never blocks a real user.
 */
export async function lookupIp(ip: string): Promise<IpInfo> {
  const meta = await requestMeta();
  const base: IpInfo = {
    vpn: looksLikeDatacenter(meta.isp),
    city: meta.city,
    region: meta.region,
    country: meta.country,
    isp: meta.isp,
    asn: meta.asn,
  };
  if (!ip || ip.startsWith("127.") || ip.startsWith("10.") || ip.startsWith("192.168.")) return base;

  const cache = cfEnv().CACHE;
  const cacheKey = "ip:" + (await sha256("ipinfo:" + ip));
  try {
    const hit = await cache?.get(cacheKey, "json");
    if (hit) return { ...base, ...(hit as IpInfo) };
  } catch {
    /* ignore cache errors */
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
    const r = await fetch(`https://api.ipapi.is/?q=${encodeURIComponent(ip)}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!r.ok) return base;
    const d = (await r.json()) as {
      is_vpn?: boolean;
      is_proxy?: boolean;
      is_tor?: boolean;
      is_abuser?: boolean;
      asn?: { type?: string; asn?: number; org?: string };
      location?: { city?: string; state?: string; country_code?: string };
      company?: { name?: string };
    };
    const info: IpInfo = {
      vpn: Boolean(d.is_vpn || d.is_proxy || d.is_tor || d.is_abuser || (d.asn?.type === "hosting" && base.vpn)),
      city: d.location?.city ?? base.city,
      region: d.location?.state ?? base.region,
      country: d.location?.country_code ?? base.country,
      isp: d.company?.name ?? d.asn?.org ?? base.isp,
      asn: Number(d.asn?.asn ?? base.asn) || null,
    };
    if (info.vpn) info.vpn = true;
    try {
      await cache?.put(cacheKey, JSON.stringify(info), { expirationTtl: 60 * 60 * 12 });
    } catch {
      /* ignore */
    }
    return info;
  } catch {
    return base;
  }
}

export type NetworkCheck = {
  vpn: boolean;
  blocked: boolean;
  reason: string | null;
  deviceHash: string;
  ipHash: string | null;
};

/**
 * Registers the current network + browser fingerprint and blocks the account
 * when the same device/IP was already used by an older account.
 */
export async function checkNetwork(userId: string, deviceId: string): Promise<NetworkCheck> {
  const salt = cfEnv().SESSION_SECRET ?? "";
  const meta = await requestMeta();
  const [ipHash, deviceHash, info] = await Promise.all([
    sha256(salt + "ip:" + meta.ip),
    sha256(salt + "dev:" + String(deviceId).slice(0, 200)),
    lookupIp(meta.ip),
  ]);
  const r = await db<NetworkCheck>("fingerprint", {
    userId,
    fp: {
      ip: meta.ip,
      ipHash,
      deviceHash,
      city: info.city,
      region: info.region,
      country: info.country,
      isp: info.isp,
      asn: info.asn,
      isVpn: info.vpn,
      ua: meta.ua,
    },
  });
  return {
    vpn: !!r?.vpn,
    blocked: !!r?.blocked,
    reason: r?.vpn && !r?.blocked ? "VPN or proxy detected. Turn it off and reload to earn tokens." : (r?.reason ?? null),
    deviceHash,
    ipHash: meta.ip ? ipHash : null,
  };
}
