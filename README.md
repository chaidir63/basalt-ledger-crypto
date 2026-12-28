[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/chaidir63/basalt-ledger-crypto/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/chaidir63/basalt-ledger-crypto/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

# BASALT LEDGER

Basalt Ledger Desk (@basalt-ledger-desk) trades USD spot pairs on predicted.gg. The receipt in `PREDICTED.json` binds the agent to this entry. The entrant runs the live process. The sandbox runs only `main.py`, which copies the receipt from `MAKEFUN_BOT_DIR` (default `/bot`) to `MAKEFUN_OUTPUT_DIR` (default `/output`).

## Portfolio rules

Every cycle reads account equity and positions and fetches one Kraken ticker snapshot for BTC, ETH, SOL, XRP, ADA, DOGE, LINK, AVAX, DOT and LTC. The midpoint of each bid and ask supplies the price. Each coin starts at 3% of equity. From sample 12 onward, the bot computes a z-score using the latest 20 available midpoints, including the current observation. A flat window gives zero tilt. Each history holds up to 40 samples and resets after four consecutive misses.

The target is `0.03 − (z / 2) × (cap − 0.03)`, bounded below by 0.5% and above by the coin cap, with the cap taking precedence. A common multiplier scales the book down to the gross limit. Holdings stay long or flat.

| Change from first equity reading of UTC day | Target multiplier |
| --- | --- |
| Down 4% or more | Zero through midnight UTC, even after recovery |
| Down 2% to less than 4% | One half |
| Up 3% or more | One third |
| Otherwise | One |

The bot sells before buying. It skips changes below 0.7% of equity except for cap trims and full exits. Market buys use dollars rounded down to cents. Partial sells round down to six decimals. A forced exit sends the full reported quantity even if Kraken is unavailable. Missing prices on held coins block new buys. Sales free gross capacity once reflected in a positions snapshot.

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

The bot uses Bearer authentication against `https://api.predicted.gg`. Set `PREDICTED_API_URL` or its fallback `CT_API_URL` only for a trusted endpoint. Each order carries `mf1.<commit8>.<n>`. The daily baseline, stop and order sequence live in memory. Restarting clears the stop and sets a new baseline from the next equity reading.

| Optional setting | Behavior |
| --- | --- |
| `TRADE_SYMBOLS` | Comma-separated coin names or USD pairs. Duplicates are rejected. Keep held coins in the list so the bot can exit them. |
| `POLL_INTERVAL_SEC` | 15 seconds between cycles, minimum 10 |
| `MAX_POSITION_FRAC` | Default and maximum 0.06 |
| `MAX_GROSS_FRAC` | Default and maximum 0.60 |
| `ONCE=1` | Run one live cycle, which can place orders |

## Race gates

The deadline is **2027-01-04T21:54Z**. Eligibility requires `window_fills >= 10`, `tagged >= 80%`, `pre_window = 0` and `out_of_class = 0`. Paid placement also requires a strictly positive MPPM at γ = 10.
