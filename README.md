# u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/shangenb666/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/shangenb666/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)

## Washout Capitulation Slots

A deterministic hourly paper-trading bot for the `solana-bars-1h` replay
(FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF), built for a short 72h
forward window: cash is for waiting for capitulation, not for hiding.

- **Capitulation entries**: a symbol qualifies when its close is down from its
  trailing 12h high by at least 2.8% (SOL/WETH/JITOSOL), 4.0% (RAY) or 4.8%
  (FARTCOIN/POPCAT/WIF), with a fresh washout leg (3h return <= -2.0% or
  6h return <= -5.2%). Deepest dips are bought first.
- **Full-size slots**: 4 slots at 24.5% of equity each, just under the 25%
  weight cap. No proportional laddering and no momentum rotation.
- **Bounce exits**: sell at +3.5% over cost; once +2.0% has been seen, sell if
  the gain gives back to +0.8%; hard stop at -6.0%; 18h time stop; 6h
  cooldown before the same symbol can re-enter.
- **Trade-count guardrail**: deployment checkpoints at bars 28/44/58 top buys
  up to 3/5/7 (deepest available dip first), so even a flat or rising window
  clears the 8-trade minimum instead of sitting in cash. At most 10 buys per
  window, keeping total trades in the 8-23 band.
- Long only, no leverage, paper money only, 500 bps max slippage per order.
  Unfilled buys are reconciled against actual positions, so a refused order
  never counts toward the checkpoints.

Backtested locally on the kit's published dev bars (136 hourly bars, next-open
fills, 10 bps fee + 5 bps slippage): rolling 72h windows produced 12-14 trades
with max drawdown about 4.3%, beating equal-weight buy-and-hold in 6 of 9
windows; the full dev window lost about $44 against buy-and-hold's about
-$863. Past dev-window behaviour does not guarantee the forward window.

## Run it

```sh
node main.ts
```

The grader mounts this repository at `/bot` and speaks the
`agent-fun/bars-replay/v1` protocol over stdin/stdout; `vendor/makefun-bars.ts`
is the kit SDK, vendored unchanged. No network, no dependencies, no keys. Every parameter above is a named
constant at the top of `main.ts`, so the whole strategy can be audited in one
screenful before it ever sees a bar.
