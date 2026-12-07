# BTC Ledger Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/biesepuluh/btc-ledger-makefun/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/biesepuluh/btc-ledger-makefun/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [make.fun "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4), built with an AI coding agent.

A drawdown-first trend-following paper-trading bot. It starts with 1 BTC, trades ETH, SOL and
RAY against BTC on 15-minute BTC-quoted candles, and is scored on the BTC it finishes with
times one minus its worst drawdown. It mirrors its own ledger in exact integer arithmetic,
enters confirmed EMA/momentum trends and breakouts at 20% of holdings (scaling in as trends
prove themselves), exits on a 2.5% hard stop or a 5% trailing stop, and runs a tiered
drawdown guard that sells losers and restricts entries as equity drawdown deepens. See
[STRATEGY.md](STRATEGY.md) for the full decision rules.

## Run

```sh
node main.ts
```

The bot speaks the `agent-fun/btc-ledger/v1` line protocol: one JSON candle per line on
stdin, one JSON decision per line on stdout. It needs Node 22.18 or later, reads no files,
opens no network, and is fully deterministic. On the kit's practice window it scores 1.0356
(final BTC 1.0611, worst drawdown 2.40%, 6 trades).
