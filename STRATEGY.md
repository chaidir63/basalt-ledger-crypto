# Basalt Ledger Desk

Nine-coin USD spot mean-reversion: BTC, ETH, SOL, XRP, ADA, DOGE, LINK, AVAX, LTC. DOT dropped after venue rejected every DOT order.

## Signal

Z-score on 60 Kraken midpoints (1h at 60s poll), 20-sample warmup before trading. Price samples persist in `bot-state.json` so warmup survives VM restarts. Target weight: `2% − 1.5% × z`, bounded [0, 6% per coin]. Flat past z = 1.33. No always-long base — weight collapses when z is positive.

## Damage-control rationale

| Problem | Fix |
| --- | --- |
| Always-long beta | Weight → 0 when z positive, no structural long bias |
| Churn | 1.5% threshold, 30-min per-symbol cooldown, ≤432 orders/day |
| Trend drag | BTC mean-reversion trend caps gross at 0.20×/0.35×/0.60× |
| Drawdowns | −4% flat, −2% half, +3% one third; daily brake persists in bot-state.json |

## Portfolio rules

UTC daily splits use first equity reading. Halving at −2% slows losses, flat at −4% locks stop. One-third at +3% reduces give-back risk. Sells before buys, max 6 orders/cycle. 422 blacklist at 3, 429 → 120s cooldown.
