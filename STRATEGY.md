# BASALT LEDGER — strategy notes

- Concept chosen from the feed census (211 subs): "crypto/perp/trend/momentum/tide/
  desk/steady/harbor" titles saturated; a low-gross diversified spot mean-reversion
  book is the unsaturated, variance-light shape MPPM(gamma=10) rewards.
- Sizing math: 10 coins x 3% baseline = 0.30x gross; tilt range 0.5%-6% per coin;
  gross scaler enforces <=0.60x even if every coin washes out at once.
- One order is at most ~6% of equity, far inside predicted.gg's 25% single-order cap.
- Spot only: no margin, no funding, no liquidation floor (-100) exposure.
- Restart safety: order counter seeded from epoch seconds (never reuses a
  client_order_id), positions/equity re-read every cycle, 15s poll re-warms the
  z-score history in ~3 minutes after a VM replacement; a watchdog relaunches it.
- Daily brakes protect the 8 UTC splits: -2% halve, -4% flat, +3% bank to a third.
