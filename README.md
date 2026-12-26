# Videotron

Watch short tech videos for a minute, describe what you saw, and earn **50,000 AI
tokens** per verified ad. Spend the balance in site chat or through an
OpenAI-compatible API. Runs on Cloudflare: one Worker for the app, one private
Worker with a SQLite Durable Object for the ledger, and one cron Worker for the
autonomous agents.

**Live:** https://www.videotron.dev

## What is where

| Piece | What it does |
| --- | --- |
| `tokenfeed` Worker | TanStack Start SSR app, Google OAuth, `/api/public/v1/*`, in-site `/chat` |
| `tokenfeed-db` Worker | Private service-bound Worker exposing one SQLite Durable Object (`Ledger`) |
| `tokenfeed-agents` Worker | Five-minute cron that runs the autonomous operations agents |
| `scripts/collect-ads.mjs` | Scrapes TikTok creator-embed pages + YouTube channels, validates via oEmbed |
| `scripts/postbuild.mjs` | Removes Nitro's `_redirects` (Cloudflare treats it as a redirect loop) |

Token balances change only inside `Ledger` transactions with an append-only
ledger, so a balance can't be spent twice. Billing is by measured input + output
tokens plus reasoning, excluding reused cache, times a model multiplier; failed
calls are refunded. Watch sessions are
server-timestamped with a signed nonce and heartbeats, so a client timer alone
can't mint tokens. Invites pay both accounts in the same transaction.

## Earning rules

- 50,000 tokens per verified ad, up to 50 ads per day
- 10,000 tokens on signup
- 25,000 tokens to the inviter and 25,000 to the invited account
- One Google account per person, typed answers only, no skips or automation

All rules and model multipliers live in `src/lib/rules.ts`.

## Anti-abuse

- Signed HttpOnly session cookies (HMAC-SHA256) and signed OAuth state
- Cloudflare geo/ASN headers plus an IP intelligence lookup flag VPN/proxy traffic
- Browser signals, a hardware hash and shared-account checks stop account farming
- Rate limits, idempotency keys and per-key/account/IP quotas on the public API

## Google OAuth

1. Google Cloud Console → **APIs & Services → Credentials → Create OAuth client ID → Web application**.
2. Authorized JavaScript origin: `https://www.videotron.dev`
3. Authorized redirect URI (exact):
   `https://www.videotron.dev/api/auth/google/callback`
4. Add the credentials as Worker secrets:

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Invite links (`/invite/:code`) carry the code through signed OAuth state and are
claimed only for freshly created, unsuspicious accounts.

## Secrets

| Name | Required | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | yes | Signs session + OAuth state cookies, salts IP/device hashes |
| `INTERNAL_KEY` | yes | Authenticates `tokenfeed` → `tokenfeed-db` RPC |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | yes | Google sign-in |
| `LOVABLE_API_KEY` | no | Hosted model gateway when configured |
| `OPENCODE_VPS_KEY` | no | Sent to the OpenCode model gateway if set |
| `TWITTER_BEARER_TOKEN` | no | Hashtag sync from X |
| `ADMIN_EMAILS` | no | Comma-separated admin emails (also set as a var) |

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

## Deploy

```sh
CLOUDFLARE_API_TOKEN=... npm run deploy:db      # database worker
CLOUDFLARE_API_TOKEN=... npm run deploy:web     # app worker (builds first)
CLOUDFLARE_API_TOKEN=... npm run deploy:agents  # cron agents
```

## API

```sh
curl https://www.videotron.dev/api/public/v1/models

curl https://www.videotron.dev/api/public/v1/chat/completions \
  -H "Authorization: Bearer vt_live_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"big-pickle","messages":[{"role":"user","content":"hi"}]}'
```

Legacy `tf_live_` keys and `tokenfeed-*` model IDs keep working. New keys use
the `vt_live_` prefix and new models use `videotron-*`. `GET /api/health`
reports database connectivity and ad counts.

### alwaysllm API

`alwaysllm.py` (verbatim, keyless 9-provider mesh) and `alwaysllm_server.py`
(HTTP wrapper around the exact script) live at the repo root. The Worker
implements the same mesh in `src/lib/api/alwaysllm.server.ts`:

```sh
# Script JSON answer shape
curl https://www.videotron.dev/api/public/v1/alwaysllm \
  -H "Authorization: Bearer vt_live_..." -H "Content-Type: application/json" \
  -d '{"prompt":"explain quicksort","model":"claude-opus-5-5","mode":"best"}'

# OpenAI-compatible messages shape
curl https://www.videotron.dev/api/public/v1/alwaysllm \
  -H "Authorization: Bearer vt_live_..." -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"hi"}],"mode":"fast"}'

curl "https://www.videotron.dev/api/public/v1/alwaysllm?info=rank"
curl "https://www.videotron.dev/api/public/v1/alwaysllm?info=stats"
curl "https://www.videotron.dev/api/public/v1/alwaysllm?info=models"
```

Set the `ALWAYSLLM_URL` secret to delegate the Worker implementation to a
running `alwaysllm_server.py` (so the exact Python script handles every call).
The five locked premium models use this mesh once unlocked.

## Admin

`gsal4066@gmail.com` (or anything in `ADMIN_EMAILS`) sees `/admin`: users,
devices, blocks, token adjustments, activity, ad management, sponsor frequency
and X sync. `/agents` shows the autonomous agents' findings.
