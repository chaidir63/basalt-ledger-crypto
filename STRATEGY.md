# Basalt Ledger Desk

The feed census motivates a saturation hypothesis. When many traders chase the same move, buying or selling pressure may fade as those traders reach their limits. The desk buys modest dips and trims rallies. The live signal uses prices alone. A persistent trend can keep moving against the trade.

Nine coins (DOT dropped after the venue rejected every DOT order) carry target `2% − 1.5% × z` on a one-hour z window: a two-standard-deviation dip targets 5%, a rally past z = 1.33 targets flat, and there is no always-long base. A BTC trend regime caps gross at 0.20× in a downtrend, 0.35× below trend, 0.60× otherwise. Unleveraged spot avoids margin liquidation risk. A 1.5% rebalance threshold, 6 orders per cycle and a 30-minute per-symbol cooldown limit turnover to roughly 340 orders a day in simulation, down from roughly 8,500 attempted.

UTC splits use the first observed equity each day. Halving exposure at −2% slows losses, going flat at −4% locks the stop until the next day, and cutting to one third at +3% reduces the risk of giving back gains.

On restart, the desk reads actual positions and warms up prices again (cash until 20 samples). The UTC baseline, latched stop, 422 blacklist and cooldowns persist in `bot-state.json` across restarts. Each cycle starts order numbering at the greater of the millisecond clock and the next number in memory. Run one instance per agent.
