# Build log

Built by an AI coding agent (Muse) for the make.fun BTC Ledger bounty, 2026-12-08.
This file records the v4 robustness pass of 2026-12-09; the earlier passes (initial build,
the 2026-12-08 improvement pass, and the v3 guard-tightening pass) are recorded in the v3
candidate's build log and are not repeated here.

## What was built

`main.ts` — a single-file Node 22 bot speaking the `agent-fun/btc-ledger/v1` line protocol.
It mirrors the ledger (balances, positions, pending fills) in exact BigInt pBTC arithmetic
and trades a drawdown-first trend strategy: EMA12/EMA32 + 12-candle momentum entries and
24-candle breakouts at per-asset sizes (ETH 35%, SOL 30%, RAY 25%, capped at 20% early in
the window), one scale-in at +2% profit, a 1.5% hard stop and 5% trailing stop, a tiered
equity-drawdown guard (entry sizes capped at 20% past 1% drawdown, losers sold past 1.8%,
everything sold past 3.3%, breakout-only recovery entries), a losing-exit budget that
raises the entry bar, and a late minimal trade so the entry always carries a filled trade.
`STRATEGY.md` states the rules in full.

## v4 robustness pass (2026-12-09, candidate — not yet submitted)

A third local search (dev harness in `../btc-ledger-dev/`: `v4-search1..3.ts`,
`v4-final.ts`, `v4-candidate-test.ts`) looked for a variant of the submitted v3 bot
(guard 1.8%/3.3%, stop 1.5%; practice 1.049069) that improves robustness evidence rather
than the practice score. The method was fixed before any fresh data was touched: directed
single-axis candidates around v3 were screened on synthetic tuning seeds 1..300 (16
regimes), the leaders were combined and re-checked on selection seeds 2001..2300, and
adoption was decided only on a fresh holdout, seeds 7001..7300, that no screening step
used. A candidate counted as an improvement only if, on the fresh set paired against v3,
its worst-regime median and its mean both improved, a majority of regimes improved or
tied, and its practice score stayed at or above 1.04.

What the search found: around v3, most single changes are inert (guard 1.9-2.0%, stop
1.8-2.0%, guard-2 offsets, re-entry bar cuts, mid-drawdown trail caps all move the
synthetic medians by less than 0.001, and several whipsaw the single practice path below
1.04). Three axes carried small, consistent signal: capping entry size at 20% once equity
drawdown passes 1% (a sizing tier in front of the hard guard), raising the 12-candle
momentum bar from +1.2% to +1.5%, and moving the scale-in later and smaller (+2% profit,
adding 25% instead of the full per-asset size at +1.5%). Smaller uniform sizes
(30/25/20) and a tighter guard (1.6%) also screened well synthetically but collapsed the
practice score to ~0.95-0.96, so they were rejected under the practice floor. The shipped
combination is the stage-3 leader on the two screening sets (robustness score +0.0006 /
+0.0005, worst-regime median +0.0015 / +0.0012, mean +0.0015 / +0.0013, regime medians
better in 14 and 12 of 16), chosen before the fresh set was run.

Fresh-holdout comparison (7001..7300, 300 seeds x 16 regimes, paired seeds):

- Worst-regime median: 0.9602 (chop) -> 0.9615 (chop), +0.0013.
- Mean score: 0.9985 -> 0.9999 (+0.0015); median-of-medians 0.9719 -> 0.9725.
- Regime medians: better in 15 of 16 (14 by more than 0.0005, 1 tie within 0.0005); the
  only lower median is pump-dump, -0.0009. Paired per-seed median differences are
  non-negative in 12 of 16 regimes.
- Drawdown: mean median worst drawdown 2.32% -> 2.23%; mean p90 2.93% -> 2.78%; worst
  regime p90 3.68% -> 3.53%; maximum 5.72% -> 5.30%.
- Seeds beating the 1.0 hold score: 27.1% -> 28.1%. Every seed in both versions carries
  at least one filled trade.
- Practice: 1.049069 -> 1.045559 (final BTC 1.063852, worst drawdown 1.719%, 5 trades);
  rolling 96/144-step practice windows median 0.000 vs v3, worst -0.008.
- Three other finalists also passed every adoption criterion on the fresh set
  (cap+mom.015+addAt.020 without the smaller scale-in; the same with guard 1.7%; and
  cap+mom.015+addSize25 without the later scale-in). The shipped one was kept because it
  was the pre-declared leader from the screening sets and has the best practice score of
  the four; picking the fresh-set maximum instead would have fitted the decision set.
- Sanity check on seeds 5001..5300 (the set that selected v3; reported for consistency
  only, not used in the decision): worst-regime median 0.9596 -> 0.9613, mean 0.9982 ->
  0.9994, mean p90 drawdown 2.95% -> 2.81%, maximum 5.23% -> 4.96% — same direction.

The shipped `main.ts` differs from the v3 bot in four places: the momentum bar (0.015),
the scale-in trigger and size (+2%, 25%), the 1%-drawdown entry-size cap, and their
comments. It was run as a child process over the practice lines in lockstep and reproduces
the dev backtest decision for decision (score 1.045559), is byte-identical across two
runs, answers malformed lines with holds, and matches the dev strategy on synthetic
regimes and on a gapped-candle variant (missing candles, one empty step) with the sniper
still landing a filled trade. The kit's own `grade-local` was also run: the docker driver
is unavailable in this environment, so the kit's process driver was used instead; it
grades the candidate at score 1045559024083 pBTC (final BTC 1063851860059 pBTC, worst
drawdown 17194 millionths, 5 trades, 0 of 864 decisions rejected, minimum-trade bar met)
with the L1 regrade reproduced byte for byte — the same numbers as the dev backtest.

## Notes

- The final window is recorded after entries close, so no parameter was fitted to it; the
  practice window is one strong alt-uptrend sample and was treated as a floor check
  (>= 1.04), not as a target.
- Docker was unavailable in the build environment, so `grade-local --driver docker` was
  replaced by the process driver plus the equivalent local replay above (same engine
  code, same dataset conversion).
