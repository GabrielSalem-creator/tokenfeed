# Retention analysis from the live admin (read on 2026-12-26)

Source: videotron.dev admin Overview, Users and Activity tabs (read-only). Time-on-site, page and video-level data
is not in those tabs, so it was not available. Tracking added earlier will collect it from the next deploy on.

## Numbers
- 67 users (3 are your own blocked test accounts, 3 are self-test). 45 verified ad views in total. $103.72 of credit outstanding. 72 API calls.
- About 35 signups arrived in roughly 10 hours on 12/26 (half of all users). 2 days ago: about 12. Before that: 1-2 a day.
- Users who ever watched an ad: 17 of 67 (25%). 50 users (75%) took the $1 and never watched anything.
- 45 ad views: Rage Bird 14, Puper 10, Kirthan 3, then 1-2 each. Two people are 53% of all views.
- Users who ever made an API call: about 15. Most made 1-2 calls then stopped.

## What the data says
1. **The first message empties the wallet.** An Opus call costs about $0.81 (12x multiplier). The signup bonus is $1.
   Puper, Affan, Deen, Abas, Gaziantep and others made one Opus/Nemotron call, were left with ~$0.19, and
   most never returned. At $0.25 an ad, one message = about 3 ads. There is no loop where watching gets you
   a message quickly, so the habit doesn't form.
2. **The pay rate has changed three times.** $0.10 (12 days ago) -> $5.00 (10 days ago to 2 days ago) -> $0.25 (now).
   Rage Bird earned $70 at $5/ad, then stopped 6 days ago. Kirthan has $18.50 banked from the $5 era.
   Anyone who saw $5 sees $0.25 as a 95% pay cut, and new users can't tell what the rate will be tomorrow.
3. **Two power users carry the metrics.** Rage Bird ran about 40 deepseek/flint calls at $1.89 each. That is automated or batch usage, and is the product
   behaving like an API, not an ad-watching habit. Nothing re-engaged him after the $5 rate went away.
4. **Acquisition is spiky and unretained.** Half of all signups came on one day. The cohort that arrived 5-10 hours ago has not had time to prove retention,
   and only 3 of them have watched more than 1 ad (Puper 10, Kai OP 2, Ariel 2). Most of the rest still hold the untouched $1. They are the cohort to win back now.
5. **Referrals work and are concentrated.** Shreyash holds 16 invites and earned $10 from 4 completed referrals, two of whom
   (Kirthan, Swarna) went on to watch 2-3 ads at the old $5 rate; the other two (Tekin, Alexei) watched nothing. Sample is tiny, so treat "referred users convert better" as a hypothesis to check, not a finding.
6. **Proof-of-watch answers show real viewing.** Free-text answers (Linear, n8n, Descript) are specific. That is good, and it is
   an asset: they are the raw material for real testimonials, with permission.

## What I changed because of it
- Chat now shows each model's price in ads per message, and when you run out it keeps your message, says how many videos you need,
  and offers the one-click Watch or "try the cheapest model" path (events: out_of_credit_seen / out_of_credit_click).
- API 402 errors now say how many videos cover the call.
- Admin Analytics has an Economics card: pay per ad, median call cost in ads, bonus burned on one call, reward-rate history,
  outstanding credit and concentration, signups per day, plus rules that raise the insights above automatically.

## What you should decide (I won't change business rules unasked)
1. Pick one reward rate and keep it. Tell users what it is and when it would change.
2. Make the first messages cheap: default new accounts to a 1x model, or lower Opus/GPT multipliers for the first $1.
3. Target is roughly 1 ad = 1-3 messages on the default model. Today a default message is about 0.5 ad but Opus is 3.
4. Re-engage the 12/26 cohort now: Discord ping or email ("your bonus is still there, and here is what $1 buys").
5. Decide whether the $5-era balances (Kirthan $18.50, lostlolipop $13.50) are honoured, and if tokens cost you money, set an expiry.

## Questions the data can't answer yet (tracking will, after deploy)
Where did the 12/26 spike come from? How many saw the landing page and left? How long do people stay on /watch?
Which videos do they abandon? Do mobile users finish? Who came back on day 2 or 3?
