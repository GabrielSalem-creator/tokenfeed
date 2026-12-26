# Videotron: brand and trust plan

Status: written from the code. The Discord DMs from Shreyash could not be read (Discord was logged out), so
nothing here is based on them. Paste them and this plan gets revised against what he actually said.

## Why it doesn't feel convincing (diagnosis from the site itself)

1. **It promised cash and delivered credit.** Titles, meta tags, share text and the reward screen said "cash", "get paid",
   "real money". There is no withdrawal anywhere. A visitor who expects cash feels tricked the moment they learn that,
   which is both a trust problem and a churn driver. (Fixed: copy now says AI credit, not cash, everywhere.)
2. **Nobody is visible.** No name, face, story, contact, About page or terms. A site that pays people for attention
   with no human behind it reads as a scam by default. (Built the structure; needs your real facts.)
3. **The first screen explained nothing.** A big black "Press to open" box, and a 3-question quiz popped up after
   350ms before anyone knew what the site was. (Fixed: headline + one-sentence explanation + CTA; quiz no longer auto-opens.)
4. **No proof.** No numbers, no examples, no ledger visibility, no third-party signal. (Built a live-numbers block fed by
   the real ledger; hidden until there are 25+ real users so it never looks empty.)
5. **The money question is unanswered.** Visitors will ask "who pays for this?". Today the site is silent.
   (FAQ slot exists in `src/lib/brand.ts`, hidden until you write the true answer.)
6. **Model names may overpromise.** "Opus 5.6", "GPT-6.3 Astra" etc. route through a mesh with silent fallbacks to
   other models. If someone picks Opus and gets something else, that is the fastest way to lose trust.
7. **Naming is inconsistent.** Videotron on the site, TokenFeed in the README/DB/API-key prefixes, "50,000 tokens"
   in the README vs "$0.25" on the site.
8. **Friction before reward.** Discord needed for any API use, a typed proof per ad, premium models behind 5 invites + 10 ads,
   VPN/shared-network blocks. Each is measured in Admin → Analytics.

## Done in this pass
- Honest copy everywhere ("AI credit, not withdrawable cash").
- New landing: hero with a real headline, How it works, "What you get / what you don't", live numbers (gated), maker block, FAQ.
- `/about`: who runs it, how credit works, how watching is verified, exactly what data is collected.
- Quiz no longer interrupts first visit; CTA goes straight to sign-in with the $1 bonus stated.
- `src/lib/brand.ts`: single place for true facts about you. Empty fields hide their sections (nothing invented, no placeholders).
- Admin analytics + tracking so every claim above can be checked against real behaviour.

## You need to supply (I won't invent these)
- [ ] Your real name, role, 2-4 honest sentences on why you built it, and a real photo → `brand.ts`
- [ ] A permanent Discord invite link, and a support email you actually read → `brand.ts`
- [ ] The true answer to "where does the money come from?" → `brand.ts` `fundingAnswer`
- [ ] Whether the ad brands know about or approved being shown (they're third-party public embeds today). If not, say so or get permission.
- [ ] Decisions: unlock a premium model earlier? Let Google users use the API without Discord?

## Next steps I can do (in order of trust impact)
1. Show the actual model that answered on every API/chat response, and never silently swap models; label fallbacks.
2. Fix naming drift (README, key prefix docs) and write the real Terms + Privacy once you confirm the facts.
3. Public changelog and status page (uptime, last payout verification), plus a visible per-account ledger on the dashboard.
4. Replace the 3-question quiz with one optional question after the first payout.
5. Mobile pass on the watch screen (keyboard covering Claim, sound tap) using the device split in analytics.
6. A "first payout in 90 seconds" flow: auto-credit the first ad, then require the typed proof.
7. Shareable proof: a tweetable "I earned $X of credit" card, only from real ledger data.
8. Win-back DMs/emails to the idle-balance segment (needs your sender account).

## What I can't do
- Read your Discord DMs while it is logged out, or log in for you (passwords are yours to enter).
- Write your story, testimonials, press or user counts: those must be true and yours.
- Decide legal terms, brand permissions or payout policy.
- Send messages or posts as you.
