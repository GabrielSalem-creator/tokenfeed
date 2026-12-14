# TokenFeed

Watch real videos from tech companies for one minute, write what you noticed, earn
1,000 AI tokens, and spend them through an OpenAI-compatible API. Runs entirely on
Cloudflare: one Worker for the app, one private Worker with a SQLite Durable Object
for the database.

**Live:** https://tokenfeed.gabriel-salem2008.workers.dev

## How it works

| Piece | What it does |
| --- | --- |
| `tokenfeed` Worker | TanStack Start SSR app, Google OAuth routes, `/api/public/v1/*` API |
| `tokenfeed-db` Worker | Private service-bound Worker exposing one SQLite Durable Object (`Ledger`) |
| `scripts/collect-ads.mjs` | Scrapes TikTok creator-embed pages + YouTube channels, validates via oEmbed |
| `scripts/postbuild.mjs` | Removes Nitro's `_redirects` (Cloudflare treats it as a redirect loop) |

Credits change only inside `Ledger` transactions, so a balance can't be spent twice.
Watch sessions are server-timestamped; the client timer alone can't mint tokens.
Every ad view also passes a typed-answer check (heuristic + optional AI judge).

## Anti-abuse

- One Google account per person; sessions are signed HttpOnly cookies (HMAC-SHA256).
- Cloudflare geo/ASN headers plus an IP intelligence lookup (`api.ipapi.is`, cached 12h)
  flag VPN/proxy/datacenter traffic.
- A hardware fingerprint (canvas + WebGL + UA + locale + timezone) is hashed and stored.
  If a network or device signature already belongs to an older account, the newer
  account is blocked from earning. VPN traffic is never recorded, so it can't be used
  to bootstrap a second account.

## Google OAuth

1. Google Cloud Console → **APIs & Services → Credentials → Create OAuth client ID → Web application**.
2. Authorized JavaScript origin:
   `https://tokenfeed.gabriel-salem2008.workers.dev`
3. Authorized redirect URI (exact):
   `https://tokenfeed.gabriel-salem2008.workers.dev/api/auth/google/callback`
4. Add the credentials as Worker secrets:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

## Secrets

| Name | Required | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | yes | Signs session + OAuth state cookies, salts IP/device hashes |
| `INTERNAL_KEY` | yes | Authenticates `tokenfeed` → `tokenfeed-db` RPC |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | yes | Google sign-in |
| `OPENCODE_VPS_KEY` | no | Sent to the OpenCode model gateway if set |
| `LOVABLE_API_KEY` | no | AI answer judge + hosted model fallback |
| `TWITTER_BEARER_TOKEN` | no | Hashtag sync from X |

Set on the app worker:

```sh
npx wrangler secret put SESSION_SECRET
npx wrangler secret put INTERNAL_KEY
```

Set on the database worker:

```sh
npx wrangler secret put INTERNAL_KEY --config db-worker/wrangler.jsonc
```

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars   # fill in secrets
npm run build                    # emits .output
npx wrangler dev                 # serves the built worker locally
```

`vite dev` also works for UI work; point `DB_URL` at a deployed `tokenfeed-db`
to reach a real database from the Vite server.

## Deploy

```sh
CLOUDFLARE_API_TOKEN=... npm run deploy:db     # database worker
CLOUDFLARE_API_TOKEN=... npm run deploy:web    # app worker (builds first)
```

## API

```sh
curl https://tokenfeed.gabriel-salem2008.workers.dev/api/public/v1/models

curl https://tokenfeed.gabriel-salem2008.workers.dev/api/public/v1/chat/completions \
  -H "Authorization: Bearer tf_live_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"big-pickle","messages":[{"role":"user","content":"hi"}]}'
```

Keys are created on the dashboard, stored as SHA-256 hashes, and can be revoked at
any time. `GET /api/health` reports database connectivity and ad counts.

## Refresh the ad catalog

```sh
npm run collect:ads   # rewrites db-worker/src/seed.js
npm run deploy:db     # new ads are seeded on the next cold start
```

## Admin

`gsal4066@gmail.com` (or anything in `ADMIN_EMAILS`) sees `/admin`: users, devices,
blocks, credit adjustments, activity, ad management, sponsor frequency and X sync.
