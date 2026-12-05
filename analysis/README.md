# analysis

Real MON/USDT market data, a backtest of the Vestroia CPPI rule, the gap table that motivates fast
blocks, and the scenario files for the on-chain replayer. Node.js 24, no npm dependencies, no
install step.

## Contents

| Path | What |
| --- | --- |
| `src/fetch.ts` | Downloads data from Bybit (no API key) into `data/`, writes `data/SOURCES.md` |
| `src/sim.ts` | The CPPI position simulator (floating point, analysis only). `plan` follows `CppiMath.plan` in the contract |
| `src/gaps.ts` | Worst fall over a span, and the largest multiplier that survives it |
| `src/windows.ts` | Explicit rules that pick the backtest windows from the data |
| `src/backtest.ts` | Runs the grid; writes `results/backtest.json`, `results/backtest.md`, `results/summary.json` |
| `src/scenarios.ts` | Writes `scenarios/{crash,unlock-day,unlock-crash-8h,unlock-crash-4h,rally,chop}.json` |
| `src/sim.test.ts` | `node:test`: contract known answers, path properties, gap helpers. Synthetic random walks appear only inside tests and are labelled |
| `data/` | `mon-usd-1m.csv`, `ticks-2026-11-23_25.csv`, `meta.json`, `SOURCES.md` (committed); `raw/` (not committed) |

## Which files the scripts read

`backtest` reads `data/mon-usd-1m.csv` and `data/ticks-2026-11-23_25.csv`. `scenarios` reads
`data/mon-usd-1m.csv` and `data/meta.json` (for the fetch time). Neither reads `data/raw/`, which is
gitignored and re-created by `fetch`. Every number in `results/` and `scenarios/` is reproducible
from the committed data files plus the scripts (`generatedAt` in the results is the run time).

## Reproduce everything from scratch

```
cd analysis
node src/fetch.ts        # about 6 minutes from nothing (542 sequential requests); idempotent and resumable
node --test              # tests
node src/backtest.ts     # results/backtest.json, results/backtest.md, results/summary.json
node src/scenarios.ts    # scenarios/*.json
```

`fetch` downloads complete 1-minute candles up to the start of the current UTC hour, so a later run
adds newer candles; the "full", "rally" and "chop" windows then use the longer history and their
numbers change. The fixed windows (`crash`, `unlock-day`) and the two short unlock windows do not
change.

## Data

Primary source: Bybit spot `MONUSDT`, 1-minute klines (`/v5/market/kline`), from the earliest
candle after the listing (2025-11-24 15:00 UTC). Sub-minute data: Bybit's public daily trade files
for 2026-11-23, 2026-11-24 and 2026-11-25 (millisecond ticks), stored compactly in
`data/ticks-2026-11-23_25.csv` as `timestamp_ms,price`. No carry-forward or interpolation anywhere.
See `data/SOURCES.md` for ranges, row counts, gaps and sanity checks.

## Method and simplifications

- Rule: `contracts/src/libraries/CppiMath.sol` `plan`. The band is a share of the target exposure
  (headline 500 bps); sell everything when the target is zero; sales are capped at the balance;
  purchases spend at most the safe balance. Pool fee 30 bps (headline) or 5 bps.
- Check intervals: 0.3 s (one Monad block, 301 ms measured), 1 s, 12 s, 1 minute, 1 hour, 1 day.
  Minute and longer: checks at the opening point and at UTC multiples of the interval on the 1-minute
  closes. Below one minute (tick windows only): checks at multiples of the interval since the epoch,
  priced at the last trade at or before the check time.
- Decision and execution use the price at the check. No TWAP lag, no price impact, no slippage, no
  delay. Value, drawdown and floor breaches are measured at every data point, not only at checks.
- After the cushion is gone the position holds the safe asset for the rest of the window (no
  re-deposit, no `lockGains`).
- Buy and hold and constant mix pay the same entry fee as the run beside them. Rebalances and
  turnover include the initial entry.
- Gap table: worst `1 - P(t + D) / P(t)` over every start at the data's own resolution, with
  `mMax = 1 / ((1 + 0.05) * (r + f * (1 - r)))`. r is shown rounded up, mMax rounded down.
- Past data says nothing certain about the future.
