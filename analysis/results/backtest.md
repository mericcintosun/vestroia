# Backtest of the Vestroia CPPI rule on real MON/USDT prices

Generated 2026-12-05T08:24:36Z. Deposit 100 in the safe asset, floor 90. Multipliers 2, 3, 4, 5, 8, 10; band 200, 500 and 1000 bps of the target exposure (headline 500); pool fee 30 and 5 bps (headline 30).

## Method and limits

- Rule: `contracts/src/libraries/CppiMath.sol` `plan`, in floating point. Target exposure E* = min(m * cushion, value). Trade when |E - E*| * 10000 >= bandBps * E*; sell everything when E* is zero and E is positive. Sales convert the excess to risk units (capped at the balance); purchases spend min(shortfall, safe balance). The pool fee is charged on the traded value.
- Data: Bybit spot MONUSDT. 1-minute candle closes, 2025-11-24T15:00:00Z to 2026-12-05T07:59:00Z, 541020 candles. Trade ticks (millisecond timestamps, 211373 trades) for 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z. See data/SOURCES.md.
- Check intervals: 0.3 s (one Monad block, measured at 301 ms), 1 s, 12 s (one Ethereum block), 1 minute, 1 hour, 1 day. Intervals of 1 minute and longer use the 1-minute closes: a check happens at the opening point and at every point whose UTC time is a multiple of the interval. Intervals below 1 minute exist only on the tick window (2026-11-23 to 2026-11-25) and use the trade ticks: a check happens at the opening tick and at every multiple of the interval since the epoch, and the price at a check is the last trade at or before that time.
- Execution: the decision and the trade both happen at the price seen at the check. There is no TWAP lag, no pool price impact, no slippage and no delay between decision and trade. The on-chain system has a roughly 10-block average price and a constant-product pool; each of these makes real results differ from the numbers here.
- Value, drawdown and floor breaches are measured at every price point of the data (every candle, or every tick on the tick windows), not only at checks. A candle's close is labelled with the candle's start time.
- After the cushion is gone the position holds the safe asset for the rest of the window (no re-deposit, no `lockGains`). Cash-locked is the share of the window with zero exposure.
- Buy and hold and constant mix pay the same entry fee as the run beside them. Rebalances and turnover include the initial entry. Intervals longer than a window mean the position is checked only at its opening point (a 1-day interval in a 4-hour window never rebalances after entry).
- Past data says nothing certain about the future. The windows are single paths of one token, two of them selected because they were the worst or best in the data; the results are measurements of those paths, not estimates of what will happen.

Window search: 8673 candidate 14-day windows (start on a whole UTC hour, start >= 2025-11-25T00:00:00Z); 1743 of them have an absolute return below 5%.

## Gap table: the worst price fall over a span

Worst value of 1 - P(t + D) / P(t) over every start t at the data's own resolution. mMax = 1 / ((1 + band) * (r + f * (1 - r))) with band = 0.05 and f the pool fee: the largest multiplier whose floor survives that single fall for a position that was inside its band before it (the second term is the fee on selling what is left). r is rounded up to two decimals and mMax is rounded down to one decimal.

| Span D | Data | Worst fall r | Start of the span (UTC) | mMax at fee 30 bps | mMax at fee 5 bps |
| --- | --- | --- | --- | --- | --- |
| 0.3 s | ticks 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z | 1.64% | 2026-11-24T14:21:16.158Z | 49.2 | 56.4 |
| 1 s | ticks 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z | 2.28% | 2026-11-24T14:21:15.758Z | 37.1 | 41.0 |
| 12 s | ticks 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z | 4.05% | 2026-11-24T14:15:28.698Z | 21.9 | 23.2 |
| 1 minute | ticks 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z | 4.44% | 2026-11-24T14:14:43.118Z | 20.1 | 21.2 |
| 1 hour | ticks 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z | 18.19% | 2026-11-24T13:48:09.819Z | 5.1 | 5.2 |
| 1 day | ticks 2026-11-23T00:00:00.656Z to 2026-11-25T23:59:23.882Z | 27.36% | 2026-11-24T06:20:40.226Z | 3.4 | 3.4 |
| 1 minute | 1m closes 2025-11-24T15:00:00Z to 2026-12-05T07:59:00Z | 5.74% | 2025-11-30T05:34:00.000Z | 15.8 | 16.4 |
| 1 hour | 1m closes 2025-11-24T15:00:00Z to 2026-12-05T07:59:00Z | 17.98% | 2026-11-24T13:56:00.000Z | 5.2 | 5.2 |
| 1 day | 1m closes 2025-11-24T15:00:00Z to 2026-12-05T07:59:00Z | 27.36% | 2025-11-29T05:35:00.000Z | 3.4 | 3.4 |

## Window: crash

- Bounds: 2026-11-12T00:00:00Z to 2026-11-26T00:00:00Z (end exclusive), unix 1794441600 to 1795651200.
- Rule: fixed: 2026-11-12 00:00 to 2026-11-26 00:00 UTC, the run-up to and aftermath of the 2026-11-24 token unlock.
- Points: 20160 one-minute closes; opening close 0.01669, last close 0.01108.
- Realised volatility of 1-minute log returns: 0.2256% per minute, 8.56% per day, 164% annualised.

### What this shows

MON went from 0.01669 to 0.01108 (-33.61%), realised volatility 8.56% per day (164% annualised). Buy and hold ended at 66.19 (-33.81%), lowest value 54.48, maximum drawdown 48.62%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 92.09 (-7.91%), lowest 91.24, 117 rebalances, fees 0.33; 4x ended at 90.88 (-9.12%), lowest 90.47, 261 rebalances, fees 0.70; 5x ended at 90.33 (-9.67%), lowest 90.17, 422 rebalances, fees 1.12; 8x ended at 90.00 (-10.00%), lowest 90.00, 1127 rebalances, fees 2.68; 10x ended at 90.00 (-10.00%), lowest 90.00, 1545 rebalances, fees 3.16. Value fell below the floor of 90.00 in 5 of 18 runs at band 500 bps and fee 30 bps (by multiplier: 2x: 0 of 3, 3x: 0 of 3, 4x: 0 of 3, 5x: 1 of 3, 8x: 2 of 3, 10x: 2 of 3). The lowest value was 86.26 (0.958 of the floor) at 10x, 1 day checks. Largest fall over one check interval inside the window (rolling start): 4.06% over 1 minute, 17.97% over 1 hour, 27.02% over 1 day. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 89.97 (8x, 1 day) to 93.94 (2x, 1 day). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: -0.01 to 0.14. 4 of 18 runs spent time with zero exposure (up to 9.8% of the window, 8x, 1 hour); after the cushion is gone the position stays in the safe asset.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 93.94 | -6.06% | 92.67 | 1.030 | no | 8.44% | 7 | 0.27 | 0.08 | 3.94 | 0.0% |
| CPPI | 3x | 500 | 1 day | 92.03 | -7.97% | 91.09 | 1.012 | no | 10.53% | 10 | 0.52 | 0.16 | 2.03 | 0.0% |
| CPPI | 4x | 500 | 1 day | 90.79 | -9.21% | 90.27 | 1.003 | no | 11.85% | 13 | 0.85 | 0.25 | 0.79 | 0.0% |
| CPPI | 5x | 500 | 1 day | 90.15 | -9.85% | 89.95 | 0.999 | yes | 12.68% | 14 | 1.15 | 0.35 | 0.15 | 0.0% |
| CPPI | 8x | 500 | 1 day | 89.97 | -10.03% | 88.79 | 0.987 | yes | 15.30% | 14 | 2.00 | 0.60 | 0.00 | 7.1% |
| CPPI | 10x | 500 | 1 day | 90.00 | -10.00% | 86.26 | 0.958 | yes | 18.65% | 12 | 1.93 | 0.58 | 0.00 | 7.1% |
| CPPI | 2x | 500 | 1 hour | 93.72 | -6.28% | 92.58 | 1.029 | no | 8.53% | 23 | 0.38 | 0.11 | 3.72 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 91.79 | -8.21% | 91.05 | 1.012 | no | 10.55% | 61 | 0.96 | 0.29 | 1.79 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 90.66 | -9.34% | 90.33 | 1.004 | no | 11.67% | 91 | 1.61 | 0.48 | 0.66 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.11 | -9.89% | 90.05 | 1.001 | no | 12.42% | 124 | 2.34 | 0.70 | 0.11 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 89.98 | -10.02% | 89.98 | 1.000 | yes | 13.67% | 164 | 4.39 | 1.32 | 0.00 | 9.8% |
| CPPI | 10x | 500 | 1 hour | 89.99 | -10.01% | 89.99 | 1.000 | yes | 14.44% | 185 | 4.62 | 1.39 | 0.00 | 9.8% |
| CPPI | 2x | 500 | 1 minute | 93.88 | -6.12% | 92.69 | 1.030 | no | 8.41% | 39 | 0.43 | 0.13 | 3.88 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 92.09 | -7.91% | 91.24 | 1.014 | no | 10.38% | 117 | 1.09 | 0.33 | 2.09 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 90.88 | -9.12% | 90.47 | 1.005 | no | 11.54% | 261 | 2.34 | 0.70 | 0.88 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 90.33 | -9.67% | 90.17 | 1.002 | no | 12.11% | 422 | 3.74 | 1.12 | 0.33 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 12.44% | 1127 | 8.92 | 2.68 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 13.37% | 1545 | 10.52 | 3.16 | 0.00 | 0.0% |
| Buy and hold | - | - | - | 66.19 | -33.81% | 54.48 | 0.605 | yes | 48.62% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 93.24 | -6.76% | 90.90 | 1.010 | no | 10.19% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 89.86 | -10.14% | 86.34 | 0.959 | yes | 15.19% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 86.48 | -13.52% | 81.79 | 0.909 | yes | 20.14% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 83.09 | -16.91% | 77.24 | 0.858 | yes | 25.02% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 72.95 | -27.05% | 63.58 | 0.706 | yes | 39.34% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 66.19 | -33.81% | 54.48 | 0.605 | yes | 48.62% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 93.97 | -6.03% | 92.69 | 1.030 | no | 8.47% | 7 | 0.27 | 0.01 | 3.97 | 0.0% |
| CPPI | 3x | 500 | 1 day | 92.08 | -7.92% | 91.11 | 1.012 | no | 10.58% | 10 | 0.52 | 0.03 | 2.08 | 0.0% |
| CPPI | 4x | 500 | 1 day | 90.84 | -9.16% | 90.29 | 1.003 | no | 11.93% | 13 | 0.85 | 0.04 | 0.84 | 0.0% |
| CPPI | 5x | 500 | 1 day | 90.18 | -9.82% | 89.95 | 0.999 | yes | 12.79% | 14 | 1.17 | 0.06 | 0.18 | 0.0% |
| CPPI | 8x | 500 | 1 day | 89.96 | -10.04% | 88.82 | 0.987 | yes | 15.44% | 14 | 2.03 | 0.10 | 0.00 | 7.1% |
| CPPI | 10x | 500 | 1 day | 89.99 | -10.01% | 86.48 | 0.961 | yes | 18.65% | 12 | 1.98 | 0.10 | 0.00 | 7.1% |
| CPPI | 2x | 500 | 1 hour | 93.76 | -6.24% | 92.61 | 1.029 | no | 8.54% | 23 | 0.38 | 0.02 | 3.76 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 91.88 | -8.12% | 91.10 | 1.012 | no | 10.62% | 59 | 0.94 | 0.05 | 1.88 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 90.72 | -9.28% | 90.36 | 1.004 | no | 11.76% | 92 | 1.70 | 0.08 | 0.72 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.15 | -9.85% | 90.06 | 1.001 | no | 12.62% | 121 | 2.43 | 0.12 | 0.15 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 89.96 | -10.04% | 89.96 | 1.000 | yes | 14.20% | 156 | 4.45 | 0.22 | 0.00 | 9.8% |
| CPPI | 10x | 500 | 1 hour | 89.99 | -10.01% | 89.99 | 1.000 | yes | 14.92% | 183 | 4.90 | 0.25 | 0.00 | 9.8% |
| CPPI | 2x | 500 | 1 minute | 93.91 | -6.09% | 92.70 | 1.030 | no | 8.46% | 43 | 0.46 | 0.02 | 3.91 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 92.17 | -7.83% | 91.28 | 1.014 | no | 10.43% | 125 | 1.19 | 0.06 | 2.17 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 91.02 | -8.98% | 90.53 | 1.006 | no | 11.65% | 268 | 2.55 | 0.13 | 1.02 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 90.45 | -9.55% | 90.22 | 1.002 | no | 12.35% | 430 | 4.11 | 0.21 | 0.45 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.02 | -9.98% | 90.01 | 1.000 | no | 13.73% | 1092 | 10.39 | 0.52 | 0.02 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 14.72% | 1520 | 12.21 | 0.61 | 0.00 | 0.0% |
| Buy and hold | - | - | - | 66.35 | -33.65% | 54.62 | 0.607 | yes | 48.62% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 93.27 | -6.73% | 90.92 | 1.010 | no | 10.21% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 89.91 | -10.09% | 86.38 | 0.960 | yes | 15.22% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 86.54 | -13.46% | 81.85 | 0.909 | yes | 20.16% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 83.18 | -16.82% | 77.31 | 0.859 | yes | 25.05% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 73.08 | -26.92% | 63.69 | 0.708 | yes | 39.36% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 66.35 | -33.65% | 54.62 | 0.607 | yes | 48.62% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 1 day | 93.91 | -6.09% | 92.65 | 1.029 | no | 8.45% | 13 | 0.30 | 0.09 | 3.91 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 93.70 | -6.30% | 92.47 | 1.027 | no | 8.63% | 5 | 0.27 | 0.08 | 3.70 | 0.0% |
| CPPI | 3x | 200 | 1 day | 91.98 | -8.02% | 91.06 | 1.012 | no | 10.56% | 14 | 0.57 | 0.17 | 1.98 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 92.03 | -7.97% | 91.09 | 1.012 | no | 10.53% | 7 | 0.47 | 0.14 | 2.03 | 0.0% |
| CPPI | 4x | 200 | 1 day | 90.78 | -9.22% | 90.27 | 1.003 | no | 11.86% | 14 | 0.86 | 0.26 | 0.78 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 90.84 | -9.16% | 90.29 | 1.003 | no | 11.84% | 8 | 0.69 | 0.21 | 0.84 | 0.0% |
| CPPI | 5x | 200 | 1 day | 90.15 | -9.85% | 89.95 | 0.999 | yes | 12.68% | 14 | 1.15 | 0.35 | 0.15 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 90.17 | -9.83% | 89.95 | 0.999 | yes | 12.69% | 10 | 1.04 | 0.31 | 0.17 | 0.0% |
| CPPI | 8x | 200 | 1 day | 89.97 | -10.03% | 88.79 | 0.987 | yes | 15.30% | 14 | 2.00 | 0.60 | 0.00 | 7.1% |
| CPPI | 8x | 1000 | 1 day | 89.96 | -10.04% | 88.79 | 0.987 | yes | 15.30% | 12 | 1.96 | 0.59 | 0.00 | 7.1% |
| CPPI | 10x | 200 | 1 day | 90.00 | -10.00% | 86.26 | 0.958 | yes | 18.65% | 12 | 1.93 | 0.58 | 0.00 | 7.1% |
| CPPI | 10x | 1000 | 1 day | 90.00 | -10.00% | 86.26 | 0.958 | yes | 18.65% | 12 | 1.93 | 0.58 | 0.00 | 7.1% |
| CPPI | 2x | 200 | 1 hour | 93.79 | -6.21% | 92.60 | 1.029 | no | 8.48% | 72 | 0.50 | 0.15 | 3.79 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 93.70 | -6.30% | 92.52 | 1.028 | no | 8.58% | 8 | 0.30 | 0.09 | 3.70 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 91.80 | -8.20% | 91.06 | 1.012 | no | 10.53% | 151 | 1.29 | 0.39 | 1.80 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 91.81 | -8.19% | 91.07 | 1.012 | no | 10.55% | 23 | 0.66 | 0.20 | 1.81 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 90.67 | -9.33% | 90.34 | 1.004 | no | 11.69% | 190 | 2.05 | 0.62 | 0.67 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 90.63 | -9.37% | 90.32 | 1.004 | no | 11.85% | 44 | 1.24 | 0.37 | 0.63 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 90.15 | -9.85% | 90.07 | 1.001 | no | 12.41% | 229 | 2.84 | 0.85 | 0.15 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 90.12 | -9.88% | 90.05 | 1.001 | no | 12.47% | 57 | 1.67 | 0.50 | 0.12 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 89.98 | -10.02% | 89.98 | 1.000 | yes | 13.70% | 242 | 4.77 | 1.43 | 0.00 | 9.8% |
| CPPI | 8x | 1000 | 1 hour | 89.96 | -10.04% | 89.96 | 1.000 | yes | 13.50% | 88 | 3.43 | 1.03 | 0.00 | 9.8% |
| CPPI | 10x | 200 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | yes | 14.35% | 248 | 5.02 | 1.51 | 0.00 | 9.8% |
| CPPI | 10x | 1000 | 1 hour | 89.99 | -10.01% | 89.99 | 1.000 | yes | 14.54% | 113 | 4.02 | 1.21 | 0.00 | 9.8% |
| CPPI | 2x | 200 | 1 minute | 93.86 | -6.14% | 92.69 | 1.030 | no | 8.39% | 194 | 0.70 | 0.21 | 3.86 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 93.86 | -6.14% | 92.72 | 1.030 | no | 8.39% | 13 | 0.32 | 0.10 | 3.86 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 91.85 | -8.15% | 91.14 | 1.013 | no | 10.34% | 650 | 2.40 | 0.72 | 1.85 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 92.04 | -7.96% | 91.20 | 1.013 | no | 10.42% | 39 | 0.81 | 0.24 | 2.04 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 90.70 | -9.30% | 90.40 | 1.004 | no | 11.36% | 1237 | 4.74 | 1.42 | 0.70 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 90.93 | -9.07% | 90.49 | 1.005 | no | 11.70% | 78 | 1.43 | 0.43 | 0.93 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 90.21 | -9.79% | 90.12 | 1.001 | no | 11.85% | 1876 | 7.33 | 2.20 | 0.21 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 90.35 | -9.65% | 90.18 | 1.002 | no | 12.44% | 133 | 2.23 | 0.67 | 0.35 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 11.79% | 3944 | 14.22 | 4.27 | 0.00 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 90.01 | -9.99% | 90.00 | 1.000 | no | 13.39% | 340 | 5.15 | 1.54 | 0.01 | 0.0% |
| CPPI | 10x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 11.45% | 5176 | 17.21 | 5.16 | 0.00 | 0.0% |
| CPPI | 10x | 1000 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 13.92% | 497 | 6.36 | 1.91 | 0.00 | 0.0% |
| Buy and hold | - | - | - | 66.19 | -33.81% | 54.48 | 0.605 | yes | 48.62% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 93.24 | -6.76% | 90.90 | 1.010 | no | 10.19% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 89.86 | -10.14% | 86.34 | 0.959 | yes | 15.19% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 86.48 | -13.52% | 81.79 | 0.909 | yes | 20.14% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 83.09 | -16.91% | 77.24 | 0.858 | yes | 25.02% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 72.95 | -27.05% | 63.58 | 0.706 | yes | 39.34% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 66.19 | -33.81% | 54.48 | 0.605 | yes | 48.62% | 0 | 0.00 | - | - | - |

## Window: unlock-day

- Bounds: 2026-11-23T00:00:00Z to 2026-11-25T00:00:00Z (end exclusive), unix 1795392000 to 1795564800.
- Rule: fixed: 2026-11-23 00:00 to 2026-11-25 00:00 UTC.
- Points: 2880 one-minute closes, 131803 trade ticks; opening close 0.01252, last close 0.00946.
- Realised volatility of 1-minute log returns: 0.3400% per minute, 12.90% per day, 246% annualised.

### What this shows

MON went from 0.01252 to 0.00946 (-24.44%), realised volatility 12.90% per day (246% annualised). Buy and hold ended at 75.33 (-24.67%), lowest value 72.47, maximum drawdown 34.34%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 93.76 (-6.24%), lowest 93.38, 39 rebalances, fees 0.24; 4x ended at 92.47 (-7.53%), lowest 92.14, 76 rebalances, fees 0.52; 5x ended at 91.56 (-8.44%), lowest 91.32, 119 rebalances, fees 0.88; 8x ended at 90.25 (-9.75%), lowest 90.19, 278 rebalances, fees 2.26; 10x ended at 90.06 (-9.94%), lowest 90.04, 386 rebalances, fees 3.00. Value fell below the floor of 90.00 in 5 of 36 runs at band 500 bps and fee 30 bps (by multiplier: 2x: 0 of 6, 3x: 0 of 6, 4x: 0 of 6, 5x: 1 of 6, 8x: 2 of 6, 10x: 2 of 6). The lowest value was 87.54 (0.973 of the floor) at 8x, 1 day checks. Largest fall over one check interval inside the window (rolling start): 1.64% over 0.3 s, 2.27% over 1 s, 4.05% over 12 s, 4.06% over 1 minute, 17.97% over 1 hour, 21.92% over 1 day. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 88.33 (10x, 1 day) to 95.44 (2x, 0.3 s). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: -0.56 to 0.26. 2 of 36 runs spent time with zero exposure (up to 18.7% of the window, 8x, 1 hour); after the cushion is gone the position stays in the safe asset.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 0.3 s | 95.44 | -4.56% | 95.03 | 1.056 | no | 6.76% | 16 | 0.33 | 0.10 | 5.44 | 0.0% |
| CPPI | 3x | 500 | 0.3 s | 93.74 | -6.26% | 93.34 | 1.037 | no | 9.03% | 56 | 0.94 | 0.28 | 3.74 | 0.0% |
| CPPI | 4x | 500 | 0.3 s | 92.43 | -7.57% | 92.09 | 1.023 | no | 10.73% | 113 | 2.00 | 0.60 | 2.43 | 0.0% |
| CPPI | 5x | 500 | 0.3 s | 91.48 | -8.52% | 91.23 | 1.014 | no | 11.51% | 191 | 3.46 | 1.04 | 1.48 | 0.0% |
| CPPI | 8x | 500 | 0.3 s | 90.19 | -9.81% | 90.15 | 1.002 | no | 10.83% | 530 | 9.45 | 2.84 | 0.19 | 0.0% |
| CPPI | 10x | 500 | 0.3 s | 90.03 | -9.97% | 90.02 | 1.000 | no | 10.59% | 804 | 12.70 | 3.81 | 0.03 | 0.0% |
| CPPI | 2x | 500 | 1 s | 95.43 | -4.57% | 95.03 | 1.056 | no | 6.76% | 16 | 0.33 | 0.10 | 5.43 | 0.0% |
| CPPI | 3x | 500 | 1 s | 93.79 | -6.21% | 93.38 | 1.038 | no | 9.06% | 49 | 0.88 | 0.26 | 3.79 | 0.0% |
| CPPI | 4x | 500 | 1 s | 92.46 | -7.54% | 92.12 | 1.024 | no | 10.71% | 105 | 1.92 | 0.58 | 2.46 | 0.0% |
| CPPI | 5x | 500 | 1 s | 91.47 | -8.53% | 91.23 | 1.014 | no | 11.51% | 193 | 3.49 | 1.05 | 1.47 | 0.0% |
| CPPI | 8x | 500 | 1 s | 90.20 | -9.80% | 90.16 | 1.002 | no | 10.94% | 506 | 9.22 | 2.77 | 0.20 | 0.0% |
| CPPI | 10x | 500 | 1 s | 90.03 | -9.97% | 90.02 | 1.000 | no | 10.09% | 789 | 12.40 | 3.72 | 0.03 | 0.0% |
| CPPI | 2x | 500 | 12 s | 95.33 | -4.67% | 94.94 | 1.055 | no | 6.85% | 21 | 0.37 | 0.11 | 5.33 | 0.0% |
| CPPI | 3x | 500 | 12 s | 93.77 | -6.23% | 93.36 | 1.037 | no | 9.04% | 49 | 0.87 | 0.26 | 3.77 | 0.0% |
| CPPI | 4x | 500 | 12 s | 92.44 | -7.56% | 92.10 | 1.023 | no | 10.82% | 95 | 1.78 | 0.53 | 2.44 | 0.0% |
| CPPI | 5x | 500 | 12 s | 91.48 | -8.52% | 91.24 | 1.014 | no | 11.56% | 154 | 3.27 | 0.98 | 1.48 | 0.0% |
| CPPI | 8x | 500 | 12 s | 90.21 | -9.79% | 90.16 | 1.002 | no | 10.92% | 398 | 8.52 | 2.56 | 0.21 | 0.0% |
| CPPI | 10x | 500 | 12 s | 90.04 | -9.96% | 90.03 | 1.000 | no | 10.26% | 564 | 11.60 | 3.48 | 0.04 | 0.0% |
| CPPI | 2x | 500 | 1 day | 95.36 | -4.64% | 94.86 | 1.054 | no | 6.71% | 2 | 0.22 | 0.06 | 5.36 | 0.0% |
| CPPI | 3x | 500 | 1 day | 93.47 | -6.53% | 92.80 | 1.031 | no | 9.04% | 2 | 0.35 | 0.10 | 3.47 | 0.0% |
| CPPI | 4x | 500 | 1 day | 91.87 | -8.13% | 91.07 | 1.012 | no | 10.75% | 2 | 0.50 | 0.15 | 1.87 | 0.0% |
| CPPI | 5x | 500 | 1 day | 90.56 | -9.44% | 89.68 | 0.996 | yes | 11.90% | 2 | 0.66 | 0.20 | 0.56 | 0.0% |
| CPPI | 8x | 500 | 1 day | 88.36 | -11.64% | 87.54 | 0.973 | yes | 14.91% | 2 | 1.26 | 0.38 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 day | 88.33 | -11.67% | 87.80 | 0.976 | yes | 15.25% | 2 | 1.74 | 0.52 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 95.25 | -4.75% | 94.87 | 1.054 | no | 6.93% | 8 | 0.30 | 0.09 | 5.25 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 93.29 | -6.71% | 92.94 | 1.033 | no | 9.39% | 20 | 0.70 | 0.21 | 3.29 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 91.67 | -8.33% | 91.43 | 1.016 | no | 11.42% | 24 | 1.21 | 0.36 | 1.67 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.46 | -9.54% | 90.38 | 1.004 | no | 12.60% | 28 | 1.79 | 0.54 | 0.46 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 88.61 | -11.39% | 88.61 | 0.985 | yes | 13.96% | 28 | 3.53 | 1.06 | 0.00 | 18.7% |
| CPPI | 10x | 500 | 1 hour | 88.47 | -11.53% | 88.47 | 0.983 | yes | 12.99% | 30 | 4.33 | 1.30 | 0.00 | 18.7% |
| CPPI | 2x | 500 | 1 minute | 95.40 | -4.60% | 95.01 | 1.056 | no | 6.71% | 15 | 0.34 | 0.10 | 5.40 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 93.76 | -6.24% | 93.38 | 1.038 | no | 9.02% | 39 | 0.80 | 0.24 | 3.76 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 92.47 | -7.53% | 92.14 | 1.024 | no | 10.52% | 76 | 1.73 | 0.52 | 2.47 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 91.56 | -8.44% | 91.32 | 1.015 | no | 11.47% | 119 | 2.92 | 0.88 | 1.56 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.25 | -9.75% | 90.19 | 1.002 | no | 10.48% | 278 | 7.52 | 2.26 | 0.25 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.06 | -9.94% | 90.04 | 1.000 | no | 9.69% | 386 | 9.99 | 3.00 | 0.06 | 0.0% |
| Buy and hold | - | - | - | 75.33 | -24.67% | 72.47 | 0.805 | yes | 34.34% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 95.07 | -4.93% | 94.49 | 1.050 | no | 7.43% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 92.60 | -7.40% | 91.74 | 1.019 | no | 11.03% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 90.13 | -9.87% | 88.99 | 0.989 | yes | 14.56% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 87.67 | -12.33% | 86.23 | 0.958 | yes | 18.02% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 80.27 | -19.73% | 77.97 | 0.866 | yes | 28.00% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 75.33 | -24.67% | 72.47 | 0.805 | yes | 34.34% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 0.3 s | 95.49 | -4.51% | 95.08 | 1.056 | no | 6.79% | 16 | 0.33 | 0.02 | 5.49 | 0.0% |
| CPPI | 3x | 500 | 0.3 s | 93.83 | -6.17% | 93.42 | 1.038 | no | 9.20% | 58 | 0.96 | 0.05 | 3.83 | 0.0% |
| CPPI | 4x | 500 | 0.3 s | 92.61 | -7.39% | 92.25 | 1.025 | no | 10.94% | 112 | 2.07 | 0.10 | 2.61 | 0.0% |
| CPPI | 5x | 500 | 0.3 s | 91.68 | -8.32% | 91.40 | 1.016 | no | 12.06% | 198 | 3.80 | 0.19 | 1.68 | 0.0% |
| CPPI | 8x | 500 | 0.3 s | 90.38 | -9.62% | 90.29 | 1.003 | no | 13.40% | 500 | 10.11 | 0.51 | 0.38 | 0.0% |
| CPPI | 10x | 500 | 0.3 s | 90.11 | -9.89% | 90.08 | 1.001 | no | 12.66% | 760 | 14.53 | 0.73 | 0.11 | 0.0% |
| CPPI | 2x | 500 | 1 s | 95.48 | -4.52% | 95.08 | 1.056 | no | 6.79% | 16 | 0.33 | 0.02 | 5.48 | 0.0% |
| CPPI | 3x | 500 | 1 s | 93.85 | -6.15% | 93.44 | 1.038 | no | 9.15% | 53 | 0.93 | 0.05 | 3.85 | 0.0% |
| CPPI | 4x | 500 | 1 s | 92.62 | -7.38% | 92.26 | 1.025 | no | 10.97% | 107 | 1.98 | 0.10 | 2.62 | 0.0% |
| CPPI | 5x | 500 | 1 s | 91.69 | -8.31% | 91.41 | 1.016 | no | 12.15% | 190 | 3.70 | 0.19 | 1.69 | 0.0% |
| CPPI | 8x | 500 | 1 s | 90.38 | -9.62% | 90.30 | 1.003 | no | 13.22% | 469 | 9.86 | 0.49 | 0.38 | 0.0% |
| CPPI | 10x | 500 | 1 s | 90.12 | -9.88% | 90.09 | 1.001 | no | 12.71% | 706 | 14.38 | 0.72 | 0.12 | 0.0% |
| CPPI | 2x | 500 | 12 s | 95.44 | -4.56% | 95.03 | 1.056 | no | 6.83% | 18 | 0.35 | 0.02 | 5.44 | 0.0% |
| CPPI | 3x | 500 | 12 s | 93.88 | -6.12% | 93.46 | 1.038 | no | 9.17% | 47 | 0.86 | 0.04 | 3.88 | 0.0% |
| CPPI | 4x | 500 | 12 s | 92.60 | -7.40% | 92.24 | 1.025 | no | 11.07% | 96 | 1.85 | 0.09 | 2.60 | 0.0% |
| CPPI | 5x | 500 | 12 s | 91.74 | -8.26% | 91.44 | 1.016 | no | 12.13% | 148 | 3.33 | 0.17 | 1.74 | 0.0% |
| CPPI | 8x | 500 | 12 s | 90.37 | -9.63% | 90.29 | 1.003 | no | 13.11% | 383 | 9.39 | 0.47 | 0.37 | 0.0% |
| CPPI | 10x | 500 | 12 s | 90.13 | -9.87% | 90.09 | 1.001 | no | 12.73% | 518 | 12.89 | 0.64 | 0.13 | 0.0% |
| CPPI | 2x | 500 | 1 day | 95.39 | -4.61% | 94.89 | 1.054 | no | 6.74% | 2 | 0.22 | 0.01 | 5.39 | 0.0% |
| CPPI | 3x | 500 | 1 day | 93.51 | -6.49% | 92.84 | 1.032 | no | 9.12% | 2 | 0.35 | 0.02 | 3.51 | 0.0% |
| CPPI | 4x | 500 | 1 day | 91.92 | -8.08% | 91.11 | 1.012 | no | 10.88% | 2 | 0.50 | 0.02 | 1.92 | 0.0% |
| CPPI | 5x | 500 | 1 day | 90.61 | -9.39% | 89.72 | 0.997 | yes | 12.04% | 2 | 0.66 | 0.03 | 0.61 | 0.0% |
| CPPI | 8x | 500 | 1 day | 88.39 | -11.61% | 87.53 | 0.973 | yes | 15.09% | 2 | 1.25 | 0.06 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 day | 88.34 | -11.66% | 87.73 | 0.975 | yes | 15.53% | 2 | 1.72 | 0.09 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 95.30 | -4.70% | 94.92 | 1.055 | no | 6.95% | 8 | 0.30 | 0.02 | 5.30 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 93.37 | -6.63% | 93.01 | 1.033 | no | 9.48% | 20 | 0.70 | 0.04 | 3.37 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 91.75 | -8.25% | 91.50 | 1.017 | no | 11.57% | 23 | 1.22 | 0.06 | 1.75 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.54 | -9.46% | 90.44 | 1.005 | no | 12.96% | 26 | 1.82 | 0.09 | 0.54 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 88.52 | -11.48% | 88.52 | 0.984 | yes | 15.13% | 25 | 3.53 | 0.18 | 0.00 | 18.7% |
| CPPI | 10x | 500 | 1 hour | 87.91 | -12.09% | 87.91 | 0.977 | yes | 14.90% | 32 | 4.45 | 0.22 | 0.00 | 18.7% |
| CPPI | 2x | 500 | 1 minute | 95.44 | -4.56% | 95.06 | 1.056 | no | 6.73% | 15 | 0.34 | 0.02 | 5.44 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 93.84 | -6.16% | 93.45 | 1.038 | no | 9.12% | 41 | 0.83 | 0.04 | 3.84 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 92.57 | -7.43% | 92.24 | 1.025 | no | 10.72% | 82 | 1.84 | 0.09 | 2.57 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 91.75 | -8.25% | 91.47 | 1.016 | no | 12.02% | 123 | 3.05 | 0.15 | 1.75 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.40 | -9.60% | 90.30 | 1.003 | no | 12.78% | 274 | 8.24 | 0.41 | 0.40 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.13 | -9.87% | 90.10 | 1.001 | no | 11.90% | 368 | 11.32 | 0.57 | 0.13 | 0.0% |
| Buy and hold | - | - | - | 75.52 | -24.48% | 72.65 | 0.807 | yes | 34.34% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 95.10 | -4.90% | 94.53 | 1.050 | no | 7.44% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 92.66 | -7.34% | 91.79 | 1.020 | no | 11.05% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 90.21 | -9.79% | 89.06 | 0.990 | yes | 14.58% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 87.76 | -12.24% | 86.32 | 0.959 | yes | 18.04% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 80.42 | -19.58% | 78.12 | 0.868 | yes | 28.01% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 75.52 | -24.48% | 72.65 | 0.807 | yes | 34.34% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 0.3 s | 95.44 | -4.56% | 95.03 | 1.056 | no | 6.78% | 78 | 0.47 | 0.14 | 5.44 | 0.0% |
| CPPI | 2x | 1000 | 0.3 s | 95.34 | -4.66% | 94.95 | 1.055 | no | 6.78% | 7 | 0.29 | 0.09 | 5.34 | 0.0% |
| CPPI | 3x | 200 | 0.3 s | 93.65 | -6.35% | 93.27 | 1.036 | no | 9.03% | 283 | 1.66 | 0.50 | 3.65 | 0.0% |
| CPPI | 3x | 1000 | 0.3 s | 93.75 | -6.25% | 93.34 | 1.037 | no | 9.05% | 17 | 0.69 | 0.21 | 3.75 | 0.0% |
| CPPI | 4x | 200 | 0.3 s | 92.19 | -7.81% | 91.90 | 1.021 | no | 10.30% | 625 | 4.01 | 1.20 | 2.19 | 0.0% |
| CPPI | 4x | 1000 | 0.3 s | 92.48 | -7.52% | 92.15 | 1.024 | no | 10.78% | 33 | 1.29 | 0.39 | 2.48 | 0.0% |
| CPPI | 5x | 200 | 0.3 s | 91.20 | -8.80% | 91.02 | 1.011 | no | 10.78% | 988 | 6.70 | 2.01 | 1.20 | 0.0% |
| CPPI | 5x | 1000 | 0.3 s | 91.60 | -8.40% | 91.33 | 1.015 | no | 11.65% | 53 | 2.13 | 0.64 | 1.60 | 0.0% |
| CPPI | 8x | 200 | 0.3 s | 90.08 | -9.92% | 90.07 | 1.001 | no | 10.18% | 2560 | 15.32 | 4.60 | 0.08 | 0.0% |
| CPPI | 8x | 1000 | 0.3 s | 90.26 | -9.74% | 90.20 | 1.002 | no | 11.43% | 153 | 5.68 | 1.70 | 0.26 | 0.0% |
| CPPI | 10x | 200 | 0.3 s | 90.01 | -9.99% | 90.00 | 1.000 | no | 9.72% | 3799 | 18.17 | 5.45 | 0.01 | 0.0% |
| CPPI | 10x | 1000 | 0.3 s | 90.06 | -9.94% | 90.05 | 1.001 | no | 10.74% | 230 | 8.12 | 2.43 | 0.06 | 0.0% |
| CPPI | 2x | 200 | 1 s | 95.45 | -4.55% | 95.05 | 1.056 | no | 6.77% | 71 | 0.45 | 0.13 | 5.45 | 0.0% |
| CPPI | 2x | 1000 | 1 s | 95.34 | -4.66% | 94.95 | 1.055 | no | 6.78% | 7 | 0.29 | 0.09 | 5.34 | 0.0% |
| CPPI | 3x | 200 | 1 s | 93.67 | -6.33% | 93.28 | 1.036 | no | 9.02% | 261 | 1.60 | 0.48 | 3.67 | 0.0% |
| CPPI | 3x | 1000 | 1 s | 93.74 | -6.26% | 93.33 | 1.037 | no | 9.06% | 17 | 0.69 | 0.21 | 3.74 | 0.0% |
| CPPI | 4x | 200 | 1 s | 92.23 | -7.77% | 91.94 | 1.022 | no | 10.30% | 576 | 3.82 | 1.15 | 2.23 | 0.0% |
| CPPI | 4x | 1000 | 1 s | 92.46 | -7.54% | 92.10 | 1.023 | no | 10.84% | 34 | 1.32 | 0.40 | 2.46 | 0.0% |
| CPPI | 5x | 200 | 1 s | 91.27 | -8.73% | 91.08 | 1.012 | no | 10.82% | 879 | 6.40 | 1.92 | 1.27 | 0.0% |
| CPPI | 5x | 1000 | 1 s | 91.59 | -8.41% | 91.32 | 1.015 | no | 11.78% | 52 | 2.11 | 0.63 | 1.59 | 0.0% |
| CPPI | 8x | 200 | 1 s | 90.09 | -9.91% | 90.07 | 1.001 | no | 10.16% | 2302 | 14.91 | 4.47 | 0.09 | 0.0% |
| CPPI | 8x | 1000 | 1 s | 90.28 | -9.72% | 90.21 | 1.002 | no | 12.00% | 143 | 5.71 | 1.71 | 0.28 | 0.0% |
| CPPI | 10x | 200 | 1 s | 90.01 | -9.99% | 90.01 | 1.000 | no | 9.72% | 3464 | 17.78 | 5.33 | 0.01 | 0.0% |
| CPPI | 10x | 1000 | 1 s | 90.07 | -9.93% | 90.05 | 1.001 | no | 11.10% | 217 | 7.49 | 2.25 | 0.07 | 0.0% |
| CPPI | 2x | 200 | 12 s | 95.42 | -4.58% | 95.02 | 1.056 | no | 6.78% | 73 | 0.47 | 0.14 | 5.42 | 0.0% |
| CPPI | 2x | 1000 | 12 s | 95.38 | -4.62% | 94.95 | 1.055 | no | 6.77% | 6 | 0.28 | 0.08 | 5.38 | 0.0% |
| CPPI | 3x | 200 | 12 s | 93.68 | -6.32% | 93.29 | 1.037 | no | 9.03% | 227 | 1.53 | 0.46 | 3.68 | 0.0% |
| CPPI | 3x | 1000 | 12 s | 93.66 | -6.34% | 93.25 | 1.036 | no | 9.13% | 19 | 0.69 | 0.21 | 3.66 | 0.0% |
| CPPI | 4x | 200 | 12 s | 92.29 | -7.71% | 91.99 | 1.022 | no | 10.32% | 443 | 3.39 | 1.02 | 2.29 | 0.0% |
| CPPI | 4x | 1000 | 12 s | 92.40 | -7.60% | 92.08 | 1.023 | no | 10.77% | 32 | 1.31 | 0.39 | 2.40 | 0.0% |
| CPPI | 5x | 200 | 12 s | 91.32 | -8.68% | 91.12 | 1.012 | no | 10.82% | 673 | 5.76 | 1.73 | 1.32 | 0.0% |
| CPPI | 5x | 1000 | 12 s | 91.59 | -8.41% | 91.32 | 1.015 | no | 11.80% | 46 | 2.02 | 0.61 | 1.59 | 0.0% |
| CPPI | 8x | 200 | 12 s | 90.13 | -9.87% | 90.10 | 1.001 | no | 10.47% | 1522 | 13.33 | 4.00 | 0.13 | 0.0% |
| CPPI | 8x | 1000 | 12 s | 90.32 | -9.68% | 90.24 | 1.003 | no | 12.71% | 112 | 5.05 | 1.51 | 0.32 | 0.0% |
| CPPI | 10x | 200 | 12 s | 90.01 | -9.99% | 90.01 | 1.000 | no | 9.72% | 2183 | 15.94 | 4.78 | 0.01 | 0.0% |
| CPPI | 10x | 1000 | 12 s | 90.07 | -9.93% | 90.05 | 1.001 | no | 11.34% | 185 | 7.87 | 2.36 | 0.07 | 0.0% |
| CPPI | 2x | 200 | 1 day | 95.36 | -4.64% | 94.86 | 1.054 | no | 6.71% | 2 | 0.22 | 0.06 | 5.36 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 95.07 | -4.93% | 94.52 | 1.050 | no | 7.34% | 1 | 0.20 | 0.06 | 5.07 | 0.0% |
| CPPI | 3x | 200 | 1 day | 93.47 | -6.53% | 92.80 | 1.031 | no | 9.04% | 2 | 0.35 | 0.10 | 3.47 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 93.47 | -6.53% | 92.80 | 1.031 | no | 9.04% | 2 | 0.35 | 0.10 | 3.47 | 0.0% |
| CPPI | 4x | 200 | 1 day | 91.87 | -8.13% | 91.07 | 1.012 | no | 10.75% | 2 | 0.50 | 0.15 | 1.87 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 91.87 | -8.13% | 91.07 | 1.012 | no | 10.75% | 2 | 0.50 | 0.15 | 1.87 | 0.0% |
| CPPI | 5x | 200 | 1 day | 90.56 | -9.44% | 89.68 | 0.996 | yes | 11.90% | 2 | 0.66 | 0.20 | 0.56 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 90.56 | -9.44% | 89.68 | 0.996 | yes | 11.90% | 2 | 0.66 | 0.20 | 0.56 | 0.0% |
| CPPI | 8x | 200 | 1 day | 88.36 | -11.64% | 87.54 | 0.973 | yes | 14.91% | 2 | 1.26 | 0.38 | 0.00 | 0.0% |
| CPPI | 8x | 1000 | 1 day | 88.36 | -11.64% | 87.54 | 0.973 | yes | 14.91% | 2 | 1.26 | 0.38 | 0.00 | 0.0% |
| CPPI | 10x | 200 | 1 day | 88.33 | -11.67% | 87.80 | 0.976 | yes | 15.25% | 2 | 1.74 | 0.52 | 0.00 | 0.0% |
| CPPI | 10x | 1000 | 1 day | 88.33 | -11.67% | 87.80 | 0.976 | yes | 15.25% | 2 | 1.74 | 0.52 | 0.00 | 0.0% |
| CPPI | 2x | 200 | 1 hour | 95.26 | -4.74% | 94.88 | 1.054 | no | 6.90% | 21 | 0.34 | 0.10 | 5.26 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 95.03 | -4.97% | 94.65 | 1.052 | no | 7.01% | 4 | 0.29 | 0.09 | 5.03 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 93.37 | -6.63% | 93.01 | 1.033 | no | 9.37% | 28 | 0.75 | 0.22 | 3.37 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 93.36 | -6.64% | 92.98 | 1.033 | no | 9.52% | 6 | 0.52 | 0.16 | 3.36 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 91.82 | -8.18% | 91.56 | 1.017 | no | 11.27% | 33 | 1.27 | 0.38 | 1.82 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 91.63 | -8.37% | 91.39 | 1.015 | no | 11.34% | 14 | 1.11 | 0.33 | 1.63 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 90.65 | -9.35% | 90.54 | 1.006 | no | 12.48% | 39 | 1.88 | 0.56 | 0.65 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 90.48 | -9.52% | 90.39 | 1.004 | no | 12.72% | 19 | 1.57 | 0.47 | 0.48 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 88.63 | -11.37% | 88.63 | 0.985 | yes | 13.78% | 37 | 3.62 | 1.09 | 0.00 | 18.7% |
| CPPI | 8x | 1000 | 1 hour | 88.24 | -11.76% | 88.24 | 0.980 | yes | 14.60% | 21 | 3.36 | 1.01 | 0.00 | 18.7% |
| CPPI | 10x | 200 | 1 hour | 88.48 | -11.52% | 88.48 | 0.983 | yes | 12.70% | 38 | 4.44 | 1.33 | 0.00 | 18.7% |
| CPPI | 10x | 1000 | 1 hour | 88.13 | -11.87% | 88.13 | 0.979 | yes | 13.39% | 23 | 3.96 | 1.19 | 0.00 | 18.7% |
| CPPI | 2x | 200 | 1 minute | 95.43 | -4.57% | 95.06 | 1.056 | no | 6.68% | 61 | 0.44 | 0.13 | 5.43 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 95.34 | -4.66% | 94.96 | 1.055 | no | 6.71% | 6 | 0.29 | 0.09 | 5.34 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 93.73 | -6.27% | 93.36 | 1.037 | no | 8.90% | 171 | 1.33 | 0.40 | 3.73 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 93.82 | -6.18% | 93.41 | 1.038 | no | 8.89% | 14 | 0.61 | 0.18 | 3.82 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 92.38 | -7.62% | 92.08 | 1.023 | no | 10.21% | 302 | 2.84 | 0.85 | 2.38 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 92.41 | -7.59% | 92.08 | 1.023 | no | 10.45% | 31 | 1.31 | 0.39 | 2.41 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 91.43 | -8.57% | 91.22 | 1.014 | no | 10.90% | 445 | 4.70 | 1.41 | 1.43 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 91.50 | -8.50% | 91.26 | 1.014 | no | 11.62% | 46 | 2.01 | 0.60 | 1.50 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 90.19 | -9.81% | 90.15 | 1.002 | no | 9.71% | 868 | 10.78 | 3.23 | 0.19 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 90.33 | -9.67% | 90.25 | 1.003 | no | 12.50% | 93 | 4.63 | 1.39 | 0.33 | 0.0% |
| CPPI | 10x | 200 | 1 minute | 90.03 | -9.97% | 90.03 | 1.000 | no | 9.70% | 1119 | 13.22 | 3.97 | 0.03 | 0.0% |
| CPPI | 10x | 1000 | 1 minute | 90.09 | -9.91% | 90.06 | 1.001 | no | 11.06% | 132 | 6.32 | 1.90 | 0.09 | 0.0% |
| Buy and hold | - | - | - | 75.33 | -24.67% | 72.47 | 0.805 | yes | 34.34% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 95.07 | -4.93% | 94.49 | 1.050 | no | 7.43% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 92.60 | -7.40% | 91.74 | 1.019 | no | 11.03% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 90.13 | -9.87% | 88.99 | 0.989 | yes | 14.56% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 87.67 | -12.33% | 86.23 | 0.958 | yes | 18.02% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 80.27 | -19.73% | 77.97 | 0.866 | yes | 28.00% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 75.33 | -24.67% | 72.47 | 0.805 | yes | 34.34% | 0 | 0.00 | - | - | - |

## Window: unlock-crash-8h

- Bounds: 2026-11-24T06:59:00Z to 2026-11-24T14:59:00Z (end exclusive), unix 1795503540 to 1795532340.
- Rule: the 8-hour window (whole-minute start) inside 2026-11-23 00:00 to 2026-11-25 00:00 UTC with the most negative return of the 1m closes; return -26.96%.
- Points: 480 one-minute closes, 39434 trade ticks; opening close 0.01376, last close 0.01005.
- Realised volatility of 1-minute log returns: 0.4591% per minute, 17.42% per day, 333% annualised.

### What this shows

MON went from 0.01376 to 0.01005 (-26.96%), realised volatility 17.42% per day (333% annualised). Buy and hold ended at 72.98 (-27.02%), lowest value 72.76, maximum drawdown 27.71%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 93.67 (-6.33%), lowest 93.66, 13 rebalances, fees 0.13; 4x ended at 92.56 (-7.44%), lowest 92.55, 23 rebalances, fees 0.21; 5x ended at 91.74 (-8.26%), lowest 91.73, 39 rebalances, fees 0.33; 8x ended at 90.49 (-9.51%), lowest 90.49, 66 rebalances, fees 0.65; 10x ended at 90.20 (-9.80%), lowest 90.20, 89 rebalances, fees 0.91. Value fell below the floor of 90.00 in 6 of 36 runs at band 500 bps and fee 30 bps (by multiplier: 2x: 0 of 6, 3x: 0 of 6, 4x: 1 of 6, 5x: 1 of 6, 8x: 2 of 6, 10x: 2 of 6). The lowest value was 72.75 (0.808 of the floor) at 10x, 1 day checks. Largest fall over one check interval inside the window (rolling start): 1.64% over 0.3 s, 2.27% over 1 s, 4.05% over 12 s, 4.06% over 1 minute, 15.84% over 30 minutes, 17.97% over 1 hour, 18.44% over 2 hours. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 72.82 (10x, 1 day) to 95.20 (2x, 0.3 s). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: -0.11 to 0.18. No run spent time with zero exposure.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 0.3 s | 95.20 | -4.80% | 95.17 | 1.057 | no | 4.95% | 9 | 0.26 | 0.08 | 5.20 | 0.0% |
| CPPI | 3x | 500 | 0.3 s | 93.69 | -6.31% | 93.65 | 1.041 | no | 6.53% | 23 | 0.49 | 0.15 | 3.69 | 0.0% |
| CPPI | 4x | 500 | 0.3 s | 92.53 | -7.47% | 92.50 | 1.028 | no | 7.69% | 46 | 0.86 | 0.26 | 2.53 | 0.0% |
| CPPI | 5x | 500 | 0.3 s | 91.72 | -8.28% | 91.69 | 1.019 | no | 8.56% | 72 | 1.24 | 0.37 | 1.72 | 0.0% |
| CPPI | 8x | 500 | 0.3 s | 90.43 | -9.57% | 90.42 | 1.005 | no | 9.92% | 184 | 2.85 | 0.86 | 0.43 | 0.0% |
| CPPI | 10x | 500 | 0.3 s | 90.15 | -9.85% | 90.15 | 1.002 | no | 10.20% | 259 | 3.90 | 1.17 | 0.15 | 0.0% |
| CPPI | 2x | 500 | 1 s | 95.19 | -4.81% | 95.16 | 1.057 | no | 4.96% | 10 | 0.26 | 0.08 | 5.19 | 0.0% |
| CPPI | 3x | 500 | 1 s | 93.70 | -6.30% | 93.66 | 1.041 | no | 6.52% | 21 | 0.48 | 0.14 | 3.70 | 0.0% |
| CPPI | 4x | 500 | 1 s | 92.53 | -7.47% | 92.50 | 1.028 | no | 7.69% | 46 | 0.86 | 0.26 | 2.53 | 0.0% |
| CPPI | 5x | 500 | 1 s | 91.74 | -8.26% | 91.72 | 1.019 | no | 8.53% | 67 | 1.19 | 0.36 | 1.74 | 0.0% |
| CPPI | 8x | 500 | 1 s | 90.46 | -9.54% | 90.44 | 1.005 | no | 9.90% | 165 | 2.71 | 0.81 | 0.46 | 0.0% |
| CPPI | 10x | 500 | 1 s | 90.16 | -9.84% | 90.16 | 1.002 | no | 10.22% | 245 | 3.91 | 1.17 | 0.16 | 0.0% |
| CPPI | 2x | 500 | 12 s | 95.19 | -4.81% | 95.15 | 1.057 | no | 4.97% | 9 | 0.26 | 0.08 | 5.19 | 0.0% |
| CPPI | 3x | 500 | 12 s | 93.71 | -6.29% | 93.68 | 1.041 | no | 6.50% | 17 | 0.46 | 0.14 | 3.71 | 0.0% |
| CPPI | 4x | 500 | 12 s | 92.49 | -7.51% | 92.46 | 1.027 | no | 7.73% | 41 | 0.87 | 0.26 | 2.49 | 0.0% |
| CPPI | 5x | 500 | 12 s | 91.71 | -8.29% | 91.69 | 1.019 | no | 8.56% | 50 | 1.17 | 0.35 | 1.71 | 0.0% |
| CPPI | 8x | 500 | 12 s | 90.48 | -9.52% | 90.47 | 1.005 | no | 9.87% | 109 | 2.34 | 0.70 | 0.48 | 0.0% |
| CPPI | 10x | 500 | 12 s | 90.18 | -9.82% | 90.18 | 1.002 | no | 10.26% | 149 | 3.42 | 1.03 | 0.18 | 0.0% |
| CPPI | 2x | 500 | 1 day | 94.56 | -5.44% | 94.55 | 1.051 | no | 5.45% | 1 | 0.20 | 0.06 | 4.56 | 0.0% |
| CPPI | 3x | 500 | 1 day | 91.85 | -8.15% | 91.82 | 1.020 | no | 8.17% | 1 | 0.30 | 0.09 | 1.85 | 0.0% |
| CPPI | 4x | 500 | 1 day | 89.13 | -10.87% | 89.10 | 0.990 | yes | 10.90% | 1 | 0.40 | 0.12 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 day | 86.41 | -13.59% | 86.37 | 0.960 | yes | 13.62% | 1 | 0.50 | 0.15 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 day | 78.25 | -21.75% | 78.20 | 0.869 | yes | 21.80% | 1 | 0.80 | 0.24 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 day | 72.82 | -27.18% | 72.75 | 0.808 | yes | 27.25% | 1 | 1.00 | 0.30 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 95.01 | -4.99% | 94.99 | 1.055 | no | 5.00% | 3 | 0.22 | 0.07 | 5.01 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 93.16 | -6.84% | 93.14 | 1.035 | no | 6.86% | 4 | 0.36 | 0.11 | 3.16 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 91.70 | -8.30% | 91.68 | 1.019 | no | 8.31% | 5 | 0.52 | 0.16 | 1.70 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.55 | -9.45% | 90.53 | 1.006 | no | 9.47% | 5 | 0.69 | 0.21 | 0.55 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 89.01 | -10.99% | 88.99 | 0.989 | yes | 11.00% | 7 | 1.35 | 0.40 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 hour | 88.74 | -11.26% | 88.72 | 0.986 | yes | 11.22% | 8 | 1.77 | 0.53 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 minute | 95.19 | -4.81% | 95.18 | 1.058 | no | 4.82% | 6 | 0.24 | 0.07 | 5.19 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 93.67 | -6.33% | 93.66 | 1.041 | no | 6.34% | 13 | 0.44 | 0.13 | 3.67 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 92.56 | -7.44% | 92.55 | 1.028 | no | 7.45% | 23 | 0.70 | 0.21 | 2.56 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 91.74 | -8.26% | 91.73 | 1.019 | no | 8.22% | 39 | 1.10 | 0.33 | 1.74 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.49 | -9.51% | 90.49 | 1.005 | no | 9.39% | 66 | 2.18 | 0.65 | 0.49 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.20 | -9.80% | 90.20 | 1.002 | no | 9.64% | 89 | 3.04 | 0.91 | 0.20 | 0.0% |
| Buy and hold | - | - | - | 72.98 | -27.02% | 72.76 | 0.808 | yes | 27.71% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 94.60 | -5.40% | 94.55 | 1.051 | no | 5.57% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 91.89 | -8.11% | 91.83 | 1.020 | no | 8.35% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 89.19 | -10.81% | 89.10 | 0.990 | yes | 11.12% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 86.49 | -13.51% | 86.38 | 0.960 | yes | 13.90% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 78.38 | -21.62% | 78.21 | 0.869 | yes | 22.19% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 72.98 | -27.02% | 72.76 | 0.808 | yes | 27.71% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 0.3 s | 95.24 | -4.76% | 95.21 | 1.058 | no | 4.96% | 9 | 0.26 | 0.01 | 5.24 | 0.0% |
| CPPI | 3x | 500 | 0.3 s | 93.73 | -6.27% | 93.70 | 1.041 | no | 6.55% | 25 | 0.51 | 0.03 | 3.73 | 0.0% |
| CPPI | 4x | 500 | 0.3 s | 92.63 | -7.37% | 92.60 | 1.029 | no | 7.73% | 42 | 0.81 | 0.04 | 2.63 | 0.0% |
| CPPI | 5x | 500 | 0.3 s | 91.83 | -8.17% | 91.80 | 1.020 | no | 8.58% | 74 | 1.29 | 0.06 | 1.83 | 0.0% |
| CPPI | 8x | 500 | 0.3 s | 90.55 | -9.45% | 90.54 | 1.006 | no | 10.07% | 182 | 3.00 | 0.15 | 0.55 | 0.0% |
| CPPI | 10x | 500 | 0.3 s | 90.23 | -9.77% | 90.23 | 1.003 | no | 10.46% | 262 | 4.23 | 0.21 | 0.23 | 0.0% |
| CPPI | 2x | 500 | 1 s | 95.24 | -4.76% | 95.21 | 1.058 | no | 4.96% | 9 | 0.26 | 0.01 | 5.24 | 0.0% |
| CPPI | 3x | 500 | 1 s | 93.74 | -6.26% | 93.71 | 1.041 | no | 6.55% | 23 | 0.50 | 0.03 | 3.74 | 0.0% |
| CPPI | 4x | 500 | 1 s | 92.64 | -7.36% | 92.61 | 1.029 | no | 7.72% | 41 | 0.81 | 0.04 | 2.64 | 0.0% |
| CPPI | 5x | 500 | 1 s | 91.83 | -8.17% | 91.80 | 1.020 | no | 8.57% | 70 | 1.27 | 0.06 | 1.83 | 0.0% |
| CPPI | 8x | 500 | 1 s | 90.57 | -9.43% | 90.56 | 1.006 | no | 10.05% | 157 | 2.80 | 0.14 | 0.57 | 0.0% |
| CPPI | 10x | 500 | 1 s | 90.24 | -9.76% | 90.24 | 1.003 | no | 10.45% | 242 | 4.07 | 0.20 | 0.24 | 0.0% |
| CPPI | 2x | 500 | 12 s | 95.26 | -4.74% | 95.22 | 1.058 | no | 4.95% | 6 | 0.24 | 0.01 | 5.26 | 0.0% |
| CPPI | 3x | 500 | 12 s | 93.77 | -6.23% | 93.73 | 1.041 | no | 6.52% | 17 | 0.47 | 0.02 | 3.77 | 0.0% |
| CPPI | 4x | 500 | 12 s | 92.61 | -7.39% | 92.58 | 1.029 | no | 7.75% | 37 | 0.81 | 0.04 | 2.61 | 0.0% |
| CPPI | 5x | 500 | 12 s | 91.83 | -8.17% | 91.80 | 1.020 | no | 8.57% | 52 | 1.17 | 0.06 | 1.83 | 0.0% |
| CPPI | 8x | 500 | 12 s | 90.57 | -9.43% | 90.56 | 1.006 | no | 10.03% | 110 | 2.54 | 0.13 | 0.57 | 0.0% |
| CPPI | 10x | 500 | 12 s | 90.25 | -9.75% | 90.24 | 1.003 | no | 10.44% | 141 | 3.26 | 0.16 | 0.25 | 0.0% |
| CPPI | 2x | 500 | 1 day | 94.60 | -5.40% | 94.59 | 1.051 | no | 5.46% | 1 | 0.20 | 0.01 | 4.60 | 0.0% |
| CPPI | 3x | 500 | 1 day | 91.90 | -8.10% | 91.88 | 1.021 | no | 8.19% | 1 | 0.30 | 0.01 | 1.90 | 0.0% |
| CPPI | 4x | 500 | 1 day | 89.20 | -10.80% | 89.17 | 0.991 | yes | 10.91% | 1 | 0.40 | 0.02 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 day | 86.50 | -13.50% | 86.46 | 0.961 | yes | 13.64% | 1 | 0.50 | 0.03 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 day | 78.40 | -21.60% | 78.34 | 0.870 | yes | 21.81% | 1 | 0.80 | 0.04 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 day | 73.00 | -27.00% | 72.93 | 0.810 | yes | 27.25% | 1 | 1.00 | 0.05 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 95.04 | -4.96% | 95.03 | 1.056 | no | 5.02% | 3 | 0.22 | 0.01 | 5.04 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 93.19 | -6.81% | 93.18 | 1.035 | no | 6.89% | 4 | 0.36 | 0.02 | 3.19 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 91.73 | -8.27% | 91.71 | 1.019 | no | 8.37% | 5 | 0.52 | 0.03 | 1.73 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.57 | -9.43% | 90.55 | 1.006 | no | 9.56% | 5 | 0.69 | 0.03 | 0.57 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 88.95 | -11.05% | 88.93 | 0.988 | yes | 11.24% | 7 | 1.33 | 0.07 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 hour | 88.63 | -11.37% | 88.62 | 0.985 | yes | 11.60% | 7 | 1.77 | 0.09 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 minute | 95.23 | -4.77% | 95.21 | 1.058 | no | 4.83% | 6 | 0.24 | 0.01 | 5.23 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 93.71 | -6.29% | 93.69 | 1.041 | no | 6.37% | 15 | 0.47 | 0.02 | 3.71 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 92.62 | -7.38% | 92.61 | 1.029 | no | 7.48% | 25 | 0.71 | 0.04 | 2.62 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 91.83 | -8.17% | 91.82 | 1.020 | no | 8.25% | 40 | 1.11 | 0.06 | 1.83 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.57 | -9.43% | 90.57 | 1.006 | no | 9.54% | 60 | 2.10 | 0.11 | 0.57 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.26 | -9.74% | 90.25 | 1.003 | no | 9.86% | 87 | 3.10 | 0.15 | 0.26 | 0.0% |
| Buy and hold | - | - | - | 73.16 | -26.84% | 72.94 | 0.810 | yes | 27.71% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 94.63 | -5.37% | 94.59 | 1.051 | no | 5.58% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 91.95 | -8.05% | 91.88 | 1.021 | no | 8.36% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 89.26 | -10.74% | 89.18 | 0.991 | yes | 11.14% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 86.58 | -13.42% | 86.47 | 0.961 | yes | 13.91% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 78.53 | -21.47% | 78.35 | 0.871 | yes | 22.20% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 73.16 | -26.84% | 72.94 | 0.810 | yes | 27.71% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 0.3 s | 95.24 | -4.76% | 95.21 | 1.058 | no | 4.92% | 31 | 0.29 | 0.09 | 5.24 | 0.0% |
| CPPI | 2x | 1000 | 0.3 s | 95.16 | -4.84% | 95.13 | 1.057 | no | 4.99% | 4 | 0.24 | 0.07 | 5.16 | 0.0% |
| CPPI | 3x | 200 | 0.3 s | 93.67 | -6.33% | 93.64 | 1.040 | no | 6.54% | 100 | 0.68 | 0.20 | 3.67 | 0.0% |
| CPPI | 3x | 1000 | 0.3 s | 93.68 | -6.32% | 93.65 | 1.041 | no | 6.53% | 8 | 0.43 | 0.13 | 3.68 | 0.0% |
| CPPI | 4x | 200 | 0.3 s | 92.47 | -7.53% | 92.44 | 1.027 | no | 7.77% | 216 | 1.34 | 0.40 | 2.47 | 0.0% |
| CPPI | 4x | 1000 | 0.3 s | 92.53 | -7.47% | 92.50 | 1.028 | no | 7.74% | 16 | 0.69 | 0.21 | 2.53 | 0.0% |
| CPPI | 5x | 200 | 0.3 s | 91.62 | -8.38% | 91.59 | 1.018 | no | 8.67% | 318 | 2.04 | 0.61 | 1.62 | 0.0% |
| CPPI | 5x | 1000 | 0.3 s | 91.80 | -8.20% | 91.77 | 1.020 | no | 8.52% | 19 | 0.89 | 0.27 | 1.80 | 0.0% |
| CPPI | 8x | 200 | 0.3 s | 90.34 | -9.66% | 90.33 | 1.004 | no | 9.97% | 808 | 5.01 | 1.50 | 0.34 | 0.0% |
| CPPI | 8x | 1000 | 0.3 s | 90.45 | -9.55% | 90.44 | 1.005 | no | 9.87% | 66 | 2.09 | 0.63 | 0.45 | 0.0% |
| CPPI | 10x | 200 | 0.3 s | 90.09 | -9.91% | 90.09 | 1.001 | no | 10.21% | 1130 | 6.93 | 2.08 | 0.09 | 0.0% |
| CPPI | 10x | 1000 | 0.3 s | 90.20 | -9.80% | 90.20 | 1.002 | no | 10.22% | 78 | 2.44 | 0.73 | 0.20 | 0.0% |
| CPPI | 2x | 200 | 1 s | 95.25 | -4.75% | 95.22 | 1.058 | no | 4.91% | 27 | 0.28 | 0.08 | 5.25 | 0.0% |
| CPPI | 2x | 1000 | 1 s | 95.17 | -4.83% | 95.13 | 1.057 | no | 4.99% | 4 | 0.24 | 0.07 | 5.17 | 0.0% |
| CPPI | 3x | 200 | 1 s | 93.68 | -6.32% | 93.65 | 1.041 | no | 6.52% | 87 | 0.63 | 0.19 | 3.68 | 0.0% |
| CPPI | 3x | 1000 | 1 s | 93.68 | -6.32% | 93.65 | 1.041 | no | 6.53% | 8 | 0.43 | 0.13 | 3.68 | 0.0% |
| CPPI | 4x | 200 | 1 s | 92.52 | -7.48% | 92.49 | 1.028 | no | 7.73% | 180 | 1.23 | 0.37 | 2.52 | 0.0% |
| CPPI | 4x | 1000 | 1 s | 92.58 | -7.42% | 92.55 | 1.028 | no | 7.69% | 13 | 0.65 | 0.19 | 2.58 | 0.0% |
| CPPI | 5x | 200 | 1 s | 91.65 | -8.35% | 91.63 | 1.018 | no | 8.62% | 280 | 1.96 | 0.59 | 1.65 | 0.0% |
| CPPI | 5x | 1000 | 1 s | 91.79 | -8.21% | 91.76 | 1.020 | no | 8.53% | 19 | 0.89 | 0.27 | 1.79 | 0.0% |
| CPPI | 8x | 200 | 1 s | 90.36 | -9.64% | 90.35 | 1.004 | no | 9.94% | 683 | 4.82 | 1.45 | 0.36 | 0.0% |
| CPPI | 8x | 1000 | 1 s | 90.46 | -9.54% | 90.45 | 1.005 | no | 9.85% | 60 | 2.06 | 0.62 | 0.46 | 0.0% |
| CPPI | 10x | 200 | 1 s | 90.10 | -9.90% | 90.10 | 1.001 | no | 10.21% | 974 | 6.66 | 2.00 | 0.10 | 0.0% |
| CPPI | 10x | 1000 | 1 s | 90.20 | -9.80% | 90.20 | 1.002 | no | 10.22% | 74 | 2.43 | 0.73 | 0.20 | 0.0% |
| CPPI | 2x | 200 | 12 s | 95.23 | -4.77% | 95.20 | 1.058 | no | 4.93% | 26 | 0.28 | 0.08 | 5.23 | 0.0% |
| CPPI | 2x | 1000 | 12 s | 95.16 | -4.84% | 95.13 | 1.057 | no | 4.99% | 4 | 0.24 | 0.07 | 5.16 | 0.0% |
| CPPI | 3x | 200 | 12 s | 93.68 | -6.32% | 93.65 | 1.041 | no | 6.52% | 70 | 0.62 | 0.19 | 3.68 | 0.0% |
| CPPI | 3x | 1000 | 12 s | 93.69 | -6.31% | 93.65 | 1.041 | no | 6.53% | 7 | 0.42 | 0.13 | 3.69 | 0.0% |
| CPPI | 4x | 200 | 12 s | 92.54 | -7.46% | 92.51 | 1.028 | no | 7.70% | 124 | 1.08 | 0.32 | 2.54 | 0.0% |
| CPPI | 4x | 1000 | 12 s | 92.54 | -7.46% | 92.51 | 1.028 | no | 7.73% | 13 | 0.66 | 0.20 | 2.54 | 0.0% |
| CPPI | 5x | 200 | 12 s | 91.70 | -8.30% | 91.67 | 1.019 | no | 8.59% | 175 | 1.67 | 0.50 | 1.70 | 0.0% |
| CPPI | 5x | 1000 | 12 s | 91.82 | -8.18% | 91.79 | 1.020 | no | 8.50% | 16 | 0.86 | 0.26 | 1.82 | 0.0% |
| CPPI | 8x | 200 | 12 s | 90.42 | -9.58% | 90.41 | 1.005 | no | 9.92% | 388 | 4.07 | 1.22 | 0.42 | 0.0% |
| CPPI | 8x | 1000 | 12 s | 90.49 | -9.51% | 90.47 | 1.005 | no | 9.83% | 44 | 1.98 | 0.59 | 0.49 | 0.0% |
| CPPI | 10x | 200 | 12 s | 90.14 | -9.86% | 90.14 | 1.002 | no | 10.21% | 506 | 5.56 | 1.67 | 0.14 | 0.0% |
| CPPI | 10x | 1000 | 12 s | 90.19 | -9.81% | 90.18 | 1.002 | no | 10.18% | 65 | 2.58 | 0.77 | 0.19 | 0.0% |
| CPPI | 2x | 200 | 1 day | 94.56 | -5.44% | 94.55 | 1.051 | no | 5.45% | 1 | 0.20 | 0.06 | 4.56 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 94.56 | -5.44% | 94.55 | 1.051 | no | 5.45% | 1 | 0.20 | 0.06 | 4.56 | 0.0% |
| CPPI | 3x | 200 | 1 day | 91.85 | -8.15% | 91.82 | 1.020 | no | 8.17% | 1 | 0.30 | 0.09 | 1.85 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 91.85 | -8.15% | 91.82 | 1.020 | no | 8.17% | 1 | 0.30 | 0.09 | 1.85 | 0.0% |
| CPPI | 4x | 200 | 1 day | 89.13 | -10.87% | 89.10 | 0.990 | yes | 10.90% | 1 | 0.40 | 0.12 | 0.00 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 89.13 | -10.87% | 89.10 | 0.990 | yes | 10.90% | 1 | 0.40 | 0.12 | 0.00 | 0.0% |
| CPPI | 5x | 200 | 1 day | 86.41 | -13.59% | 86.37 | 0.960 | yes | 13.62% | 1 | 0.50 | 0.15 | 0.00 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 86.41 | -13.59% | 86.37 | 0.960 | yes | 13.62% | 1 | 0.50 | 0.15 | 0.00 | 0.0% |
| CPPI | 8x | 200 | 1 day | 78.25 | -21.75% | 78.20 | 0.869 | yes | 21.80% | 1 | 0.80 | 0.24 | 0.00 | 0.0% |
| CPPI | 8x | 1000 | 1 day | 78.25 | -21.75% | 78.20 | 0.869 | yes | 21.80% | 1 | 0.80 | 0.24 | 0.00 | 0.0% |
| CPPI | 10x | 200 | 1 day | 72.82 | -27.18% | 72.75 | 0.808 | yes | 27.25% | 1 | 1.00 | 0.30 | 0.00 | 0.0% |
| CPPI | 10x | 1000 | 1 day | 72.82 | -27.18% | 72.75 | 0.808 | yes | 27.25% | 1 | 1.00 | 0.30 | 0.00 | 0.0% |
| CPPI | 2x | 200 | 1 hour | 95.01 | -4.99% | 95.00 | 1.056 | no | 5.00% | 4 | 0.22 | 0.07 | 5.01 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 94.92 | -5.08% | 94.91 | 1.055 | no | 5.09% | 2 | 0.22 | 0.07 | 4.92 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 93.26 | -6.74% | 93.24 | 1.036 | no | 6.76% | 6 | 0.37 | 0.11 | 3.26 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 93.14 | -6.86% | 93.13 | 1.035 | no | 6.87% | 3 | 0.36 | 0.11 | 3.14 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 91.83 | -8.17% | 91.81 | 1.020 | no | 8.19% | 7 | 0.54 | 0.16 | 1.83 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 91.66 | -8.34% | 91.64 | 1.018 | no | 8.36% | 3 | 0.53 | 0.16 | 1.66 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 90.74 | -9.26% | 90.72 | 1.008 | no | 9.27% | 8 | 0.72 | 0.22 | 0.74 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 90.53 | -9.47% | 90.51 | 1.006 | no | 9.48% | 4 | 0.70 | 0.21 | 0.53 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 89.00 | -11.00% | 88.98 | 0.989 | yes | 10.99% | 8 | 1.34 | 0.40 | 0.00 | 0.0% |
| CPPI | 8x | 1000 | 1 hour | 88.65 | -11.35% | 88.63 | 0.985 | yes | 11.36% | 5 | 1.28 | 0.38 | 0.00 | 0.0% |
| CPPI | 10x | 200 | 1 hour | 88.74 | -11.26% | 88.72 | 0.986 | yes | 11.22% | 8 | 1.77 | 0.53 | 0.00 | 0.0% |
| CPPI | 10x | 1000 | 1 hour | 88.71 | -11.29% | 88.70 | 0.986 | yes | 11.29% | 6 | 1.74 | 0.52 | 0.00 | 0.0% |
| CPPI | 2x | 200 | 1 minute | 95.22 | -4.78% | 95.21 | 1.058 | no | 4.79% | 18 | 0.26 | 0.08 | 5.22 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 95.13 | -4.87% | 95.12 | 1.057 | no | 4.88% | 4 | 0.24 | 0.07 | 5.13 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 93.71 | -6.29% | 93.69 | 1.041 | no | 6.29% | 43 | 0.52 | 0.16 | 3.71 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 93.66 | -6.34% | 93.64 | 1.040 | no | 6.35% | 7 | 0.42 | 0.13 | 3.66 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 92.57 | -7.43% | 92.56 | 1.028 | no | 7.42% | 73 | 0.91 | 0.27 | 2.57 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 92.51 | -7.49% | 92.50 | 1.028 | no | 7.50% | 12 | 0.66 | 0.20 | 2.51 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 91.75 | -8.25% | 91.74 | 1.019 | no | 8.22% | 95 | 1.32 | 0.40 | 1.75 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 91.73 | -8.27% | 91.72 | 1.019 | no | 8.27% | 14 | 0.86 | 0.26 | 1.73 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 90.48 | -9.52% | 90.47 | 1.005 | no | 9.43% | 199 | 3.08 | 0.92 | 0.48 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 90.50 | -9.50% | 90.49 | 1.005 | no | 9.38% | 34 | 1.75 | 0.53 | 0.50 | 0.0% |
| CPPI | 10x | 200 | 1 minute | 90.18 | -9.82% | 90.18 | 1.002 | no | 9.66% | 242 | 4.17 | 1.25 | 0.18 | 0.0% |
| CPPI | 10x | 1000 | 1 minute | 90.20 | -9.80% | 90.19 | 1.002 | no | 9.58% | 50 | 2.65 | 0.80 | 0.20 | 0.0% |
| Buy and hold | - | - | - | 72.98 | -27.02% | 72.76 | 0.808 | yes | 27.71% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 94.60 | -5.40% | 94.55 | 1.051 | no | 5.57% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 91.89 | -8.11% | 91.83 | 1.020 | no | 8.35% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 89.19 | -10.81% | 89.10 | 0.990 | yes | 11.12% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 86.49 | -13.51% | 86.38 | 0.960 | yes | 13.90% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 78.38 | -21.62% | 78.21 | 0.869 | yes | 22.19% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 72.98 | -27.02% | 72.76 | 0.808 | yes | 27.71% | 0 | 0.00 | - | - | - |

## Window: unlock-crash-4h

- Bounds: 2026-11-24T11:09:00Z to 2026-11-24T15:09:00Z (end exclusive), unix 1795518540 to 1795532940.
- Rule: the 4-hour window (whole-minute start) inside 2026-11-23 00:00 to 2026-11-25 00:00 UTC with the most negative return of the 1m closes; return -20.72%.
- Points: 240 one-minute closes, 33269 trade ticks; opening close 0.01269, last close 0.01006.
- Realised volatility of 1-minute log returns: 0.5918% per minute, 22.46% per day, 429% annualised.

### What this shows

MON went from 0.01269 to 0.01006 (-20.72%), realised volatility 22.46% per day (429% annualised). Buy and hold ended at 79.35 (-20.65%), lowest value 78.32, maximum drawdown 22.66%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 94.74 (-5.26%), lowest 94.65, 10 rebalances, fees 0.13; 4x ended at 93.59 (-6.41%), lowest 93.50, 18 rebalances, fees 0.21; 5x ended at 92.71 (-7.29%), lowest 92.63, 27 rebalances, fees 0.30; 8x ended at 91.05 (-8.95%), lowest 91.01, 42 rebalances, fees 0.58; 10x ended at 90.54 (-9.46%), lowest 90.52, 50 rebalances, fees 0.76. Value fell below the floor of 90.00 in 5 of 36 runs at band 500 bps and fee 30 bps (by multiplier: 2x: 0 of 6, 3x: 0 of 6, 4x: 0 of 6, 5x: 1 of 6, 8x: 2 of 6, 10x: 2 of 6). The lowest value was 78.57 (0.873 of the floor) at 10x, 1 day checks. Largest fall over one check interval inside the window (rolling start): 1.64% over 0.3 s, 2.27% over 1 s, 4.05% over 12 s, 4.06% over 1 minute, 15.84% over 30 minutes, 17.97% over 1 hour, 18.57% over 2 hours. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 79.04 (10x, 1 day) to 96.21 (2x, 0.3 s). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: 0.03 to 0.21. 2 of 36 runs spent time with zero exposure (up to 3.3% of the window, 8x, 1 hour); after the cushion is gone the position stays in the safe asset.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 0.3 s | 96.21 | -3.79% | 96.05 | 1.067 | no | 4.19% | 6 | 0.24 | 0.07 | 6.21 | 0.0% |
| CPPI | 3x | 500 | 0.3 s | 94.83 | -5.17% | 94.65 | 1.052 | no | 5.72% | 15 | 0.44 | 0.13 | 4.83 | 0.0% |
| CPPI | 4x | 500 | 0.3 s | 93.61 | -6.39% | 93.44 | 1.038 | no | 7.04% | 37 | 0.83 | 0.25 | 3.61 | 0.0% |
| CPPI | 5x | 500 | 0.3 s | 92.68 | -7.32% | 92.52 | 1.028 | no | 8.02% | 61 | 1.26 | 0.38 | 2.68 | 0.0% |
| CPPI | 8x | 500 | 0.3 s | 90.94 | -9.06% | 90.86 | 1.010 | no | 10.01% | 150 | 2.84 | 0.85 | 0.94 | 0.0% |
| CPPI | 10x | 500 | 0.3 s | 90.42 | -9.58% | 90.38 | 1.004 | no | 10.62% | 205 | 3.59 | 1.08 | 0.42 | 0.0% |
| CPPI | 2x | 500 | 1 s | 96.17 | -3.83% | 96.01 | 1.067 | no | 4.23% | 8 | 0.25 | 0.08 | 6.17 | 0.0% |
| CPPI | 3x | 500 | 1 s | 94.79 | -5.21% | 94.61 | 1.051 | no | 5.75% | 17 | 0.47 | 0.14 | 4.79 | 0.0% |
| CPPI | 4x | 500 | 1 s | 93.63 | -6.37% | 93.44 | 1.038 | no | 7.03% | 34 | 0.80 | 0.24 | 3.63 | 0.0% |
| CPPI | 5x | 500 | 1 s | 92.70 | -7.30% | 92.54 | 1.028 | no | 8.00% | 59 | 1.24 | 0.37 | 2.70 | 0.0% |
| CPPI | 8x | 500 | 1 s | 90.96 | -9.04% | 90.89 | 1.010 | no | 9.96% | 137 | 2.65 | 0.79 | 0.96 | 0.0% |
| CPPI | 10x | 500 | 1 s | 90.44 | -9.56% | 90.40 | 1.004 | no | 10.59% | 189 | 3.53 | 1.06 | 0.44 | 0.0% |
| CPPI | 2x | 500 | 12 s | 96.21 | -3.79% | 96.05 | 1.067 | no | 4.20% | 6 | 0.24 | 0.07 | 6.21 | 0.0% |
| CPPI | 3x | 500 | 12 s | 94.81 | -5.19% | 94.63 | 1.051 | no | 5.73% | 14 | 0.45 | 0.13 | 4.81 | 0.0% |
| CPPI | 4x | 500 | 12 s | 93.57 | -6.43% | 93.41 | 1.038 | no | 7.07% | 30 | 0.79 | 0.24 | 3.57 | 0.0% |
| CPPI | 5x | 500 | 12 s | 92.66 | -7.34% | 92.52 | 1.028 | no | 8.02% | 42 | 1.17 | 0.35 | 2.66 | 0.0% |
| CPPI | 8x | 500 | 12 s | 90.98 | -9.02% | 90.91 | 1.010 | no | 9.94% | 94 | 2.44 | 0.73 | 0.98 | 0.0% |
| CPPI | 10x | 500 | 12 s | 90.48 | -9.52% | 90.43 | 1.005 | no | 10.59% | 111 | 3.09 | 0.93 | 0.48 | 0.0% |
| CPPI | 2x | 500 | 1 day | 95.81 | -4.19% | 95.71 | 1.063 | no | 4.44% | 1 | 0.20 | 0.06 | 5.81 | 0.0% |
| CPPI | 3x | 500 | 1 day | 93.71 | -6.29% | 93.57 | 1.040 | no | 6.65% | 1 | 0.30 | 0.09 | 3.71 | 0.0% |
| CPPI | 4x | 500 | 1 day | 91.61 | -8.39% | 91.43 | 1.016 | no | 8.87% | 1 | 0.40 | 0.12 | 1.61 | 0.0% |
| CPPI | 5x | 500 | 1 day | 89.52 | -10.48% | 89.28 | 0.992 | yes | 11.07% | 1 | 0.50 | 0.15 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 day | 83.23 | -16.77% | 82.85 | 0.921 | yes | 17.67% | 1 | 0.80 | 0.24 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 day | 79.04 | -20.96% | 78.57 | 0.873 | yes | 22.06% | 1 | 1.00 | 0.30 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 95.96 | -4.04% | 95.88 | 1.065 | no | 4.27% | 3 | 0.24 | 0.07 | 5.96 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 94.07 | -5.93% | 94.00 | 1.044 | no | 6.22% | 3 | 0.42 | 0.13 | 4.07 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 92.34 | -7.66% | 92.29 | 1.025 | no | 8.01% | 3 | 0.63 | 0.19 | 2.34 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.74 | -9.26% | 90.72 | 1.008 | no | 9.65% | 3 | 0.87 | 0.26 | 0.74 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 87.61 | -12.39% | 87.61 | 0.973 | yes | 12.95% | 4 | 1.48 | 0.44 | 0.00 | 3.3% |
| CPPI | 10x | 500 | 1 hour | 85.98 | -14.02% | 85.98 | 0.955 | yes | 14.71% | 5 | 1.86 | 0.56 | 0.00 | 3.3% |
| CPPI | 2x | 500 | 1 minute | 96.16 | -3.84% | 96.09 | 1.068 | no | 4.07% | 5 | 0.23 | 0.07 | 6.16 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 94.74 | -5.26% | 94.65 | 1.052 | no | 5.58% | 10 | 0.43 | 0.13 | 4.74 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 93.59 | -6.41% | 93.50 | 1.039 | no | 6.75% | 18 | 0.70 | 0.21 | 3.59 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 92.71 | -7.29% | 92.63 | 1.029 | no | 7.69% | 27 | 1.01 | 0.30 | 2.71 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 91.05 | -8.95% | 91.01 | 1.011 | no | 9.44% | 42 | 1.95 | 0.58 | 1.05 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.54 | -9.46% | 90.52 | 1.006 | no | 10.02% | 50 | 2.55 | 0.76 | 0.54 | 0.0% |
| Buy and hold | - | - | - | 79.35 | -20.65% | 78.32 | 0.870 | yes | 22.66% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 95.87 | -4.13% | 95.66 | 1.063 | no | 4.58% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 93.80 | -6.20% | 93.50 | 1.039 | no | 6.86% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 91.74 | -8.26% | 91.33 | 1.015 | no | 9.13% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 89.67 | -10.33% | 89.16 | 0.991 | yes | 11.40% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 83.48 | -16.52% | 82.66 | 0.918 | yes | 18.18% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 79.35 | -20.65% | 78.32 | 0.870 | yes | 22.66% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 0.3 s | 96.25 | -3.75% | 96.09 | 1.068 | no | 4.20% | 6 | 0.24 | 0.01 | 6.25 | 0.0% |
| CPPI | 3x | 500 | 0.3 s | 94.87 | -5.13% | 94.69 | 1.052 | no | 5.75% | 17 | 0.47 | 0.02 | 4.87 | 0.0% |
| CPPI | 4x | 500 | 0.3 s | 93.73 | -6.27% | 93.55 | 1.039 | no | 7.02% | 36 | 0.81 | 0.04 | 3.73 | 0.0% |
| CPPI | 5x | 500 | 0.3 s | 92.82 | -7.18% | 92.66 | 1.030 | no | 8.05% | 65 | 1.34 | 0.07 | 2.82 | 0.0% |
| CPPI | 8x | 500 | 0.3 s | 91.15 | -8.85% | 91.05 | 1.012 | no | 10.02% | 147 | 3.05 | 0.15 | 1.15 | 0.0% |
| CPPI | 10x | 500 | 0.3 s | 90.60 | -9.40% | 90.53 | 1.006 | no | 10.78% | 210 | 3.95 | 0.20 | 0.60 | 0.0% |
| CPPI | 2x | 500 | 1 s | 96.22 | -3.78% | 96.06 | 1.067 | no | 4.24% | 8 | 0.25 | 0.01 | 6.22 | 0.0% |
| CPPI | 3x | 500 | 1 s | 94.86 | -5.14% | 94.67 | 1.052 | no | 5.76% | 17 | 0.48 | 0.02 | 4.86 | 0.0% |
| CPPI | 4x | 500 | 1 s | 93.74 | -6.26% | 93.55 | 1.039 | no | 7.02% | 34 | 0.80 | 0.04 | 3.74 | 0.0% |
| CPPI | 5x | 500 | 1 s | 92.82 | -7.18% | 92.66 | 1.030 | no | 8.05% | 61 | 1.31 | 0.07 | 2.82 | 0.0% |
| CPPI | 8x | 500 | 1 s | 91.17 | -8.83% | 91.07 | 1.012 | no | 10.02% | 130 | 2.73 | 0.14 | 1.17 | 0.0% |
| CPPI | 10x | 500 | 1 s | 90.61 | -9.39% | 90.55 | 1.006 | no | 10.75% | 192 | 3.81 | 0.19 | 0.61 | 0.0% |
| CPPI | 2x | 500 | 12 s | 96.25 | -3.75% | 96.09 | 1.068 | no | 4.20% | 6 | 0.24 | 0.01 | 6.25 | 0.0% |
| CPPI | 3x | 500 | 12 s | 94.86 | -5.14% | 94.67 | 1.052 | no | 5.76% | 16 | 0.47 | 0.02 | 4.86 | 0.0% |
| CPPI | 4x | 500 | 12 s | 93.68 | -6.32% | 93.50 | 1.039 | no | 7.07% | 29 | 0.79 | 0.04 | 3.68 | 0.0% |
| CPPI | 5x | 500 | 12 s | 92.81 | -7.19% | 92.66 | 1.030 | no | 8.05% | 43 | 1.17 | 0.06 | 2.81 | 0.0% |
| CPPI | 8x | 500 | 12 s | 91.15 | -8.85% | 91.06 | 1.012 | no | 10.02% | 92 | 2.53 | 0.13 | 1.15 | 0.0% |
| CPPI | 10x | 500 | 12 s | 90.62 | -9.38% | 90.55 | 1.006 | no | 10.78% | 111 | 3.26 | 0.16 | 0.62 | 0.0% |
| CPPI | 2x | 500 | 1 day | 95.85 | -4.15% | 95.75 | 1.064 | no | 4.45% | 1 | 0.20 | 0.01 | 5.85 | 0.0% |
| CPPI | 3x | 500 | 1 day | 93.77 | -6.23% | 93.63 | 1.040 | no | 6.67% | 1 | 0.30 | 0.01 | 3.77 | 0.0% |
| CPPI | 4x | 500 | 1 day | 91.69 | -8.31% | 91.51 | 1.017 | no | 8.88% | 1 | 0.40 | 0.02 | 1.69 | 0.0% |
| CPPI | 5x | 500 | 1 day | 89.62 | -10.38% | 89.38 | 0.993 | yes | 11.09% | 1 | 0.50 | 0.03 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 day | 83.39 | -16.61% | 83.01 | 0.922 | yes | 17.68% | 1 | 0.80 | 0.04 | 0.00 | 0.0% |
| CPPI | 10x | 500 | 1 day | 79.24 | -20.76% | 78.76 | 0.875 | yes | 22.06% | 1 | 1.00 | 0.05 | 0.00 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 96.00 | -4.00% | 95.93 | 1.066 | no | 4.28% | 3 | 0.24 | 0.01 | 6.00 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 94.14 | -5.86% | 94.06 | 1.045 | no | 6.23% | 3 | 0.42 | 0.02 | 4.14 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 92.43 | -7.57% | 92.37 | 1.026 | no | 8.02% | 3 | 0.63 | 0.03 | 2.43 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.84 | -9.16% | 90.82 | 1.009 | no | 9.66% | 3 | 0.87 | 0.04 | 0.84 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 87.64 | -12.36% | 87.64 | 0.974 | yes | 13.09% | 4 | 1.48 | 0.07 | 0.00 | 3.3% |
| CPPI | 10x | 500 | 1 hour | 86.01 | -13.99% | 86.01 | 0.956 | yes | 14.88% | 4 | 1.86 | 0.09 | 0.00 | 3.3% |
| CPPI | 2x | 500 | 1 minute | 96.20 | -3.80% | 96.13 | 1.068 | no | 4.07% | 5 | 0.23 | 0.01 | 6.20 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 94.80 | -5.20% | 94.71 | 1.052 | no | 5.59% | 10 | 0.43 | 0.02 | 4.80 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 93.68 | -6.32% | 93.59 | 1.040 | no | 6.80% | 18 | 0.67 | 0.03 | 3.68 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 92.83 | -7.17% | 92.75 | 1.031 | no | 7.69% | 28 | 1.03 | 0.05 | 2.83 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 91.17 | -8.83% | 91.13 | 1.013 | no | 9.56% | 38 | 1.87 | 0.09 | 1.17 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.65 | -9.35% | 90.61 | 1.007 | no | 10.20% | 48 | 2.54 | 0.13 | 0.65 | 0.0% |
| Buy and hold | - | - | - | 79.55 | -20.45% | 78.52 | 0.872 | yes | 22.66% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 95.91 | -4.09% | 95.70 | 1.063 | no | 4.59% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 93.86 | -6.14% | 93.56 | 1.040 | no | 6.87% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 91.82 | -8.18% | 91.41 | 1.016 | no | 9.15% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 89.77 | -10.23% | 89.26 | 0.992 | yes | 11.42% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 83.64 | -16.36% | 82.82 | 0.920 | yes | 18.19% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 79.55 | -20.45% | 78.52 | 0.872 | yes | 22.66% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 0.3 s | 96.23 | -3.77% | 96.07 | 1.067 | no | 4.18% | 20 | 0.26 | 0.08 | 6.23 | 0.0% |
| CPPI | 2x | 1000 | 0.3 s | 96.16 | -3.84% | 95.99 | 1.067 | no | 4.25% | 3 | 0.23 | 0.07 | 6.16 | 0.0% |
| CPPI | 3x | 200 | 0.3 s | 94.75 | -5.25% | 94.57 | 1.051 | no | 5.78% | 88 | 0.68 | 0.20 | 4.75 | 0.0% |
| CPPI | 3x | 1000 | 0.3 s | 94.81 | -5.19% | 94.62 | 1.051 | no | 5.74% | 6 | 0.40 | 0.12 | 4.81 | 0.0% |
| CPPI | 4x | 200 | 0.3 s | 93.52 | -6.48% | 93.36 | 1.037 | no | 7.10% | 182 | 1.31 | 0.39 | 3.52 | 0.0% |
| CPPI | 4x | 1000 | 0.3 s | 93.62 | -6.38% | 93.43 | 1.038 | no | 7.05% | 13 | 0.67 | 0.20 | 3.62 | 0.0% |
| CPPI | 5x | 200 | 0.3 s | 92.55 | -7.45% | 92.41 | 1.027 | no | 8.15% | 260 | 1.98 | 0.59 | 2.55 | 0.0% |
| CPPI | 5x | 1000 | 0.3 s | 92.86 | -7.14% | 92.67 | 1.030 | no | 7.91% | 13 | 0.83 | 0.25 | 2.86 | 0.0% |
| CPPI | 8x | 200 | 0.3 s | 90.76 | -9.24% | 90.71 | 1.008 | no | 10.09% | 644 | 4.85 | 1.45 | 0.76 | 0.0% |
| CPPI | 8x | 1000 | 0.3 s | 90.96 | -9.04% | 90.87 | 1.010 | no | 10.05% | 54 | 2.08 | 0.62 | 0.96 | 0.0% |
| CPPI | 10x | 200 | 0.3 s | 90.28 | -9.72% | 90.26 | 1.003 | no | 10.70% | 826 | 6.08 | 1.83 | 0.28 | 0.0% |
| CPPI | 10x | 1000 | 0.3 s | 90.50 | -9.50% | 90.46 | 1.005 | no | 10.47% | 70 | 2.76 | 0.83 | 0.50 | 0.0% |
| CPPI | 2x | 200 | 1 s | 96.21 | -3.79% | 96.06 | 1.067 | no | 4.19% | 24 | 0.27 | 0.08 | 6.21 | 0.0% |
| CPPI | 2x | 1000 | 1 s | 96.16 | -3.84% | 95.99 | 1.067 | no | 4.25% | 3 | 0.23 | 0.07 | 6.16 | 0.0% |
| CPPI | 3x | 200 | 1 s | 94.76 | -5.24% | 94.59 | 1.051 | no | 5.76% | 77 | 0.64 | 0.19 | 4.76 | 0.0% |
| CPPI | 3x | 1000 | 1 s | 94.81 | -5.19% | 94.62 | 1.051 | no | 5.74% | 6 | 0.40 | 0.12 | 4.81 | 0.0% |
| CPPI | 4x | 200 | 1 s | 93.58 | -6.42% | 93.41 | 1.038 | no | 7.05% | 150 | 1.19 | 0.36 | 3.58 | 0.0% |
| CPPI | 4x | 1000 | 1 s | 93.66 | -6.34% | 93.48 | 1.039 | no | 7.00% | 11 | 0.64 | 0.19 | 3.66 | 0.0% |
| CPPI | 5x | 200 | 1 s | 92.61 | -7.39% | 92.47 | 1.027 | no | 8.09% | 220 | 1.81 | 0.54 | 2.61 | 0.0% |
| CPPI | 5x | 1000 | 1 s | 92.81 | -7.19% | 92.62 | 1.029 | no | 7.97% | 15 | 0.87 | 0.26 | 2.81 | 0.0% |
| CPPI | 8x | 200 | 1 s | 90.81 | -9.19% | 90.75 | 1.008 | no | 10.04% | 523 | 4.47 | 1.34 | 0.81 | 0.0% |
| CPPI | 8x | 1000 | 1 s | 90.99 | -9.01% | 90.90 | 1.010 | no | 10.02% | 49 | 2.03 | 0.61 | 0.99 | 0.0% |
| CPPI | 10x | 200 | 1 s | 90.32 | -9.68% | 90.29 | 1.003 | no | 10.65% | 682 | 5.82 | 1.75 | 0.32 | 0.0% |
| CPPI | 10x | 1000 | 1 s | 90.53 | -9.47% | 90.48 | 1.005 | no | 10.46% | 61 | 2.45 | 0.73 | 0.53 | 0.0% |
| CPPI | 2x | 200 | 12 s | 96.20 | -3.80% | 96.04 | 1.067 | no | 4.20% | 20 | 0.27 | 0.08 | 6.20 | 0.0% |
| CPPI | 2x | 1000 | 12 s | 96.15 | -3.85% | 95.99 | 1.067 | no | 4.26% | 3 | 0.23 | 0.07 | 6.15 | 0.0% |
| CPPI | 3x | 200 | 12 s | 94.78 | -5.22% | 94.60 | 1.051 | no | 5.75% | 53 | 0.58 | 0.17 | 4.78 | 0.0% |
| CPPI | 3x | 1000 | 12 s | 94.78 | -5.22% | 94.60 | 1.051 | no | 5.77% | 6 | 0.41 | 0.12 | 4.78 | 0.0% |
| CPPI | 4x | 200 | 12 s | 93.59 | -6.41% | 93.42 | 1.038 | no | 7.03% | 104 | 1.08 | 0.33 | 3.59 | 0.0% |
| CPPI | 4x | 1000 | 12 s | 93.64 | -6.36% | 93.46 | 1.038 | no | 7.02% | 11 | 0.65 | 0.19 | 3.64 | 0.0% |
| CPPI | 5x | 200 | 12 s | 92.67 | -7.33% | 92.52 | 1.028 | no | 8.05% | 126 | 1.53 | 0.46 | 2.67 | 0.0% |
| CPPI | 5x | 1000 | 12 s | 92.82 | -7.18% | 92.63 | 1.029 | no | 7.95% | 12 | 0.83 | 0.25 | 2.82 | 0.0% |
| CPPI | 8x | 200 | 12 s | 90.93 | -9.07% | 90.86 | 1.010 | no | 9.96% | 249 | 3.57 | 1.07 | 0.93 | 0.0% |
| CPPI | 8x | 1000 | 12 s | 91.04 | -8.96% | 90.95 | 1.011 | no | 9.97% | 34 | 1.85 | 0.56 | 1.04 | 0.0% |
| CPPI | 10x | 200 | 12 s | 90.42 | -9.58% | 90.38 | 1.004 | no | 10.61% | 296 | 4.53 | 1.36 | 0.42 | 0.0% |
| CPPI | 10x | 1000 | 12 s | 90.50 | -9.50% | 90.45 | 1.005 | no | 10.49% | 50 | 2.51 | 0.75 | 0.50 | 0.0% |
| CPPI | 2x | 200 | 1 day | 95.81 | -4.19% | 95.71 | 1.063 | no | 4.44% | 1 | 0.20 | 0.06 | 5.81 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 95.81 | -4.19% | 95.71 | 1.063 | no | 4.44% | 1 | 0.20 | 0.06 | 5.81 | 0.0% |
| CPPI | 3x | 200 | 1 day | 93.71 | -6.29% | 93.57 | 1.040 | no | 6.65% | 1 | 0.30 | 0.09 | 3.71 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 93.71 | -6.29% | 93.57 | 1.040 | no | 6.65% | 1 | 0.30 | 0.09 | 3.71 | 0.0% |
| CPPI | 4x | 200 | 1 day | 91.61 | -8.39% | 91.43 | 1.016 | no | 8.87% | 1 | 0.40 | 0.12 | 1.61 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 91.61 | -8.39% | 91.43 | 1.016 | no | 8.87% | 1 | 0.40 | 0.12 | 1.61 | 0.0% |
| CPPI | 5x | 200 | 1 day | 89.52 | -10.48% | 89.28 | 0.992 | yes | 11.07% | 1 | 0.50 | 0.15 | 0.00 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 89.52 | -10.48% | 89.28 | 0.992 | yes | 11.07% | 1 | 0.50 | 0.15 | 0.00 | 0.0% |
| CPPI | 8x | 200 | 1 day | 83.23 | -16.77% | 82.85 | 0.921 | yes | 17.67% | 1 | 0.80 | 0.24 | 0.00 | 0.0% |
| CPPI | 8x | 1000 | 1 day | 83.23 | -16.77% | 82.85 | 0.921 | yes | 17.67% | 1 | 0.80 | 0.24 | 0.00 | 0.0% |
| CPPI | 10x | 200 | 1 day | 79.04 | -20.96% | 78.57 | 0.873 | yes | 22.06% | 1 | 1.00 | 0.30 | 0.00 | 0.0% |
| CPPI | 10x | 1000 | 1 day | 79.04 | -20.96% | 78.57 | 0.873 | yes | 22.06% | 1 | 1.00 | 0.30 | 0.00 | 0.0% |
| CPPI | 2x | 200 | 1 hour | 95.93 | -4.07% | 95.86 | 1.065 | no | 4.30% | 3 | 0.24 | 0.07 | 5.93 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 95.79 | -4.21% | 95.72 | 1.064 | no | 4.44% | 2 | 0.24 | 0.07 | 5.79 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 94.17 | -5.83% | 94.10 | 1.046 | no | 6.13% | 4 | 0.42 | 0.12 | 4.17 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 94.16 | -5.84% | 94.08 | 1.045 | no | 6.14% | 3 | 0.42 | 0.13 | 4.16 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 92.54 | -7.46% | 92.48 | 1.028 | no | 7.82% | 4 | 0.62 | 0.19 | 2.54 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 92.34 | -7.66% | 92.29 | 1.025 | no | 8.01% | 3 | 0.63 | 0.19 | 2.34 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 91.06 | -8.94% | 91.03 | 1.011 | no | 9.33% | 5 | 0.86 | 0.26 | 1.06 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 90.74 | -9.26% | 90.72 | 1.008 | no | 9.65% | 3 | 0.87 | 0.26 | 0.74 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 87.57 | -12.43% | 87.57 | 0.973 | yes | 12.99% | 5 | 1.48 | 0.44 | 0.00 | 3.3% |
| CPPI | 8x | 1000 | 1 hour | 86.83 | -13.17% | 86.83 | 0.965 | yes | 13.72% | 3 | 1.47 | 0.44 | 0.00 | 3.3% |
| CPPI | 10x | 200 | 1 hour | 85.98 | -14.02% | 85.98 | 0.955 | yes | 14.71% | 5 | 1.86 | 0.56 | 0.00 | 3.3% |
| CPPI | 10x | 1000 | 1 hour | 86.10 | -13.90% | 86.10 | 0.957 | yes | 14.58% | 4 | 1.86 | 0.56 | 0.00 | 3.3% |
| CPPI | 2x | 200 | 1 minute | 96.17 | -3.83% | 96.10 | 1.068 | no | 4.06% | 12 | 0.25 | 0.07 | 6.17 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 96.09 | -3.91% | 96.02 | 1.067 | no | 4.14% | 3 | 0.23 | 0.07 | 6.09 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 94.76 | -5.24% | 94.68 | 1.052 | no | 5.53% | 35 | 0.51 | 0.15 | 4.76 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 94.73 | -5.27% | 94.64 | 1.052 | no | 5.58% | 5 | 0.39 | 0.12 | 4.73 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 93.64 | -6.36% | 93.56 | 1.040 | no | 6.71% | 45 | 0.79 | 0.24 | 3.64 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 93.57 | -6.43% | 93.49 | 1.039 | no | 6.81% | 10 | 0.64 | 0.19 | 3.57 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 92.73 | -7.27% | 92.66 | 1.030 | no | 7.67% | 58 | 1.13 | 0.34 | 2.73 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 92.65 | -7.35% | 92.57 | 1.029 | no | 7.80% | 11 | 0.85 | 0.26 | 2.65 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 91.03 | -8.97% | 91.00 | 1.011 | no | 9.44% | 112 | 2.65 | 0.79 | 1.03 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 91.03 | -8.97% | 90.98 | 1.011 | no | 9.44% | 26 | 1.87 | 0.56 | 1.03 | 0.0% |
| CPPI | 10x | 200 | 1 minute | 90.50 | -9.50% | 90.48 | 1.005 | no | 10.02% | 121 | 3.37 | 1.01 | 0.50 | 0.0% |
| CPPI | 10x | 1000 | 1 minute | 90.52 | -9.48% | 90.50 | 1.006 | no | 10.01% | 35 | 2.40 | 0.72 | 0.52 | 0.0% |
| Buy and hold | - | - | - | 79.35 | -20.65% | 78.32 | 0.870 | yes | 22.66% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 95.87 | -4.13% | 95.66 | 1.063 | no | 4.58% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 93.80 | -6.20% | 93.50 | 1.039 | no | 6.86% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 91.74 | -8.26% | 91.33 | 1.015 | no | 9.13% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 89.67 | -10.33% | 89.16 | 0.991 | yes | 11.40% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 83.48 | -16.52% | 82.66 | 0.918 | yes | 18.18% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 79.35 | -20.65% | 78.32 | 0.870 | yes | 22.66% | 0 | 0.00 | - | - | - |

## Window: rally

- Bounds: 2026-03-28T10:00:00Z to 2026-04-11T10:00:00Z (end exclusive), unix 1774692000 to 1775901600.
- Rule: the 14-day window (start on a whole UTC hour, start >= 2025-11-25T00:00:00Z, i.e. launch day excluded) with the highest return; return 64.62%.
- Points: 20160 one-minute closes; opening close 0.02216, last close 0.03648.
- Realised volatility of 1-minute log returns: 0.1924% per minute, 7.30% per day, 139% annualised.

### What this shows

MON went from 0.02216 to 0.03648 (64.62%), realised volatility 7.30% per day (139% annualised). Buy and hold ended at 164.13 (64.13%), lowest value 97.41, maximum drawdown 12.64%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 123.77 (23.77%), lowest 99.12, 95 rebalances, fees 0.97; 4x ended at 132.99 (32.99%), lowest 98.67, 162 rebalances, fees 2.06; 5x ended at 141.31 (41.31%), lowest 98.28, 181 rebalances, fees 2.36; 8x ended at 153.63 (53.63%), lowest 97.22, 124 rebalances, fees 2.02; 10x ended at 162.61 (62.61%), lowest 97.46, 15 rebalances, fees 0.54. Value stayed at or above the floor of 90.00 in all 18 runs at band 500 bps and fee 30 bps. Largest fall over one check interval inside the window (rolling start): 1.91% over 1 minute, 4.86% over 1 hour, 11.50% over 1 day. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 114.87 (2x, 1 minute) to 163.99 (10x, 1 day). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: 0.16 to 6.29. No run spent time with zero exposure.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 115.80 | 15.80% | 99.48 | 1.105 | no | 4.50% | 6 | 0.34 | 0.10 | 25.80 | 0.0% |
| CPPI | 3x | 500 | 1 day | 127.37 | 27.37% | 99.01 | 1.100 | no | 7.81% | 12 | 1.00 | 0.30 | 37.37 | 0.0% |
| CPPI | 4x | 500 | 1 day | 139.99 | 39.99% | 98.54 | 1.095 | no | 12.14% | 11 | 1.49 | 0.45 | 49.99 | 0.0% |
| CPPI | 5x | 500 | 1 day | 146.69 | 46.69% | 97.99 | 1.089 | no | 12.64% | 10 | 1.71 | 0.51 | 56.69 | 0.0% |
| CPPI | 8x | 500 | 1 day | 156.38 | 56.38% | 96.45 | 1.072 | no | 12.64% | 4 | 1.62 | 0.49 | 66.38 | 0.0% |
| CPPI | 10x | 500 | 1 day | 163.99 | 63.99% | 97.41 | 1.082 | no | 12.64% | 3 | 1.11 | 0.33 | 73.99 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 115.01 | 15.01% | 99.42 | 1.105 | no | 4.61% | 18 | 0.52 | 0.16 | 25.01 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 125.38 | 25.38% | 99.11 | 1.101 | no | 8.35% | 48 | 2.18 | 0.66 | 35.38 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 136.51 | 36.51% | 98.71 | 1.097 | no | 12.53% | 64 | 3.94 | 1.18 | 46.51 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 146.92 | 46.92% | 98.40 | 1.093 | no | 12.64% | 53 | 3.74 | 1.12 | 56.92 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 156.96 | 56.96% | 97.27 | 1.081 | no | 12.64% | 36 | 3.61 | 1.08 | 66.96 | 0.0% |
| CPPI | 10x | 500 | 1 hour | 163.31 | 63.31% | 97.23 | 1.080 | no | 12.64% | 5 | 1.31 | 0.39 | 73.31 | 0.0% |
| CPPI | 2x | 500 | 1 minute | 114.87 | 14.87% | 99.42 | 1.105 | no | 4.62% | 26 | 0.59 | 0.18 | 24.87 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 123.77 | 23.77% | 99.12 | 1.101 | no | 8.36% | 95 | 3.22 | 0.97 | 33.77 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 132.99 | 32.99% | 98.67 | 1.096 | no | 11.95% | 162 | 6.86 | 2.06 | 42.99 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 141.31 | 41.31% | 98.28 | 1.092 | no | 12.37% | 181 | 7.85 | 2.36 | 51.31 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 153.63 | 53.63% | 97.22 | 1.080 | no | 12.34% | 124 | 6.75 | 2.02 | 63.63 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 162.61 | 62.61% | 97.46 | 1.083 | no | 12.56% | 15 | 1.80 | 0.54 | 72.61 | 0.0% |
| Buy and hold | - | - | - | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 112.83 | 12.83% | 99.48 | 1.105 | no | 3.45% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 119.24 | 19.24% | 99.22 | 1.102 | no | 4.95% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 125.65 | 25.65% | 98.96 | 1.100 | no | 6.32% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 132.06 | 32.06% | 98.70 | 1.097 | no | 7.59% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 151.30 | 51.30% | 97.92 | 1.088 | no | 10.84% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 115.96 | 15.96% | 99.53 | 1.106 | no | 4.52% | 6 | 0.34 | 0.02 | 25.96 | 0.0% |
| CPPI | 3x | 500 | 1 day | 127.96 | 27.96% | 99.08 | 1.101 | no | 7.89% | 12 | 1.01 | 0.05 | 37.96 | 0.0% |
| CPPI | 4x | 500 | 1 day | 141.00 | 41.00% | 98.62 | 1.096 | no | 12.27% | 11 | 1.51 | 0.08 | 51.00 | 0.0% |
| CPPI | 5x | 500 | 1 day | 147.67 | 47.67% | 98.10 | 1.090 | no | 12.24% | 7 | 1.49 | 0.07 | 57.67 | 0.0% |
| CPPI | 8x | 500 | 1 day | 158.05 | 58.05% | 96.69 | 1.074 | no | 12.64% | 5 | 1.59 | 0.08 | 68.05 | 0.0% |
| CPPI | 10x | 500 | 1 day | 164.54 | 64.54% | 97.65 | 1.085 | no | 12.64% | 1 | 1.00 | 0.05 | 74.54 | 0.0% |
| CPPI | 2x | 500 | 1 hour | 115.25 | 15.25% | 99.47 | 1.105 | no | 4.64% | 18 | 0.52 | 0.03 | 25.25 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 126.44 | 26.44% | 99.18 | 1.102 | no | 8.45% | 47 | 2.22 | 0.11 | 36.44 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 139.32 | 39.32% | 98.83 | 1.098 | no | 12.43% | 57 | 3.57 | 0.18 | 49.32 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 149.04 | 49.04% | 98.54 | 1.095 | no | 12.18% | 44 | 3.01 | 0.15 | 59.04 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 160.34 | 60.34% | 97.57 | 1.084 | no | 12.64% | 27 | 2.81 | 0.14 | 70.34 | 0.0% |
| CPPI | 10x | 500 | 1 hour | 164.37 | 64.37% | 97.55 | 1.084 | no | 12.64% | 3 | 1.12 | 0.06 | 74.37 | 0.0% |
| CPPI | 2x | 500 | 1 minute | 115.16 | 15.16% | 99.47 | 1.105 | no | 4.65% | 26 | 0.60 | 0.03 | 25.16 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 124.97 | 24.97% | 99.17 | 1.102 | no | 8.46% | 101 | 3.47 | 0.17 | 34.97 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 137.70 | 37.70% | 98.82 | 1.098 | no | 11.80% | 150 | 6.07 | 0.30 | 47.70 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 147.59 | 47.59% | 98.57 | 1.095 | no | 12.64% | 149 | 6.95 | 0.35 | 57.59 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 158.35 | 58.35% | 97.71 | 1.086 | no | 12.33% | 84 | 4.93 | 0.25 | 68.35 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 164.14 | 64.14% | 97.82 | 1.087 | no | 12.64% | 11 | 1.53 | 0.08 | 74.14 | 0.0% |
| Buy and hold | - | - | - | 164.54 | 64.54% | 97.65 | 1.085 | no | 12.64% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 112.91 | 12.91% | 99.53 | 1.106 | no | 3.46% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 119.36 | 19.36% | 99.29 | 1.103 | no | 4.96% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 125.82 | 25.82% | 99.06 | 1.101 | no | 6.33% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 132.27 | 32.27% | 98.82 | 1.098 | no | 7.60% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 151.63 | 51.63% | 98.12 | 1.090 | no | 10.84% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 164.54 | 64.54% | 97.65 | 1.085 | no | 12.64% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 1 day | 115.47 | 15.47% | 99.41 | 1.105 | no | 4.50% | 13 | 0.40 | 0.12 | 25.47 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 115.44 | 15.44% | 99.48 | 1.105 | no | 4.22% | 4 | 0.31 | 0.09 | 25.44 | 0.0% |
| CPPI | 3x | 200 | 1 day | 127.62 | 27.62% | 99.01 | 1.100 | no | 8.00% | 13 | 1.00 | 0.30 | 37.62 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 127.92 | 27.92% | 99.22 | 1.102 | no | 7.90% | 7 | 0.85 | 0.26 | 37.92 | 0.0% |
| CPPI | 4x | 200 | 1 day | 140.36 | 40.36% | 98.54 | 1.095 | no | 12.21% | 12 | 1.50 | 0.45 | 50.36 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 139.78 | 39.78% | 98.54 | 1.095 | no | 11.92% | 8 | 1.23 | 0.37 | 49.78 | 0.0% |
| CPPI | 5x | 200 | 1 day | 147.19 | 47.19% | 97.99 | 1.089 | no | 12.64% | 11 | 1.70 | 0.51 | 57.19 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 146.23 | 46.23% | 97.99 | 1.089 | no | 12.04% | 7 | 1.47 | 0.44 | 56.23 | 0.0% |
| CPPI | 8x | 200 | 1 day | 156.95 | 56.95% | 96.45 | 1.072 | no | 12.64% | 5 | 1.62 | 0.49 | 66.95 | 0.0% |
| CPPI | 8x | 1000 | 1 day | 156.38 | 56.38% | 96.45 | 1.072 | no | 12.64% | 4 | 1.62 | 0.49 | 66.38 | 0.0% |
| CPPI | 10x | 200 | 1 day | 163.99 | 63.99% | 97.41 | 1.082 | no | 12.64% | 3 | 1.11 | 0.33 | 73.99 | 0.0% |
| CPPI | 10x | 1000 | 1 day | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 1 | 1.00 | 0.30 | 74.13 | 0.0% |
| CPPI | 2x | 200 | 1 hour | 114.91 | 14.91% | 99.44 | 1.105 | no | 4.73% | 61 | 0.80 | 0.24 | 24.91 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 114.96 | 14.96% | 99.48 | 1.105 | no | 4.35% | 6 | 0.37 | 0.11 | 24.96 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 124.43 | 24.43% | 99.10 | 1.101 | no | 8.81% | 138 | 3.34 | 1.00 | 34.43 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 125.69 | 25.69% | 99.03 | 1.100 | no | 7.74% | 17 | 1.33 | 0.40 | 35.69 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 135.09 | 35.09% | 98.73 | 1.097 | no | 13.02% | 150 | 5.45 | 1.64 | 45.09 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 139.24 | 39.24% | 98.74 | 1.097 | no | 12.39% | 24 | 2.38 | 0.72 | 49.24 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 144.88 | 44.88% | 98.34 | 1.093 | no | 12.64% | 135 | 5.55 | 1.66 | 54.88 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 146.91 | 46.91% | 98.35 | 1.093 | no | 12.64% | 21 | 2.64 | 0.79 | 56.91 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 156.50 | 56.50% | 97.19 | 1.080 | no | 12.64% | 61 | 4.24 | 1.27 | 66.50 | 0.0% |
| CPPI | 8x | 1000 | 1 hour | 159.07 | 59.07% | 97.32 | 1.081 | no | 12.64% | 11 | 2.30 | 0.69 | 69.07 | 0.0% |
| CPPI | 10x | 200 | 1 hour | 163.48 | 63.48% | 97.29 | 1.081 | no | 12.64% | 8 | 1.30 | 0.39 | 73.48 | 0.0% |
| CPPI | 10x | 1000 | 1 hour | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 1 | 1.00 | 0.30 | 74.13 | 0.0% |
| CPPI | 2x | 200 | 1 minute | 114.59 | 14.59% | 99.45 | 1.105 | no | 4.64% | 146 | 1.23 | 0.37 | 24.59 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 114.62 | 14.62% | 99.48 | 1.105 | no | 4.33% | 8 | 0.41 | 0.12 | 24.62 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 121.33 | 21.33% | 99.04 | 1.100 | no | 8.22% | 522 | 7.31 | 2.19 | 31.33 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 124.99 | 24.99% | 99.01 | 1.100 | no | 8.40% | 25 | 1.81 | 0.54 | 34.99 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 128.04 | 28.04% | 98.55 | 1.095 | no | 11.72% | 833 | 14.58 | 4.38 | 38.04 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 133.62 | 33.62% | 98.58 | 1.095 | no | 12.11% | 45 | 3.59 | 1.08 | 43.62 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 130.95 | 30.95% | 98.01 | 1.089 | no | 12.87% | 1054 | 20.60 | 6.18 | 40.95 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 143.74 | 43.74% | 98.37 | 1.093 | no | 12.03% | 42 | 3.68 | 1.11 | 53.74 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 146.38 | 46.38% | 95.86 | 1.065 | no | 12.64% | 747 | 17.28 | 5.18 | 56.38 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 158.31 | 58.31% | 97.79 | 1.087 | no | 12.30% | 16 | 2.25 | 0.67 | 68.31 | 0.0% |
| CPPI | 10x | 200 | 1 minute | 160.76 | 60.76% | 97.07 | 1.079 | no | 12.64% | 151 | 4.98 | 1.50 | 70.76 | 0.0% |
| CPPI | 10x | 1000 | 1 minute | 157.55 | 57.55% | 97.54 | 1.084 | no | 11.82% | 4 | 1.29 | 0.39 | 67.55 | 0.0% |
| Buy and hold | - | - | - | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 112.83 | 12.83% | 99.48 | 1.105 | no | 3.45% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 119.24 | 19.24% | 99.22 | 1.102 | no | 4.95% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 125.65 | 25.65% | 98.96 | 1.100 | no | 6.32% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 132.06 | 32.06% | 98.70 | 1.097 | no | 7.59% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 151.30 | 51.30% | 97.92 | 1.088 | no | 10.84% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 0 | 0.00 | - | - | - |

## Window: chop

- Bounds: 2026-01-30T13:00:00Z to 2026-02-13T13:00:00Z (end exclusive), unix 1769778000 to 1770987600.
- Rule: among 14-day windows (same candidates) with absolute return below 5%, the one with the highest realised volatility; return 1.13%, 1m volatility 0.2284% per minute.
- Points: 20160 one-minute closes; opening close 0.02129, last close 0.02153.
- Realised volatility of 1-minute log returns: 0.2284% per minute, 8.67% per day, 166% annualised.

### What this shows

MON went from 0.02129 to 0.02153 (1.13%), realised volatility 8.67% per day (166% annualised). Buy and hold ended at 100.82 (0.82%), lowest value 75.16, maximum drawdown 24.79%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 96.68 (-3.32%), lowest 93.26, 152 rebalances, fees 0.50; 4x ended at 94.43 (-5.57%), lowest 91.84, 295 rebalances, fees 0.91; 5x ended at 92.36 (-7.64%), lowest 90.85, 471 rebalances, fees 1.26; 8x ended at 90.09 (-9.91%), lowest 90.03, 1198 rebalances, fees 1.66; 10x ended at 90.00 (-10.00%), lowest 90.00, 1711 rebalances, fees 1.77. Value fell below the floor of 90.00 in 2 of 18 runs at band 500 bps and fee 30 bps (by multiplier: 2x: 0 of 3, 3x: 0 of 3, 4x: 0 of 3, 5x: 0 of 3, 8x: 1 of 3, 10x: 1 of 3). The lowest value was 85.80 (0.953 of the floor) at 10x, 1 day checks. Largest fall over one check interval inside the window (rolling start): 2.23% over 1 minute, 9.12% over 1 hour, 18.74% over 1 day. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 89.32 (10x, 1 day) to 99.56 (2x, 1 day). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: 0.05 to 1.04. 1 of 18 runs spent time with zero exposure (up to 89.6% of the window, 10x, 1 day); after the cushion is gone the position stays in the safe asset.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 99.56 | -0.44% | 95.35 | 1.059 | no | 4.63% | 7 | 0.28 | 0.08 | 9.56 | 0.0% |
| CPPI | 3x | 500 | 1 day | 98.16 | -1.84% | 93.51 | 1.039 | no | 6.47% | 11 | 0.57 | 0.17 | 8.16 | 0.0% |
| CPPI | 4x | 500 | 1 day | 96.36 | -3.64% | 91.98 | 1.022 | no | 7.99% | 12 | 0.86 | 0.26 | 6.36 | 0.0% |
| CPPI | 5x | 500 | 1 day | 94.31 | -5.69% | 90.47 | 1.005 | no | 9.50% | 13 | 1.12 | 0.34 | 4.31 | 0.0% |
| CPPI | 8x | 500 | 1 day | 90.07 | -9.93% | 87.08 | 0.968 | yes | 12.87% | 13 | 1.57 | 0.47 | 0.07 | 0.0% |
| CPPI | 10x | 500 | 1 day | 89.32 | -10.68% | 85.80 | 0.953 | yes | 14.14% | 3 | 1.90 | 0.57 | 0.00 | 89.6% |
| CPPI | 2x | 500 | 1 hour | 99.25 | -0.75% | 95.40 | 1.060 | no | 4.54% | 22 | 0.39 | 0.12 | 9.25 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 97.33 | -2.67% | 93.59 | 1.040 | no | 6.33% | 58 | 1.05 | 0.32 | 7.33 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 95.46 | -4.54% | 92.37 | 1.026 | no | 7.52% | 90 | 1.74 | 0.52 | 5.46 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 93.57 | -6.43% | 91.40 | 1.016 | no | 8.46% | 118 | 2.32 | 0.70 | 3.57 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 90.50 | -9.50% | 90.16 | 1.002 | no | 9.62% | 180 | 2.96 | 0.89 | 0.50 | 0.0% |
| CPPI | 10x | 500 | 1 hour | 90.06 | -9.94% | 90.02 | 1.000 | no | 9.71% | 207 | 3.02 | 0.91 | 0.06 | 0.0% |
| CPPI | 2x | 500 | 1 minute | 99.10 | -0.90% | 95.27 | 1.059 | no | 4.68% | 36 | 0.47 | 0.14 | 9.10 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 96.68 | -3.32% | 93.26 | 1.036 | no | 6.65% | 152 | 1.66 | 0.50 | 6.68 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 94.43 | -5.57% | 91.84 | 1.020 | no | 8.05% | 295 | 3.04 | 0.91 | 4.43 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 92.36 | -7.64% | 90.85 | 1.009 | no | 9.01% | 471 | 4.21 | 1.26 | 2.36 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.09 | -9.91% | 90.03 | 1.000 | no | 9.75% | 1198 | 5.54 | 1.66 | 0.09 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 9.73% | 1711 | 5.89 | 1.77 | 0.00 | 0.0% |
| Buy and hold | - | - | - | 100.82 | 0.82% | 75.16 | 0.835 | yes | 24.79% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 100.16 | 0.16% | 95.03 | 1.056 | no | 4.96% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 100.25 | 0.25% | 92.55 | 1.028 | no | 7.43% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 100.33 | 0.33% | 90.06 | 1.001 | no | 9.91% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 100.41 | 0.41% | 87.58 | 0.973 | yes | 12.39% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 100.66 | 0.66% | 80.13 | 0.890 | yes | 19.83% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 100.82 | 0.82% | 75.16 | 0.835 | yes | 24.79% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 99.63 | -0.37% | 95.39 | 1.060 | no | 4.64% | 7 | 0.28 | 0.01 | 9.63 | 0.0% |
| CPPI | 3x | 500 | 1 day | 98.33 | -1.67% | 93.57 | 1.040 | no | 6.48% | 11 | 0.57 | 0.03 | 8.33 | 0.0% |
| CPPI | 4x | 500 | 1 day | 96.61 | -3.39% | 92.02 | 1.022 | no | 8.04% | 12 | 0.87 | 0.04 | 6.61 | 0.0% |
| CPPI | 5x | 500 | 1 day | 94.66 | -5.34% | 90.50 | 1.006 | no | 9.58% | 12 | 1.12 | 0.06 | 4.66 | 0.0% |
| CPPI | 8x | 500 | 1 day | 90.17 | -9.83% | 87.07 | 0.967 | yes | 13.06% | 14 | 1.61 | 0.08 | 0.17 | 0.0% |
| CPPI | 10x | 500 | 1 day | 89.52 | -10.48% | 85.72 | 0.952 | yes | 14.44% | 3 | 1.90 | 0.09 | 0.00 | 89.6% |
| CPPI | 2x | 500 | 1 hour | 99.36 | -0.64% | 95.45 | 1.061 | no | 4.54% | 22 | 0.39 | 0.02 | 9.36 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 97.66 | -2.34% | 93.69 | 1.041 | no | 6.30% | 56 | 1.05 | 0.05 | 7.66 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 95.92 | -4.08% | 92.47 | 1.027 | no | 7.51% | 89 | 1.79 | 0.09 | 5.92 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 94.16 | -5.84% | 91.52 | 1.017 | no | 8.45% | 118 | 2.45 | 0.12 | 4.16 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 90.82 | -9.18% | 90.25 | 1.003 | no | 9.72% | 181 | 3.29 | 0.16 | 0.82 | 0.0% |
| CPPI | 10x | 500 | 1 hour | 90.16 | -9.84% | 90.04 | 1.000 | no | 9.92% | 205 | 3.34 | 0.17 | 0.16 | 0.0% |
| CPPI | 2x | 500 | 1 minute | 99.23 | -0.77% | 95.32 | 1.059 | no | 4.67% | 36 | 0.47 | 0.02 | 9.23 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 97.06 | -2.94% | 93.39 | 1.038 | no | 6.60% | 161 | 1.77 | 0.09 | 7.06 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 95.22 | -4.78% | 92.10 | 1.023 | no | 7.88% | 300 | 3.35 | 0.17 | 5.22 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 93.39 | -6.61% | 91.13 | 1.013 | no | 8.84% | 472 | 4.82 | 0.24 | 3.39 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.40 | -9.60% | 90.10 | 1.001 | no | 9.86% | 1199 | 7.41 | 0.37 | 0.40 | 0.0% |
| CPPI | 10x | 500 | 1 minute | 90.06 | -9.94% | 90.01 | 1.000 | no | 9.94% | 1720 | 7.92 | 0.40 | 0.06 | 0.0% |
| Buy and hold | - | - | - | 101.08 | 1.08% | 75.35 | 0.837 | yes | 24.79% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 100.22 | 0.22% | 95.07 | 1.056 | no | 4.97% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 100.32 | 0.32% | 92.60 | 1.029 | no | 7.45% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 100.43 | 0.43% | 90.14 | 1.002 | no | 9.93% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 100.54 | 0.54% | 87.67 | 0.974 | yes | 12.41% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 100.86 | 0.86% | 80.28 | 0.892 | yes | 19.84% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 101.08 | 1.08% | 75.35 | 0.837 | yes | 24.79% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 1 day | 99.44 | -0.56% | 95.31 | 1.059 | no | 4.68% | 12 | 0.31 | 0.09 | 9.44 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 99.55 | -0.45% | 95.36 | 1.060 | no | 4.62% | 2 | 0.23 | 0.07 | 9.55 | 0.0% |
| CPPI | 3x | 200 | 1 day | 98.08 | -1.92% | 93.47 | 1.039 | no | 6.51% | 14 | 0.59 | 0.18 | 8.08 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 98.45 | -1.55% | 93.57 | 1.040 | no | 6.41% | 7 | 0.52 | 0.16 | 8.45 | 0.0% |
| CPPI | 4x | 200 | 1 day | 96.27 | -3.73% | 91.98 | 1.022 | no | 7.99% | 14 | 0.88 | 0.26 | 6.27 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 96.60 | -3.40% | 91.98 | 1.022 | no | 7.99% | 10 | 0.83 | 0.25 | 6.60 | 0.0% |
| CPPI | 5x | 200 | 1 day | 94.25 | -5.75% | 90.47 | 1.005 | no | 9.50% | 14 | 1.13 | 0.34 | 4.25 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 94.40 | -5.60% | 90.47 | 1.005 | no | 9.50% | 11 | 1.09 | 0.33 | 4.40 | 0.0% |
| CPPI | 8x | 200 | 1 day | 90.07 | -9.93% | 87.08 | 0.968 | yes | 12.87% | 13 | 1.57 | 0.47 | 0.07 | 0.0% |
| CPPI | 8x | 1000 | 1 day | 90.08 | -9.92% | 87.08 | 0.968 | yes | 12.87% | 12 | 1.57 | 0.47 | 0.08 | 0.0% |
| CPPI | 10x | 200 | 1 day | 89.32 | -10.68% | 85.80 | 0.953 | yes | 14.14% | 3 | 1.90 | 0.57 | 0.00 | 89.6% |
| CPPI | 10x | 1000 | 1 day | 89.32 | -10.68% | 85.80 | 0.953 | yes | 14.14% | 3 | 1.90 | 0.57 | 0.00 | 89.6% |
| CPPI | 2x | 200 | 1 hour | 99.08 | -0.92% | 95.37 | 1.060 | no | 4.57% | 80 | 0.55 | 0.17 | 9.08 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 99.12 | -0.88% | 95.28 | 1.059 | no | 4.71% | 8 | 0.33 | 0.10 | 9.12 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 97.27 | -2.73% | 93.62 | 1.040 | no | 6.29% | 145 | 1.36 | 0.41 | 7.27 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 97.70 | -2.30% | 93.70 | 1.041 | no | 6.22% | 22 | 0.78 | 0.23 | 7.70 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 95.24 | -4.76% | 92.30 | 1.026 | no | 7.59% | 186 | 2.13 | 0.64 | 5.24 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 95.83 | -4.17% | 92.33 | 1.026 | no | 7.55% | 39 | 1.33 | 0.40 | 5.83 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 93.34 | -6.66% | 91.32 | 1.015 | no | 8.54% | 214 | 2.71 | 0.81 | 3.34 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 93.70 | -6.30% | 91.47 | 1.016 | no | 8.39% | 58 | 1.95 | 0.58 | 3.70 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 90.48 | -9.52% | 90.16 | 1.002 | no | 9.63% | 264 | 3.20 | 0.96 | 0.48 | 0.0% |
| CPPI | 8x | 1000 | 1 hour | 90.57 | -9.43% | 90.18 | 1.002 | no | 9.60% | 110 | 2.72 | 0.82 | 0.57 | 0.0% |
| CPPI | 10x | 200 | 1 hour | 90.07 | -9.93% | 90.02 | 1.000 | no | 9.71% | 277 | 3.16 | 0.95 | 0.07 | 0.0% |
| CPPI | 10x | 1000 | 1 hour | 90.07 | -9.93% | 90.02 | 1.000 | no | 9.71% | 130 | 2.79 | 0.84 | 0.07 | 0.0% |
| CPPI | 2x | 200 | 1 minute | 98.88 | -1.12% | 95.21 | 1.058 | no | 4.73% | 210 | 0.87 | 0.26 | 8.88 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 99.16 | -0.84% | 95.47 | 1.061 | no | 4.48% | 10 | 0.34 | 0.10 | 9.16 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 96.45 | -3.55% | 93.17 | 1.035 | no | 6.75% | 687 | 2.98 | 0.89 | 6.45 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 97.22 | -2.78% | 93.55 | 1.039 | no | 6.36% | 38 | 0.96 | 0.29 | 7.22 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 93.64 | -6.36% | 91.58 | 1.018 | no | 8.31% | 1323 | 5.36 | 1.61 | 3.64 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 94.72 | -5.28% | 91.83 | 1.020 | no | 8.06% | 86 | 1.88 | 0.56 | 4.72 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 91.60 | -8.40% | 90.63 | 1.007 | no | 9.23% | 1999 | 6.91 | 2.07 | 1.60 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 92.83 | -7.17% | 90.94 | 1.010 | no | 8.93% | 139 | 2.65 | 0.79 | 2.83 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 90.02 | -9.98% | 90.01 | 1.000 | no | 9.77% | 4190 | 7.65 | 2.29 | 0.02 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 90.17 | -9.83% | 90.05 | 1.001 | no | 9.73% | 388 | 4.01 | 1.20 | 0.17 | 0.0% |
| CPPI | 10x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 9.73% | 5489 | 7.92 | 2.38 | 0.00 | 0.0% |
| CPPI | 10x | 1000 | 1 minute | 90.01 | -9.99% | 90.00 | 1.000 | no | 9.73% | 582 | 4.56 | 1.37 | 0.01 | 0.0% |
| Buy and hold | - | - | - | 100.82 | 0.82% | 75.16 | 0.835 | yes | 24.79% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 100.16 | 0.16% | 95.03 | 1.056 | no | 4.96% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 100.25 | 0.25% | 92.55 | 1.028 | no | 7.43% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 100.33 | 0.33% | 90.06 | 1.001 | no | 9.91% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 100.41 | 0.41% | 87.58 | 0.973 | yes | 12.39% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 100.66 | 0.66% | 80.13 | 0.890 | yes | 19.83% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 100.82 | 0.82% | 75.16 | 0.835 | yes | 24.79% | 0 | 0.00 | - | - | - |

## Window: full

- Bounds: 2025-11-24T15:00:00Z to 2026-12-05T08:00:00Z (end exclusive), unix 1763996400 to 1796457600.
- Rule: the whole 1-minute history in data/mon-usd-1m.csv (the opening point is the close of the earliest candle after the listing, 2025-11-24 15:00 UTC; the 0.005 auction open is not used).
- Points: 541020 one-minute closes; opening close 0.02542, last close 0.00798.
- Realised volatility of 1-minute log returns: 0.1808% per minute, 6.86% per day, 131% annualised.

### What this shows

MON went from 0.02542 to 0.00798 (-68.61%), realised volatility 6.86% per day (131% annualised). Buy and hold ended at 31.30 (-68.70%), lowest value 26.94, maximum drawdown 86.04%. With 1-minute checks, band 500 bps and fee 30 bps: 3x ended at 90.00 (-10.00%), lowest 90.00, 2242 rebalances, fees 3.72; 4x ended at 90.00 (-10.00%), lowest 90.00, 4501 rebalances, fees 4.69; 5x ended at 90.00 (-10.00%), lowest 90.00, 7325 rebalances, fees 4.93; 8x ended at 90.00 (-10.00%), lowest 90.00, 8718 rebalances, fees 4.71; 10x ended at 90.00 (-10.00%), lowest 90.00, 5915 rebalances, fees 4.77. Value fell below the floor of 90.00 in 3 of 18 runs at band 500 bps and fee 30 bps (by multiplier: 2x: 0 of 3, 3x: 0 of 3, 4x: 0 of 3, 5x: 1 of 3, 8x: 1 of 3, 10x: 1 of 3). The lowest value was 84.46 (0.938 of the floor) at 8x, 1 day checks. Largest fall over one check interval inside the window (rolling start): 5.74% over 1 minute, 17.97% over 1 hour, 27.36% over 1 day. A multiplier m survives a fall r between two checks only if m * (1 + band) * (r + fee * (1 - r)) is at most 1. Final value ranged from 89.27 (10x, 1 day) to 90.22 (2x, 1 day). Final value at fee 5 bps minus final value at fee 30 bps, same parameters: -0.01 to 0.04. 6 of 18 runs spent time with zero exposure (up to 94.6% of the window, 10x, 1 day); after the cushion is gone the position stays in the safe asset.

### Band 500 bps, fee 30 bps (headline)

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 90.22 | -9.78% | 90.16 | 1.002 | no | 26.01% | 140 | 1.50 | 0.45 | 0.22 | 0.0% |
| CPPI | 3x | 500 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 34.78% | 242 | 2.53 | 0.76 | 0.00 | 0.0% |
| CPPI | 4x | 500 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.36% | 283 | 2.47 | 0.74 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 day | 90.00 | -10.00% | 89.71 | 0.997 | yes | 47.32% | 309 | 2.49 | 0.75 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 day | 90.00 | -10.00% | 84.46 | 0.938 | yes | 54.84% | 13 | 2.67 | 0.80 | 0.00 | 93.8% |
| CPPI | 10x | 500 | 1 day | 89.27 | -10.73% | 87.19 | 0.969 | yes | 54.84% | 4 | 1.90 | 0.57 | 0.00 | 94.6% |
| CPPI | 2x | 500 | 1 hour | 90.17 | -9.83% | 90.12 | 1.001 | no | 25.71% | 390 | 2.82 | 0.84 | 0.17 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 33.40% | 1127 | 6.81 | 2.04 | 0.00 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.30% | 1803 | 6.86 | 2.06 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 48.24% | 2409 | 5.55 | 1.67 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 51.66% | 2554 | 7.30 | 2.19 | 0.00 | 27.0% |
| CPPI | 10x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 52.10% | 1837 | 7.19 | 2.16 | 0.00 | 61.5% |
| CPPI | 2x | 500 | 1 minute | 90.16 | -9.84% | 90.12 | 1.001 | no | 25.66% | 579 | 3.69 | 1.11 | 0.16 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 32.62% | 2242 | 12.40 | 3.72 | 0.00 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 38.75% | 4501 | 15.65 | 4.69 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 43.19% | 7325 | 16.42 | 4.93 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 49.33% | 8718 | 15.71 | 4.71 | 0.00 | 28.0% |
| CPPI | 10x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 49.46% | 5915 | 15.91 | 4.77 | 0.00 | 82.4% |
| Buy and hold | - | - | - | 31.30 | -68.70% | 26.94 | 0.299 | yes | 86.04% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 86.26 | -13.74% | 85.39 | 0.949 | yes | 28.01% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 79.39 | -20.61% | 78.08 | 0.868 | yes | 38.96% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 72.52 | -27.48% | 70.78 | 0.786 | yes | 48.42% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 65.65 | -34.35% | 63.47 | 0.705 | yes | 56.68% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 45.04 | -54.96% | 41.56 | 0.462 | yes | 76.18% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 31.30 | -68.70% | 26.94 | 0.299 | yes | 86.04% | 0 | 0.00 | - | - | - |

### Band 500 bps, fee 5 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 500 | 1 day | 90.24 | -9.76% | 90.17 | 1.002 | no | 26.12% | 140 | 1.53 | 0.08 | 0.24 | 0.0% |
| CPPI | 3x | 500 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 35.00% | 239 | 2.61 | 0.13 | 0.00 | 0.0% |
| CPPI | 4x | 500 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.58% | 282 | 2.55 | 0.13 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 day | 90.00 | -10.00% | 89.87 | 0.999 | yes | 47.47% | 310 | 2.59 | 0.13 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 day | 89.99 | -10.01% | 84.67 | 0.941 | yes | 54.84% | 13 | 2.69 | 0.13 | 0.00 | 93.8% |
| CPPI | 10x | 500 | 1 day | 89.31 | -10.69% | 87.41 | 0.971 | yes | 54.84% | 4 | 1.89 | 0.09 | 0.00 | 94.6% |
| CPPI | 2x | 500 | 1 hour | 90.19 | -9.81% | 90.14 | 1.002 | no | 25.93% | 394 | 2.93 | 0.15 | 0.19 | 0.0% |
| CPPI | 3x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 34.08% | 1128 | 7.33 | 0.37 | 0.00 | 0.0% |
| CPPI | 4x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.68% | 1805 | 7.31 | 0.37 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 48.57% | 2394 | 6.18 | 0.31 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 51.50% | 3343 | 9.79 | 0.49 | 0.00 | 13.6% |
| CPPI | 10x | 500 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 52.43% | 2306 | 9.41 | 0.47 | 0.00 | 52.2% |
| CPPI | 2x | 500 | 1 minute | 90.18 | -9.82% | 90.13 | 1.001 | no | 25.98% | 595 | 3.88 | 0.19 | 0.18 | 0.0% |
| CPPI | 3x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 34.13% | 2251 | 13.50 | 0.68 | 0.00 | 0.0% |
| CPPI | 4x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.37% | 4519 | 16.99 | 0.85 | 0.00 | 0.0% |
| CPPI | 5x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 45.60% | 7312 | 18.64 | 0.93 | 0.00 | 0.0% |
| CPPI | 8x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 50.51% | 11664 | 23.07 | 1.15 | 0.00 | 2.9% |
| CPPI | 10x | 500 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 50.75% | 10547 | 25.95 | 1.30 | 0.00 | 67.3% |
| Buy and hold | - | - | - | 31.38 | -68.62% | 27.01 | 0.300 | yes | 86.04% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 86.28 | -13.72% | 85.40 | 0.949 | yes | 28.06% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 79.41 | -20.59% | 78.10 | 0.868 | yes | 39.01% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 72.55 | -27.45% | 70.80 | 0.787 | yes | 48.47% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 65.69 | -34.31% | 63.51 | 0.706 | yes | 56.73% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 45.10 | -54.90% | 41.61 | 0.462 | yes | 76.20% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 31.38 | -68.62% | 27.01 | 0.300 | yes | 86.04% | 0 | 0.00 | - | - | - |

### Bands 200 and 1000 bps, fee 30 bps

| Strategy | Multiplier | Band (bps) | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 200 | 1 day | 90.22 | -9.78% | 90.16 | 1.002 | no | 26.01% | 263 | 1.77 | 0.53 | 0.22 | 0.0% |
| CPPI | 2x | 1000 | 1 day | 90.21 | -9.79% | 90.15 | 1.002 | no | 26.01% | 66 | 1.16 | 0.35 | 0.21 | 0.0% |
| CPPI | 3x | 200 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 34.78% | 322 | 2.66 | 0.80 | 0.00 | 0.0% |
| CPPI | 3x | 1000 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 34.78% | 146 | 2.34 | 0.70 | 0.00 | 0.0% |
| CPPI | 4x | 200 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.36% | 338 | 2.47 | 0.74 | 0.00 | 0.0% |
| CPPI | 4x | 1000 | 1 day | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.36% | 201 | 2.36 | 0.71 | 0.00 | 0.0% |
| CPPI | 5x | 200 | 1 day | 90.00 | -10.00% | 89.71 | 0.997 | yes | 47.32% | 341 | 2.49 | 0.75 | 0.00 | 0.0% |
| CPPI | 5x | 1000 | 1 day | 90.00 | -10.00% | 89.71 | 0.997 | yes | 47.05% | 242 | 2.62 | 0.79 | 0.00 | 0.0% |
| CPPI | 8x | 200 | 1 day | 90.00 | -10.00% | 84.46 | 0.938 | yes | 54.84% | 13 | 2.67 | 0.80 | 0.00 | 93.8% |
| CPPI | 8x | 1000 | 1 day | 90.00 | -10.00% | 84.46 | 0.938 | yes | 54.84% | 13 | 2.67 | 0.80 | 0.00 | 93.8% |
| CPPI | 10x | 200 | 1 day | 89.27 | -10.73% | 87.19 | 0.969 | yes | 54.84% | 4 | 1.90 | 0.57 | 0.00 | 94.6% |
| CPPI | 10x | 1000 | 1 day | 89.27 | -10.73% | 87.19 | 0.969 | yes | 54.84% | 4 | 1.90 | 0.57 | 0.00 | 94.6% |
| CPPI | 2x | 200 | 1 hour | 90.14 | -9.86% | 90.10 | 1.001 | no | 25.65% | 1468 | 4.45 | 1.34 | 0.14 | 0.0% |
| CPPI | 2x | 1000 | 1 hour | 90.20 | -9.80% | 90.15 | 1.002 | no | 25.69% | 114 | 1.59 | 0.48 | 0.20 | 0.0% |
| CPPI | 3x | 200 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 33.41% | 3113 | 8.26 | 2.48 | 0.00 | 0.0% |
| CPPI | 3x | 1000 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 33.12% | 384 | 5.12 | 1.54 | 0.00 | 0.0% |
| CPPI | 4x | 200 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.69% | 4275 | 7.52 | 2.25 | 0.00 | 0.0% |
| CPPI | 4x | 1000 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 40.54% | 696 | 5.43 | 1.63 | 0.00 | 0.0% |
| CPPI | 5x | 200 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 48.20% | 5109 | 6.09 | 1.83 | 0.00 | 0.0% |
| CPPI | 5x | 1000 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 46.44% | 1071 | 4.91 | 1.47 | 0.00 | 0.0% |
| CPPI | 8x | 200 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 51.66% | 3966 | 7.50 | 2.25 | 0.00 | 15.3% |
| CPPI | 8x | 1000 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 49.76% | 1487 | 7.79 | 2.34 | 0.00 | 25.0% |
| CPPI | 10x | 200 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 52.10% | 2301 | 7.18 | 2.15 | 0.00 | 62.5% |
| CPPI | 10x | 1000 | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | no | 52.10% | 1150 | 7.19 | 2.16 | 0.00 | 59.9% |
| CPPI | 2x | 200 | 1 minute | 90.11 | -9.89% | 90.08 | 1.001 | no | 25.35% | 3391 | 7.81 | 2.34 | 0.11 | 0.0% |
| CPPI | 2x | 1000 | 1 minute | 90.17 | -9.83% | 90.12 | 1.001 | no | 25.93% | 158 | 2.03 | 0.61 | 0.17 | 0.0% |
| CPPI | 3x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 30.34% | 11642 | 22.62 | 6.79 | 0.00 | 0.0% |
| CPPI | 3x | 1000 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 31.35% | 610 | 7.97 | 2.39 | 0.00 | 0.0% |
| CPPI | 4x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 36.11% | 21857 | 28.46 | 8.54 | 0.00 | 0.0% |
| CPPI | 4x | 1000 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 41.53% | 1261 | 8.61 | 2.58 | 0.00 | 0.0% |
| CPPI | 5x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 42.44% | 31579 | 25.65 | 7.69 | 0.00 | 0.0% |
| CPPI | 5x | 1000 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 45.51% | 2048 | 9.56 | 2.87 | 0.00 | 0.0% |
| CPPI | 8x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 49.45% | 23652 | 19.91 | 5.97 | 0.00 | 0.0% |
| CPPI | 8x | 1000 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 48.95% | 3124 | 11.62 | 3.49 | 0.00 | 51.0% |
| CPPI | 10x | 200 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 50.09% | 18215 | 20.01 | 6.00 | 0.00 | 2.9% |
| CPPI | 10x | 1000 | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 47.61% | 2438 | 12.03 | 3.61 | 0.00 | 79.3% |
| Buy and hold | - | - | - | 31.30 | -68.70% | 26.94 | 0.299 | yes | 86.04% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% in MON at start) | - | - | 86.26 | -13.74% | 85.39 | 0.949 | yes | 28.01% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% in MON at start) | - | - | 79.39 | -20.61% | 78.08 | 0.868 | yes | 38.96% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% in MON at start) | - | - | 72.52 | -27.48% | 70.78 | 0.786 | yes | 48.42% | 0 | 0.00 | - | - | - |
| Constant mix | 5x (50% in MON at start) | - | - | 65.65 | -34.35% | 63.47 | 0.705 | yes | 56.68% | 0 | 0.00 | - | - | - |
| Constant mix | 8x (80% in MON at start) | - | - | 45.04 | -54.96% | 41.56 | 0.462 | yes | 76.18% | 0 | 0.00 | - | - | - |
| Constant mix | 10x (100% in MON at start) | - | - | 31.30 | -68.70% | 26.94 | 0.299 | yes | 86.04% | 0 | 0.00 | - | - | - |

