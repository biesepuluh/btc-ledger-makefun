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

- Trend entry: EMA12 above EMA32, close above EMA32, and 12-candle momentum above +1.2%.
- Breakout entry: close above the highest of the previous 24 closes, EMA12 above EMA32, and
  12-candle momentum above +0.5%.
- Either way, the standard deviation of the recent log returns (the last 24, or as many as
  exist early in the window) must be at most 0.8%, so disorderly candles are skipped.
- Size is per asset: 35% of total holdings for ETH, 30% for SOL, 25% for RAY (30% for any
  other asset), capped at 20% before step 48 while the window is young. While a position is
  open and the EMA trend stays up, it scales in once by the same per-asset size at +1.5%
  profit (at most three positions, one per asset, and never more than the BTC balance
  funds).
- After an exit, the asset cools down for 4 steps. After a winning exit, the asset's entry
  bar drops to 70% for the next 32 steps, so a proven trend is re-entered sooner. No new
  entries in the last 12 of the 288 steps.

## Exits

- Hard stop: close at or below 3% under the average entry fill price.
- Trailing stop: close at or below 5% under the best close since entry.
- Whichever stop is higher triggers a full exit (sell 100). There is no averaging down and
  no martingale; a stopped-out asset must re-qualify through the entry rules.

## Drawdown guard

Equity drawdown is measured from the bot's own equity peak:

- Past 2%: the momentum bar for entries rises by 80%.
- Past 2.5%: losing positions are sold at once, winners keep a trailing stop capped at 2%,
  and new entries need a breakout with 12-candle momentum above +2%.
- Past 4%: everything is sold, and new entries need a breakout above +3%.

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
variants). Practice window: score 1.0517 (final BTC 1.0709, worst drawdown 1.80%, 3 trades),
against 1.0000 for holding and 0.6209 for the kit's candle-momentum baseline. Against the
previous version of this bot (practice score 1.0356), the median synthetic score improves in
every regime tested, and the median worst drawdown improves in most. The chosen parameters
sit on a flat sensitivity plateau: perturbing any single parameter by about 20% leaves the
practice score within a few thousandths of 1.0517 (one exception, the early-cap step, is a
discrete path effect on that single window; its synthetic medians stay flat) and keeps the
synthetic regime medians above the previous version's.
