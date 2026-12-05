# analysis

Real MON/USDT market data, a backtest of the Vestroia CPPI rule, and the scenario files for the
on-chain replayer. Node.js 24, no npm dependencies, no install step.

## Contents

| Path | What |
| --- | --- |
| `src/fetch.ts` | Downloads data from Bybit (no API key) into `data/`, writes `data/SOURCES.md` |
| `src/sim.ts` | The CPPI position simulator (floating point, analysis only) and the benchmarks |
| `src/windows.ts` | Explicit rules that pick the backtest windows from the data |
| `src/backtest.ts` | Runs the grid, writes `results/backtest.json` and `results/backtest.md` |
| `src/scenarios.ts` | Writes `scenarios/{crash,unlock-day,rally,chop}.json` |
| `src/sim.test.ts` | `node:test` tests (the only synthetic data in this directory, labelled as such) |
| `data/` | `mon-usd-1m.csv`, `mon-usd-1s-2026-11-23_25.csv`, `raw/`, `SOURCES.md`, `meta.json` |

## Reproduce everything from scratch

```
cd analysis
rm -rf data results scenarios      # optional: start clean
node src/fetch.ts                  # about 6 minutes (542 sequential requests, 150 ms apart)
node --test                        # tests
node src/backtest.ts               # results/backtest.json and results/backtest.md
node src/scenarios.ts              # scenarios/*.json
```

`fetch` is resumable and idempotent: monthly raw files are extended from their last row, trade
files already on disk are skipped. It downloads complete 1-minute candles up to the start of the
current UTC hour, so a later run adds newer candles; the backtest "full" window and the "rally" and
"chop" window searches then use the longer history, and the numbers in `results/` change with it.
The fixed windows (`crash`, `unlock-day`) do not change. `data/SOURCES.md` records what was fetched
and when.

## Data

Primary source: Bybit spot `MONUSDT`, 1-minute klines (`/v5/market/kline`), from the first candle
after the listing (2025-11-24 15:00 UTC). Sub-minute data: Bybit's public daily trade files for
2026-11-23, 2026-11-24 and 2026-11-25 (millisecond ticks), aggregated into one candle per second that
had a trade. Seconds without a trade are absent: nothing is carried forward or interpolated. Gate.io
1-minute candles for the last 10000 minutes are stored only as a cross-check. See `data/SOURCES.md`
for ranges, row counts, gaps and sanity checks.

## Simplifications of the simulation

- The position is checked only at the first point and at points whose UTC unix time is a multiple of
  the check interval. Between checks the price moves and nothing trades.
- Decision and execution both use the close of the candle at the check. The on-chain system uses a
  roughly 10-block average price and a constant-product pool with price impact and execution
  guards; the simulation has no TWAP, no price impact, no slippage and no delay. The only trading
  cost is the 0.30% pool fee (or 0).
- A candle's close is labelled with the candle's start time (the same convention as the scenario
  files), so the price is known one candle after its label.
- Value, drawdown and floor breaches are measured at every candle, not only at checks.
- Once the cushion is gone the position holds the safe asset for the rest of the window (no
  re-deposit, no `lockGains`). "Cash-locked" is the share of the window spent with zero exposure.
- Buy and hold and constant mix pay the same entry fee as the run beside them. Rebalances and
  turnover include the initial entry.
- Floating point throughout; nothing here produces a transaction.
