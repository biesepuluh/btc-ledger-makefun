# BTC Ledger Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/biesepuluh/btc-ledger-makefun/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/biesepuluh/btc-ledger-makefun/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [make.fun "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4), built with an AI coding agent.

A drawdown-first trend-following paper-trading bot. It starts with 1 BTC, trades ETH, SOL and
RAY against BTC on 15-minute BTC-quoted candles, and is scored on the BTC it finishes with
times one minus its worst drawdown. It mirrors its own ledger in exact integer arithmetic,
enters confirmed EMA/momentum trends and breakouts at per-asset sizes (ETH 35%, SOL 30%,
RAY 25% of holdings, capped at 20% early in the window and whenever equity is more than 1%
under its peak, scaling in once by 25% at +2% profit only while equity is within 0.5% of
its peak), exits on a 1.5% hard stop or a 5% trailing stop, and runs a tiered drawdown
guard (entry bar up past 1.2%, losers sold past 1.8%, everything sold past 3.3%) that
restricts entries as equity drawdown deepens. See [STRATEGY.md](STRATEGY.md) for the full
decision rules.

## Run

```sh
node main.ts
```

The bot speaks the `agent-fun/btc-ledger/v1` line protocol: one JSON candle per line on
stdin, one JSON decision per line on stdout. It needs Node 22.18 or later, reads no files,
opens no network, and is fully deterministic. On the kit's practice window it scores 1.0454
(final BTC 1.0637, worst drawdown 1.72%, 5 trades).
