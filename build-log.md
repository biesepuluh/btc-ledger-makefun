# Build log

Built by an AI coding agent (Muse) for the make.fun BTC Ledger bounty, 2026-12-08.

## What was built

`main.ts` — a single-file Node 22 bot speaking the `agent-fun/btc-ledger/v1` line protocol.
It mirrors the ledger (balances, positions, pending fills) in exact BigInt pBTC arithmetic
and trades a drawdown-first trend strategy: EMA12/EMA32 + 16-candle momentum entries and
24-candle breakouts at 20% of holdings, scale-ins at +1%/+2.5% profit, a 2.5% hard stop and
5% trailing stop, a tiered equity-drawdown guard (sell losers past 3%, sell everything past
4.5%, breakout-only recovery entries), a losing-exit budget that raises the entry bar, and a
late minimal trade so the entry always carries a filled trade. `STRATEGY.md` states the
rules in full.

## How it was validated

- The kit's own ledger engine (from `harness/harness-src.tar.gz`) was used as the backtest
  simulator, with the kit practice dataset converted by the harness's `btcQuotedCandle`.
- Practice window (2026-12-01 to 2026-12-04): score 1.0356, final BTC 1.0611, worst
  drawdown 2.40%, 6 trades. References on the same window: hold 1.0000 (no trades, ranks
  below every trader), kit candle-momentum baseline 0.6209 (440 trades), buy-and-hold 100%
  ETH 1.0689.
- Robustness: first/second halves and 96-step sub-windows of the practice window, plus
  synthetic regime suites (labelled synthetic; correlated random-walk, mean-reverting and
  autocorrelated-trend series calibrated to practice volatility, 100-150 seeds each). The
  shipped parameters were chosen for cross-regime medians, not for the practice peak, and
  sit on a flat sensitivity plateau under ±20% single-parameter perturbations.
- The shipped `main.ts` was run as a child process over the practice lines in lockstep: its
  decisions reproduce the dev backtest exactly (score 1.035613), two runs are byte-identical,
  malformed lines are answered with holds, and a gapped-candle variant (missing candles,
  one empty step) still matches the dev strategy decision for decision.
- After that first pass the bot's step index was refined to derive from each candle's close
  time rather than counting lines, so the entry cutoff and the sniper step stay aligned with
  the replay's own step numbering even when a whole step sends no lines; the practice score
  is unchanged (the practice window has no gaps) and the gapped variant still verifies.

## Notes

- The final window is recorded after entries close, so no parameter was fitted to it; the
  practice window is a strong alt uptrend and was treated as one sample among several
  regimes, not as a target.
- Docker was unavailable in the build environment, so `grade-local --driver docker` was
  replaced by the equivalent local replay above (same engine code, same dataset conversion).
