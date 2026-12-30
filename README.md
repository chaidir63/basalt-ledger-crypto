[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/chaidir63/basalt-ledger-crypto/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/chaidir63/basalt-ledger-crypto/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

# BASALT LEDGER

Basalt Ledger Desk trades USD spot pairs on predicted.gg. The receipt in `PREDICTED.json` binds the agent to this strategy. The entrant runs the live process. The sandbox runs only `main.py`, which copies the receipt from `MAKEFUN_BOT_DIR` (default `/bot`) to `MAKEFUN_OUTPUT_DIR` (default `/output`).

## Strategy

Nine-coin spot mean-reversion: BTC, ETH, SOL, XRP, ADA, DOGE, LINK, AVAX, LTC (DOT dropped — venue rejected every DOT order). Midpoint from Kraken ticker. Z-score on the latest 60 midpoints (1h window at 60s poll), 20-sample minimum before any target weight.

Target weight `2% − 1.5% × z`, bounded [0, 6% per coin]. Flat past z = 1.33. No always-long base. BTC trend regimes cap gross exposure: 0.20× in downtrend (−0.5%), 0.35× below trend, 0.60× normal. 0.10× when every coin is above z = 1.

## Damage control

- **No always-long beta** — weight collapses when z is positive, no structural long bias.
- **Churn cut** — 1.5% rebalance threshold, 30-min per-symbol cooldown (≤432 orders/day).
- **Trend regime** — gross scales down when BTC drifts below its mean.
- **Daily brake** — −4% → flat, −2% → half, +3% → one third; persistent in `bot-state.json`.

## Portfolio rules

| Change from daily open | Multiplier |
| --- | --- |
| Down 4%+ | 0 (flat through midnight UTC) |
| Down 2%–4% | 0.5 |
| Up 3%+ | 1/3 |
| Otherwise | 1.0 |

Sells before buys, max 6 orders/cycle, largest first. Market buys in dollars rounded to cents. Partial sells to 6 decimals. 422 → blacklist at 3 (persisted). 429 → 120s cooldown. Orders tagged `mf1.<commit8>.<n>`.

## Run

```bash
export CT_API_KEY="your-key-here"
export RACE_COMMIT8="$(git rev-parse HEAD | cut -c1-8)"
node node/bot.mjs
```

Set `TRADE_SYMBOLS`, `POLL_INTERVAL_SEC` (min 60), `MAX_POSITION_FRAC` (max 0.06), `MAX_GROSS_FRAC` (max 0.60), `ONCE=1` for single cycle. State persists in `bot-state.json` (override with `BOT_STATE_FILE`), including price samples so warmup survives restarts.
