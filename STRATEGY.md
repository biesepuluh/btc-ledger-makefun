# Strategy

The score is the final BTC multiplied by one minus the worst drawdown of the equity curve, so
this bot is built drawdown-first: it takes confirmed trends with real size, and it works hard
to keep the equity curve's worst dip shallow. A bot that only holds keeps exactly 1 BTC but
ranks below every bot that traded, so the strategy always carries at least one filled trade.

## Account mirror

The bot receives only candle lines, so it mirrors the ledger itself in exact integer pBTC
arithmetic: BTC balance, position quantities, pending orders and their fills at the next
candle's open (0.3% fee), total holdings marked at the latest closes. An order whose fill
step passes with no candle for its asset was rejected by the replay, and the mirror clears
such stale orders, so every sizing and stop decision uses an account view that matches the
replay's.

## Entries

Per asset, on its candle close, when flat in that asset, from 17 closes onward:

- Trend entry: EMA12 above EMA32, close above EMA32, and 12-candle momentum above +1.7%.
- Breakout entry: close above the highest of the previous 24 closes, EMA12 above EMA32, and
  12-candle momentum above +0.8%.
- Either way, the standard deviation of the recent log returns (the last 24, or as many as
  exist early in the window) must be at most 0.8%, so disorderly candles are skipped.
- Size is per asset: 35% of total holdings for ETH, 30% for SOL, 25% for RAY (30% for any
  other asset), capped at 20% before step 48 while the window is young, and also capped at
  20% whenever equity drawdown is past 0.8%, so recovery trades risk less before the hard
  guard thresholds bite. While a position is open and the EMA trend stays up, it scales in
  once by 25% at +2% profit, but only while equity sits within 0.5% of its peak: risk is
  added only from strength, never while the account is already underwater (at most three
  positions, one per asset, and never more than the BTC balance funds).
- After an exit, the asset cools down for 4 steps. After a winning exit, the asset's entry
  bar drops to 70% for the next 32 steps, so a proven trend is re-entered sooner. No new
  entries in the last 12 of the 288 steps.

## Exits

- Hard stop: close at or below 1.5% under the average entry fill price.
- Trailing stop: close at or below 5% under the best close since entry.
- Whichever stop is higher triggers a full exit (sell 100). There is no averaging down and
  no martingale; a stopped-out asset must re-qualify through the entry rules.

## Drawdown guard

Equity drawdown is measured from the bot's own equity peak:

- Past 0.8%: new entries are capped at 20% of holdings (tiered sizing, see Entries).
- Past 1.2%: the momentum bar for entries rises by 80%, so caution starts before the hard
  guard thresholds below.
- Past 1.8%: losing positions are sold at once, winners keep a trailing stop capped at 2%,
  and new entries need a breakout with 12-candle momentum above +2%.
- Past 3.3%: everything is sold, and new entries need a breakout above +3%.

The guard relaxes as equity recovers. Separately, after two losing exits the entry bar rises
by 80%, and after three losing exits only strong breakouts may enter; two consecutive losing
exits in one asset also raise that asset's bar by 60%.

## The one-trade bar

If no trade has filled by step 216, the bot buys 20% of the asset with the best 32-candle
momentum and manages it with the same exits, so the entry always carries a filled trade. The
attempt repeats on later steps until a fill lands — a missing next candle rejects the order,
so a single attempt could leave the entry tradeless — but never while another buy is already
waiting to fill.

## Validation

The bot was backtested with the kit's own ledger engine on the practice window
(2026-12-01 to 2026-12-04) and on synthetic regime suites (labelled synthetic: correlated
random-walk, mean-reverting and autocorrelated-trend series calibrated to the practice
window's volatility, plus high/low-volatility, jump, flat, V-shaped, grind and whipsaw
variants). Practice window: score 1.0454 (final BTC 1.0637, worst drawdown 1.72%, 5 trades),
against 1.0000 for holding and 0.6209 for the kit's candle-momentum baseline.

This version refines the previous submission (practice score 1.0456) in three places, all
aimed at drawdown resilience: the entry-bar tier now bites at 1.5% equity drawdown instead
of 2%, scale-ins are allowed only while equity is within 0.5% of its peak, and the breakout
momentum bar rises from +0.5% to +0.8%. The combination was chosen on robustness evidence,
not on the practice score: single-axis candidates were screened on synthetic tuning seeds
(1..300), combined and re-checked on selection seeds (2001..2300), and adoption was decided
only on a fresh holdout (seeds 9001..9300, 16 regimes x 300, paired against the previous
version) under a fixed gate: worst-regime median and mean both improve, and mean p90
drawdown does not worsen. On that fresh set the worst-regime median rises from 0.9621 to
0.9631 (range regime), the mean from 0.9992 to 0.9995, regime medians improve in 13 of 16
regimes, the mean p90 worst drawdown falls from 2.80% to 2.65%, the maximum drawdown from
5.39% to 5.07%, and the share of seeds beating the 1.0 hold score is 28.0% against 28.1%.
Two stronger guard-tightening combinations improved drawdown further on the same set
(mean p90 2.59%) but lowered the mean and were rejected under the gate. The improvements
are small and broad rather than concentrated; the known cost — some upside truncation in
strong rising regimes (crash-recover and V-shaped means dip slightly) — is unchanged in
character.

The current version refines that submission in three places: the trend-entry momentum bar
rises from +1.5% to +1.7%, the entry-bar tier bites at 1.2% equity drawdown instead of 1.5%,
and the 20% entry-size cap bites at 0.8% drawdown instead of 1%. The same fixed gate decided
adoption on a new fresh holdout (seeds 11001..11300, 16 regimes x 300, paired): worst-regime
median 0.9634 to 0.9639 (range), mean 1.0002 to 1.0003, mean p90 worst drawdown 2.63% in both
(2.6335% to 2.6328%), maximum drawdown 4.58% in both, regime medians better in 12 of 16, and
the practice score is unchanged at 1.0454. The margins are small — this is a caution-tier
retune, not a new strategy — and stronger guard-tightening combinations that improved the
worst-regime median by about +0.003 and cut mean p90 drawdown to 2.48-2.51% were again
rejected because their means fell slightly under the gate.
