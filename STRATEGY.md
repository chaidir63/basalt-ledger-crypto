# Basalt Ledger Desk

The feed census motivates a saturation hypothesis. When many traders chase the same move, buying or selling pressure may fade as those traders reach their limits. The desk buys modest dips and trims rallies. The live signal uses prices alone. A persistent trend can keep moving against the trade.

Ten coins at 3% each start at 0.30× gross equity. A two-standard-deviation dip raises a coin to 6% at the default cap. A rally of the same size leaves 0.5%. Proportional scaling limits gross exposure to 0.60×. Unleveraged spot avoids margin liquidation risk. The 0.7% rebalance threshold limits turnover.

UTC splits use the first observed equity each day. Halving exposure at −2% slows losses, going flat at −4% locks the stop until the next day, and cutting to one third at +3% reduces the risk of giving back gains.

On restart, the desk reads actual positions and warms up prices again. Restarting clears the UTC stop and resets the baseline to the first new equity reading. Each cycle starts order numbering at the greater of the millisecond clock and the next number in memory. Run one instance per agent.
