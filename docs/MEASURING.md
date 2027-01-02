# How we know if people like Videotron, and what to do about it

Everything below is visible in **Admin → Analytics** (the "Do people like it?" card and the funnels above it).

## 1. The one question

> Do people get something they value, often enough, that they come back without being paid to?

Three things answer it, in this order of trust:

| Signal | What it is | Where it comes from | Trust |
|---|---|---|---|
| **Behaviour** | Comes back on day 2 and day 7, chats again, calls the API again | events, credit log, API usage | Highest: nobody is being polite |
| **In-the-moment rating** | Helpful / Not helpful on each reply, with a reason on "not helpful" | `chat_feedback`, `chat_feedback_reason` events | High: tied to one specific answer |
| **Stated intent** | "How likely are you to recommend us, 0 to 10" after the 3rd reply, asked once | `nps` event | Medium: cheap to say, but a good trend signal |

Do not trust: raw signups (ads and invites inflate them), balances (a full wallet means unused, not loved), time on site (people wait on videos).

## 2. What to collect (already wired)

- **Activation:** signup → first video started → first video paid → first chat. Each step's drop-off tells you which door is stuck.
- **Retention:** day-1, day-7 return, and return rate of people who chatted vs people who never did. If chatters come back far more, the product is the chat, so put chat first. If not, the reward is what they like and you are buying attention.
- **Quality:** thumbs-up % per model and the reasons for thumbs-down. One model at 50% while the rest sit at 80% gets removed or repriced.
- **Price pain:** how many messages one video buys (median), and how many users hit "out of credit" then leave. Goal: one video buys at least 10 messages on the default model.
- **Supply side:** videos that nobody finishes (auto-retired), length vs finish rate, invite → qualified rate.

## 3. The accounting (so growth does not bankrupt us)

Three numbers per day, shown in the card:

1. **Credit issued** (videos, signup, invites, grants) vs **credit used** in chat/API. `Used %` low means most credit is never spent; that is cheap for us but means people are not getting value from it.
2. **Estimated provider cost** = credit used x `cost_ratio`. Replace the default 0.05 with a real number: (provider invoices for the month) / (credit used in the month).
3. **Estimated revenue** = verified videos x `revenue_per_video_usd`. Set it to what a video actually earns (sponsor fee or ad income divided by videos served).

**Margin** = revenue - provider cost. While margin is negative, every new user costs money; growth tactics (bigger rewards, invite bonuses) should wait or be capped.
Unit limits to watch: cost per active user per month, and the payout per paid invite vs what that friend generates.

## 4. Decision rules (pre-agreed, so we do not argue with noisy data)

Need at least 30 thumbs or 20 survey answers before acting on a rating.

| If you see | Then |
|---|---|
| Thumbs-up under 75% overall | Read the reasons. "wrong answer": replace the model. "too slow": route to a faster model. "refused": say so in the model picker. |
| One model 15+ points below the rest | Remove it or cut its price in half for a week, then re-measure. |
| NPS under 30 after 20+ answers | Interview the detractors (the Discord scan) before building anything. |
| Chatters return 2x or more than non-chatters | Make chat the landing action; the reward is the means. |
| Chatters return about the same as others | The reward pulls them in, not the product. Improve model quality first. |
| Users out of credit then gone (high) | Lower prices or raise reward until one video is 10+ messages. |
| Margin negative for 2 weeks | Lower the video reward (try $0.50), raise `cost_ratio` models' price, or find sponsors. Do not cut quality. |
| Invites qualified under 20% of sent | The ask is wrong, not the reward. Shorten what the friend has to do. |

## 5. How to run an experiment

1. One change at a time (price, reward, popup copy, default model).
2. Keep 10% of users on the old setting (holdout); the grants and popup experiments already do this.
3. Decide the metric before starting: day-7 return for retention changes, thumbs-up % for quality changes, margin for price changes.
4. Run a full week (weekday and weekend behave differently). Below about 100 users per arm, treat any difference as a hint and keep collecting.
5. Write the result and the decision in the admin audit log.

## 6. Settings that feed the accounting

| Setting | Meaning | Default |
|---|---|---|
| `cost_ratio` | Real dollars we pay per $1 of credit used | 0.05 (assumption) |
| `revenue_per_video_usd` | Dollars earned per verified video | 0 (enter a real value) |
| `referral_max_paid` | Paid invites per person | 25 |
| `grants_enabled`, `grants_daily_cap` | Kill switch and daily budget for automatic bonuses | on, 80,000 tokens |
