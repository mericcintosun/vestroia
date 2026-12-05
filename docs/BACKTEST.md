# Backtest

What the rule would have done on real MON/USDT prices. Everything here is read from
`analysis/results/summary.json`; the full report with every run is `analysis/results/backtest.md`.
Regenerate both with `pnpm backtest`.

## Data

Bybit spot MONUSDT, downloaded from the exchange's public API (`analysis/data/SOURCES.md`):

- 541,020 one-minute candles, 2025-11-24 15:00 UTC to 2026-12-05 07:59 UTC, with no gaps;
- 211,373 trade ticks with millisecond timestamps for 2026-11-23 to 2026-11-25, the three days
  around the largest one-day fall in the data.

## Method

A deposit of 100 in the safe asset with a floor of 90. The simulation applies the rule of
`CppiMath.plan` (band 5% of the target exposure) at a fixed check interval and charges the pool fee
of 0.30% on every trade, the entry included. Value and floor breaches are measured at every data
point, not only at checks. "Hold" is the same 100 swapped into MON at the opening price, paying the
same entry fee.

The simulation trades at the price seen at the check: it has no TWAP lag, no price impact and no
delay between decision and trade. The on-chain system has all three, which is why the same scenario
is also replayed on chain (`docs/STATUS.md`).

## Results with one-minute checks

Final value, with the lowest value reached in brackets. Start 100, floor 90.

| Period | MON price | Hold | 2x | 3x | 4x | 5x |
| --- | --- | --- | --- | --- | --- | --- |
| Crash, 2026-11-12 to 11-26 | -33.61% | 66.19 | 93.88 (92.69) | 92.09 (91.24) | 90.88 (90.47) | 90.33 (90.17) |
| Eight hours of 2026-11-24 | -26.96% | 72.82 | 95.19 (95.18) | 93.67 (93.66) | 92.56 (92.55) | 91.74 (91.73) |
| Two days, 2026-11-23 to 11-25 | -24.44% | 75.33 | 95.40 (95.01) | 93.76 (93.38) | 92.47 (92.14) | 91.56 (91.32) |
| Sideways, 2026-01-30 to 02-13 | +1.13% | 100.82 | 99.10 (95.27) | 96.68 (93.26) | 94.43 (91.84) | 92.36 (90.85) |
| Rally, 2026-03-28 to 04-11 | +64.62% | 164.13 | 114.87 (99.42) | 123.77 (99.12) | 132.99 (98.67) | 141.31 (98.28) |
| Whole history, 2025-11-24 to 2026-12-05 | -68.61% | 31.30 | 90.16 (90.12) | 90.00 (90.00) | 90.00 (90.00) | 90.00 (90.00) |

How to read it:

- **Falls.** In the three falling periods, holding MON lost 25% to 34%. Every multiplier up to 5x
  ended above 90 and never went below it at one-minute checks.
- **The price of protection.** In the sideways period the rule buys after rises and sells after
  falls: 4x ended at 94.43 while holding ended at 100.82. In the rally 4x kept about half of the
  gain (132.99 against 164.13).
- **The whole history** is a fall of 68.61%. Every position's cushion was used up; from then on the
  position sits in the safe asset at its floor. Holding ended at 31.30.

## Why the check interval matters

The largest fall of the price over a span, in the tick data of 2026-11-23 to 2026-11-25:

| Span | Worst fall | Largest multiplier that survives it |
| --- | --- | --- |
| 0.3 s (one Monad block) | 1.64% | 49.2 |
| 1 s | 2.28% | 37.1 |
| 12 s (one Ethereum block) | 4.05% | 21.9 |
| 1 minute | 4.44% | 20.1 |
| 1 hour | 18.19% | 5.1 |
| 1 day | 27.36% | 3.4 |

The last column is `1 / ((1 + band) * (r + fee * (1 - r)))` for the pool fee of 0.30%: the
multiplier whose floor survives that single fall. It is a single-fall figure; the bound along a
path of several falls is lower (`docs/architecture.md`).

The same thing measured directly, on the two-day window, final value by check interval:

| Check interval | 4x | 5x | 8x | 10x |
| --- | --- | --- | --- | --- |
| 0.3 s | 92.43 | 91.48 | 90.19 | 90.03 |
| 12 s | 92.44 | 91.48 | 90.21 | 90.04 |
| 1 minute | 92.47 | 91.56 | 90.25 | 90.06 |
| 1 hour | 91.67 | 90.46 | 88.61 (went below the floor) | 88.47 (went below the floor) |
| 1 day | 91.87 | 90.56 (went below the floor) | 88.36 (went below the floor) | 88.33 (went below the floor) |

Checked every hour, 8x and 10x went below their floor; checked every day, 5x did too. Checked every
block they did not. A rule like this needs someone to look at every position every few hundred
milliseconds and to be able to afford a trade whenever one is due.

## Limits

- These are single paths of one token. Two of the windows were chosen because they were the worst
  and the best in the data. The results are measurements of those paths, not estimates of what
  will happen.
- The vault allows multipliers up to 6x; 8x and 10x appear here only to show where the rule stops
  holding.
