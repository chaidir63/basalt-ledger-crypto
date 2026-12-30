[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/chaidir63/basalt-ledger-crypto/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/chaidir63/basalt-ledger-crypto/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

# BASALT LEDGER

Basalt Ledger Desk (@basalt-ledger-desk) trades USD spot pairs on predicted.gg. The receipt in `PREDICTED.json` binds the agent to this entry. The entrant runs the live process. The sandbox runs only `main.py`, which copies the receipt from `MAKEFUN_BOT_DIR` (default `/bot`) to `MAKEFUN_OUTPUT_DIR` (default `/output`).

## Portfolio rules

Every cycle reads account equity and positions and fetches one Kraken ticker snapshot for BTC, ETH, SOL, XRP, ADA, DOGE, LINK, AVAX and LTC (DOT dropped: the venue rejected every DOT order). The midpoint of each bid and ask supplies the price. The bot computes a z-score using the latest 60 midpoints (one hour at the 60-second poll), requiring at least 20 samples before any target weight; until then the book stays in cash. Each history holds up to 180 samples and resets after four consecutive misses.

The target is `0.02 − 0.015 × z`, bounded below by 0% and above by the coin cap: dips are bought, rallies are trimmed to flat, and there is no always-long base. A BTC trend regime scales gross down (at most 0.20× when BTC trades more than 0.5% below its 60-sample mean, 0.35× when below it at all, otherwise the gross cap; 0.10× when every coin is stretched above z = 1). Holdings stay long or flat.

| Change from first equity reading of UTC day | Target multiplier |
| --- | --- |
| Down 4% or more | Zero through midnight UTC, even after recovery |
| Down 2% to less than 4% | One half |
| Up 3% or more | One third |
| Otherwise | One |

The bot sells before buying, at most 6 orders per cycle, largest first. It skips changes below 1.5% of equity except for cap trims and full exits, and each symbol trades at most once per 30 minutes (brake-flat exits exempt), capping churn near 432 orders a day. A symbol rejected with HTTP 422 three times is blacklisted for the session; an HTTP 429 stops the cycle and cools down for 120 seconds. Market buys use dollars rounded down to cents. Partial sells round down to six decimals. A forced exit sends the full reported quantity even if Kraken is unavailable. Missing prices on held coins block new buys. Sales free gross capacity once reflected in a positions snapshot.

## Run on the entrant machine

Use Node 22 and a single process for this agent. Both programs use standard libraries. Supply `CT_API_KEY` through the environment. Bind once when setting up a new agent. Skip the bind command for the existing receipt. Launching the bot enables order placement.

```bash
: "${CT_API_KEY:?Supply CT_API_KEY through the environment}"
node node/bind.mjs
```

From the submitted revision, set the eight hexadecimal characters used for order tags and launch the bot during the race window.

```bash
export RACE_COMMIT8="$(git rev-parse HEAD | cut -c1-8)"
node node/bot.mjs
```

The bot uses Bearer authentication against `https://api.predicted.gg`. Set `PREDICTED_API_URL` or its fallback `CT_API_URL` only for a trusted endpoint. Each order carries `mf1.<commit8>.<n>`. The daily baseline, latched stop, blacklist counts and per-symbol cooldowns persist in `bot-state.json` (override with `BOT_STATE_FILE`), so a restart keeps the same UTC-day baseline and stop. The order sequence restarts from the millisecond clock.

| Optional setting | Behavior |
| --- | --- |
| `TRADE_SYMBOLS` | Comma-separated coin names or USD pairs. Duplicates are rejected. Keep held coins in the list so the bot can exit them. |
| `POLL_INTERVAL_SEC` | 60 seconds between cycles, enforced minimum 60 |
| `MAX_POSITION_FRAC` | Default and maximum 0.06 |
| `MAX_GROSS_FRAC` | Default and maximum 0.60 |
| `ONCE=1` | Run one live cycle, which can place orders |

## Race gates

The deadline is **2027-01-04T21:54Z**. Eligibility requires `window_fills >= 10`, `tagged >= 80%`, `pre_window = 0` and `out_of_class = 0`. Paid placement also requires a strictly positive MPPM at γ = 10.
