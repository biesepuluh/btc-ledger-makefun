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

## Improvement pass (2026-12-08, after first submission)

A local search for a robustly better strategy (dev harness in `../btc-ledger-dev/`:
`strategy2.ts` superset bot verified decision-identical to the shipped bot before the
search, paired-seed synthetic comparisons, rolling practice sub-windows, ±20% sensitivity).
The shipped bot was changed only where the evidence was cross-regime, not a practice peak.

What changed:

- Per-asset entry sizes (ETH 35%, SOL 30%, RAY 25%, else 30%), capped at 20% before
  step 48; one scale-in add of the same size at +1.5% profit (was uniform 20% with two
  adds at +1%/+2.5%).
- Momentum lookback 12 with a +1.2% bar (was 16 / +1%); entries from 17 closes with the
  volatility filter over the returns available (was 25 closes).
- Hard stop 3% (was 2.5%); drawdown guard at 2.5%/4% (was 3%/4.5%).
- After a winning exit, the asset's entry bar drops to 70% for 32 steps.
- The one-trade sniper now retries until a fill lands (skipping while a buy is pending),
  and the ledger mirror clears stale orders whose fill step passed with no candle. The
  previous sniper marked itself done on the decision, so a rejected fill (missing next
  candle) could have left the entry with no filled trade.

Validation of the new bot (kit ledger engine, same method as above):

- Practice window: score 1.051680 (final BTC 1.070937, worst drawdown 1.798%, 3 trades),
  up from 1.035613 (1.061059, 2.398%, 6 trades). Sub-windows: h1 0.985, h2 1.053,
  w1 0.983, w2 0.968, w3 1.048; rolling 96-step windows median +0.0060 vs the old bot,
  rolling 144-step +0.0042.
- Synthetic regimes (labelled synthetic, paired seeds vs the old bot): median score
  improves in all 8 original regimes (300 seeds; aggregate median-of-medians +0.0084,
  mean-of-means +0.0042) and in a 300-seed holdout set (+0.0060 / +0.0024), and in all
  8 extra regimes (high/low volatility, jumps, flat, V-shaped, bear/bull grind, whipsaw;
  +0.0066 / −0.0007). Median worst drawdown improves in 11 of 16 regimes and worsens by
  at most 0.3 points in the rest. The known cost: in V-shaped recoveries the tighter
  guard sometimes sits out part of the rebound (mean −0.015 there, median +0.009); the
  early size cap was chosen to halve that tail versus the uncapped variant.
- Sensitivity: ±20% single-parameter perturbations keep the practice score at
  1.044–1.057 and the synthetic medians above the old bot's, except the early-cap step
  at +20% (58), a discrete path change on that one window whose synthetic medians stay
  flat; 48 sits mid-plateau (46–54 give the same practice result).
- Protocol: the shipped `main.ts` run as a child process in lockstep reproduces the dev
  backtest decision for decision on the practice window (score 1.051680), on synthetic
  regimes, and on a gapped-candle variant; two runs are byte-identical; malformed lines
  are answered with holds and do not disturb later decisions; the sniper fills a trade in
  every tested gap pattern (missing fill-step candle, missing whole step, asset absent
  for the rest of the window).

Tried and rejected (practice and/or synthetic evidence against): uniform sizes 25/40,
tighter trailing stops (3.5–4%), breakeven stops, EMA-cross exits, time/stale exits,
partial trims, volatility-scaled stops, breakout size boosts, rank/market gates beyond
the shipped bar, confirmation delays, guard thresholds at 2–2.2% (practice whipsaw),
probe re-entries during guard lockout (fixes V-shaped tails but gives back more in
down/range/chop regimes), and looser guards at 3.5–4%.

## Robustness pass v3 (2026-12-09, candidate — not yet submitted)

A second local search (dev harness in `../btc-ledger-dev/`: `v3-lib3.ts`, `strategy3.ts`
verified decision-identical to the shipped bot before the search, `v3-search1..4.ts`,
`v3-final.ts`) looked for a variant that improves robustness evidence — holdout seeds and
synthetic regimes — rather than the practice score. Tuning used synthetic seeds 1..300
(16 regimes: the 8 original plus the 8 extra), candidate selection used a separate
2001..2300 seed set, and the final comparison used a fresh 5001..5300 set untouched until
the end. A variant counted as an improvement only with a higher worst-regime median and no
worse drawdown tail on the fresh set.

Baseline reproduced first: the shipped bot scores 1.051680 on practice (final BTC 1.070937,
worst drawdown 1.798%, 3 trades); on the fresh synthetic set its worst-regime median is
0.9480 (down), median-of-medians 0.9687, mean score 0.9974, 29.9% of seeds above the 1.0
hold score, mean median worst drawdown 2.81%, mean p90 worst drawdown 3.44%, worst p90
4.35%, maximum drawdown 5.49%.

What the search found: single-parameter changes around the shipped bot barely move the
synthetic medians, except the drawdown-guard axis. Tightening the guard from 2.5%/4% to
1.8%/3.3% and the hard stop from 3% to 1.5% lifts the adverse-regime medians (down, range,
chop, bear-grind, whipsaw, pump-dump) by roughly +0.01 to +0.014 with 81-98% paired-seed
win rates, at the cost of truncating part of the upside in strong rising regimes
(up/trend/crash-recover means about 0.02 lower; medians close). Structural alternatives
(drawdown-scaled sizing, loss halts, per-asset bans, volatility/momentum-scaled sizing,
equity-high entry filters, late size caps) were tested and did not beat the guard+stop
change. Even tighter guards (1.5-1.7%) scored marginally higher on synthetic medians but
whipsawed the real practice path (practice score ~0.96), so 1.8% was kept.

Fresh-holdout comparison (5001..5300, 300 seeds x 16 regimes, paired seeds):

- Worst-regime median: 0.9480 (down) -> 0.9596 (chop), +0.0116.
- Median paired score difference +0.0097; mean score 0.9974 -> 0.9982 (+0.0008).
- Regimes with median improvement > 0.002: 13 of 16; worse: 1 (up, -0.0040 median,
  -0.0205 mean — the upside-truncation cost).
- Drawdown: mean median worst drawdown 2.81% -> 2.31%; mean p90 3.44% -> 2.95%; worst
  regime p90 4.35% -> 3.73%; maximum 5.49% -> 5.23%.
- Seeds beating the 1.0 hold score: 29.9% -> 26.7% (fewer big-upside paths clear 1.0;
  the typical and adverse paths score higher). Every seed in both versions carries at
  least one filled trade.
- Practice: 1.051680 -> 1.049069 (final BTC 1.066427, worst drawdown 1.628%, 5 trades);
  rolling 96/144-step practice windows median -0.003 vs the shipped bot, worst -0.024.
- Sensitivity: +-20% perturbations of guard, stop, guard-2 offset, trail and momentum bar
  keep the selection-set robustness metrics on the same plateau; the single practice path
  is more sensitive (some neighbouring combinations whipsaw it to ~0.96), which is why the
  guard was not tightened further.

The shipped `main.ts` in this candidate differs from the submitted bot only in three
constants (STOP 0.015, DD_GUARD 0.018, DD_GUARD2 0.033) plus their comments. It was run as
a child process over the practice lines in lockstep and reproduces the dev backtest
decision for decision (score 1.049069), is byte-identical across two runs, answers
malformed lines with holds, and matches the dev strategy on a gapped-candle variant
(missing candles, one empty step) with the sniper still landing a filled trade. The kit's
own `grade-local` was also run: the docker driver is unavailable in this environment
(`spawnSync docker ENOENT`), so the kit's process driver was used instead; it grades the
candidate at score 1049069414137 pBTC (final BTC 1066427418206 pBTC, worst drawdown 16276
millionths, 5 trades, 0 of 864 decisions rejected, minimum-trade bar met) with the L1
regrade reproduced byte for byte — the same numbers as the dev backtest.
