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

- Trend entry: EMA12 above EMA32, close above EMA32, and 12-candle momentum above +1.5%.
- Breakout entry: close above the highest of the previous 24 closes, EMA12 above EMA32, and
  12-candle momentum above +0.5%.
- Either way, the standard deviation of the recent log returns (the last 24, or as many as
  exist early in the window) must be at most 0.8%, so disorderly candles are skipped.
- Size is per asset: 35% of total holdings for ETH, 30% for SOL, 25% for RAY (30% for any
  other asset), capped at 20% before step 48 while the window is young, and also capped at
  20% whenever equity drawdown is past 1%, so recovery trades risk less before the hard
  guard thresholds bite. While a position is open and the EMA trend stays up, it scales in
  once by 25% at +2% profit (at most three positions, one per asset, and never more than
  the BTC balance funds).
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

- Past 1%: new entries are capped at 20% of holdings (tiered sizing, see Entries).
- Past 2%: the momentum bar for entries rises by 80%.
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
variants). Practice window: score 1.0456 (final BTC 1.0639, worst drawdown 1.72%, 5 trades),
against 1.0000 for holding and 0.6209 for the kit's candle-momentum baseline.

This version refines the previous submission (practice score 1.0491) in four places: a
tiered sizing cap (entries held to 20% once equity drawdown passes 1%), a higher trend
momentum bar (+1.5% over 12 candles, from +1.2%), and a later, smaller scale-in (+2% profit
adding 25%, from +1.5% adding the full per-asset size). The change was chosen on robustness
evidence, not on the practice score: candidates were screened on synthetic tuning and
selection seed sets, and the shipped combination was then required to beat the previous
version on a fresh 300-seed holdout set that played no part in screening. On that fresh set
(16 regimes, paired seeds) the worst-regime median score rises from 0.9602 to 0.9615, the
mean score from 0.9985 to 0.9999, regime medians improve in 15 of 16 regimes, the mean p90
worst drawdown falls from 2.93% to 2.78%, the maximum drawdown from 5.72% to 5.30%, and the
share of seeds beating the 1.0 hold score rises from 27.1% to 28.1%. The improvements are
small and broad rather than concentrated: no regime's median worsens by more than 0.001, and
the known cost of the previous version — some upside truncation in strong rising regimes —
is unchanged in character.
