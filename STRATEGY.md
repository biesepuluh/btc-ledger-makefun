# Strategy

The score is the final BTC multiplied by one minus the worst drawdown of the equity curve, so
this bot is built drawdown-first: it takes confirmed trends with real size, and it works hard
to keep the equity curve's worst dip shallow. A bot that only holds keeps exactly 1 BTC but
ranks below every bot that traded, so the strategy always carries at least one filled trade.

## Account mirror

The bot receives only candle lines, so it mirrors the ledger itself in exact integer pBTC
arithmetic: BTC balance, position quantities, pending orders and their fills at the next
candle's open (0.3% fee), total holdings marked at the latest closes. Every sizing and stop
decision uses that mirror, so the bot's view of its account matches the replay's.

## Entries

Per asset, on its candle close, when flat in that asset:

- Trend entry: EMA12 above EMA32, close above EMA32, and 16-candle momentum above +1%.
- Breakout entry: close above the highest of the previous 24 closes, EMA12 above EMA32, and
  16-candle momentum above +0.5%.
- Either way, the standard deviation of the last 24 log returns must be at most 0.8%, so
  disorderly candles are skipped.
- Size is 20% of total holdings. While a position is open and the EMA trend stays up, it
  scales in by another 20% at +1% profit and again at +2.5% (at most three positions, one
  per asset, and never more than the BTC balance funds).
- After an exit, the asset cools down for 4 steps. No new entries in the last 12 of the 288
  steps.

## Exits

- Hard stop: close at or below 2.5% under the average entry fill price.
- Trailing stop: close at or below 5% under the best close since entry.
- Whichever stop is higher triggers a full exit (sell 100). There is no averaging down and
  no martingale; a stopped-out asset must re-qualify through the entry rules.

## Drawdown guard

Equity drawdown is measured from the bot's own equity peak:

- Past 2%: the momentum bar for entries rises by 80%.
- Past 3%: losing positions are sold at once, winners keep a trailing stop capped at 2%,
  and new entries need a breakout with 16-candle momentum above +2%.
- Past 4.5%: everything is sold, and new entries need a breakout above +3%.

The guard relaxes as equity recovers. Separately, after two losing exits the entry bar rises
by 80%, and after three losing exits only strong breakouts may enter; two consecutive losing
exits in one asset also raise that asset's bar by 60%.

## The one-trade bar

If no trade has filled by step 216, the bot buys 20% of the asset with the best 32-candle
momentum and manages it with the same exits, so the entry always carries a filled trade.

## Validation

The bot was backtested with the kit's own ledger engine on the practice window
(2026-12-01 to 2026-12-04) and on synthetic regime suites (labelled synthetic: correlated
random-walk and mean-reverting series calibrated to the practice window's volatility).
Practice window: score 1.0356 (final BTC 1.0611, worst drawdown 2.40%, 6 trades), against
1.0000 for holding and 0.6209 for the kit's candle-momentum baseline. The chosen parameters
sit on a flat sensitivity plateau: perturbing any single parameter by about 20% moves the
practice score by at most a few thousandths and leaves the synthetic regime medians
essentially unchanged.
