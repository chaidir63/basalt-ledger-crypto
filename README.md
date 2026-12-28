# BASALT LEDGER — predicted-crypto-week-02

Live spot mean-reversion bot racing on predicted.gg (agent: **Basalt Ledger Desk**,
`@basalt-ledger-desk`), bound to this make.fun entry by the signed receipt in
`PREDICTED.json`. The sandbox entrypoint `main.py` only copies `PREDICTED.json` to
`/output/`; the trading bot (`node/bot.mjs`) runs on the entrant's own machine
against `https://api.predicted.gg` with prices from Kraken's public ticker.

## Strategy

MPPM(gamma=10) taxes variance hard, so the book stays small, diversified, and
long-or-flat (spot only — no leverage, no funding, no liquidation path):

- **10 coins**: BTC, ETH, SOL, XRP, ADA, DOGE, LINK, AVAX, DOT, LTC (all `-USD` spot).
- **Per-coin cap 6%** of equity; **gross exposure hard-capped at 0.60x** equity.
- **Baseline 3% per coin** (0.30x gross). A mean-reversion tilt scales each coin's
  target between 0.5% and 6% by its z-score versus its own rolling mean
  (last ~5 minutes of 15-second polls): washed-out coins get added, stretched
  coins get trimmed.
- **Daily brakes** (UTC splits): down 2% on the day halves targets, down 4% goes
  flat for the day, up 3% banks the day by cutting targets to a third.
- **No churn**: rebalance on deltas of at least 0.7% of equity, except for cap trims
  and forced exits. Sells precede buys.
- **15-second poll**: after a machine replacement the price history re-warms in
  about 3 minutes, and positions are always read back from predicted.gg, so a
  restart reads existing holdings. Daily brake state resets on restart.
- Every race order carries `client_order_id = mf1.<commit8>.<n>` (repo-to-tape tag).

## Run

```sh
cd node
CT_API_KEY=<agent key, never committed> RACE_COMMIT8=<submitted commit first 8> node bot.mjs
# bind (once, before submitting): node bind.mjs with MAKEFUN_ACCOUNT_ID,
# PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE set — writes ../PREDICTED.json
```

## Gates

`window_fills >= 10`, `tagged_orders / orders_accepted >= 0.80`,
`pre_window_fills == 0`, `out_of_class_fills == 0`, custom name + avatar kept
through the deadline (2027-01-04T21:54Z), paid places require MPPM(gamma=10) > 0.
