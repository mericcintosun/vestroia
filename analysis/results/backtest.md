# Backtest of the Vestroia CPPI rule on real MON/USDT prices

Data: Bybit spot MONUSDT 1-minute candles, 2025-11-24T15:00:00Z to 2026-12-05T07:59:00Z, 541020 candles (see data/SOURCES.md). Deposit 100 in the safe asset, floor 90, fee 0.30% per trade unless stated, band as a share of position value.

Simplifications: the position is checked only at multiples of the check interval; at a check, decision and execution both use that candle's close. The on-chain system uses a roughly 10-block average price and a pool with price impact; this simulation has neither, and it has no execution delay. Buy and hold and constant mix pay the same entry fee as the run beside them. Rebalances and turnover include the initial entry.

Window search: 8673 candidate 14-day windows (start on a whole UTC hour, start >= 2025-11-25T00:00:00Z); 1743 of them have an absolute return below 5%.

## Window: crash

- Bounds: 2026-11-12T00:00:00Z to 2026-11-26T00:00:00Z (end exclusive), unix 1794441600 to 1795651200.
- Rule: fixed: 2026-11-12 00:00 to 2026-11-26 00:00 UTC, the run-up to and aftermath of the 2026-11-24 token unlock.
- Points: 20160 one-minute closes, first 0.01669, last 0.01108.
- Realised volatility of 1-minute log returns: 0.2256% per minute, 8.56% per day, 164% annualised.
- Largest fall between consecutive checks (a fall above 1 / multiplier breaches the floor: 50% at 2x, 33.3% at 3x, 25% at 4x): 17.95% over one day step (from 2026-11-24T00:00:00Z); 17.02% over one hour step (from 2026-11-24T14:00:00Z); 4.06% over one minute step (from 2026-11-24T14:14:00Z).

### What this shows

MON went from 0.01669 to 0.01108 (-33.61%), realised volatility 8.56% per day (164% annualised). Buy and hold ended at 66.19 (-33.81%), lowest value 54.48, maximum drawdown 48.62%. With 1-minute checks, band 1.5% and fee 0.30%: 2x ended at 93.77 (-6.23%), lowest 92.68, 7 rebalances, fees 0.09; 3x ended at 92.04 (-7.96%), lowest 91.14, 39 rebalances, fees 0.26; 4x ended at 90.84 (-9.16%), lowest 90.36, 110 rebalances, fees 0.63. Value stayed at or above the floor of 90.00 in all 27 runs with fee 0.30%. Across the fee 0.30% runs the final value ranged from 90.60 (4x, band 0.5%, 1 hour) to 93.94 (2x, band 3.0%, 1 minute). Final value with fee 0 minus final value with fee 0.30%, same parameters: -0.01 to 0.60 across the grid (a negative value means the fee-free run ended lower, because the fee changes which checks trigger trades). No run spent time with zero exposure. Floor breaches: 0 of 9 runs with daily checks, 0 of 9 runs with 1-minute checks.

### Fee 0.30%

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 0.5% | 1 day | 93.94 | -6.06% | 92.67 | 1.030 | no | 8.44% | 10 | 0.29 | 0.09 | 3.94 | 0.0% |
| CPPI | 2x | 0.5% | 1 hour | 93.73 | -6.27% | 92.58 | 1.029 | no | 8.53% | 35 | 0.43 | 0.13 | 3.73 | 0.0% |
| CPPI | 2x | 0.5% | 1 minute | 93.89 | -6.11% | 92.67 | 1.030 | no | 8.43% | 60 | 0.50 | 0.15 | 3.89 | 0.0% |
| CPPI | 2x | 1.5% | 1 day | 93.83 | -6.17% | 92.59 | 1.029 | no | 8.51% | 5 | 0.27 | 0.08 | 3.83 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 93.94 | -6.06% | 92.66 | 1.030 | no | 8.44% | 5 | 0.27 | 0.08 | 3.94 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 93.77 | -6.23% | 92.68 | 1.030 | no | 8.42% | 7 | 0.29 | 0.09 | 3.77 | 0.0% |
| CPPI | 2x | 3.0% | 1 day | 93.05 | -6.95% | 91.95 | 1.022 | no | 9.15% | 3 | 0.28 | 0.08 | 3.05 | 0.0% |
| CPPI | 2x | 3.0% | 1 hour | 93.45 | -6.55% | 92.33 | 1.026 | no | 8.77% | 3 | 0.27 | 0.08 | 3.45 | 0.0% |
| CPPI | 2x | 3.0% | 1 minute | 93.94 | -6.06% | 92.52 | 1.028 | no | 8.59% | 3 | 0.26 | 0.08 | 3.94 | 0.0% |
| CPPI | 3x | 0.5% | 1 day | 91.99 | -8.01% | 91.07 | 1.012 | no | 10.55% | 13 | 0.56 | 0.17 | 1.99 | 0.0% |
| CPPI | 3x | 0.5% | 1 hour | 91.72 | -8.28% | 91.04 | 1.012 | no | 10.53% | 98 | 1.15 | 0.35 | 1.72 | 0.0% |
| CPPI | 3x | 0.5% | 1 minute | 91.94 | -8.06% | 91.15 | 1.013 | no | 10.31% | 301 | 1.94 | 0.58 | 1.94 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 91.93 | -8.07% | 91.03 | 1.011 | no | 10.59% | 8 | 0.52 | 0.16 | 1.93 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 91.90 | -8.10% | 91.05 | 1.012 | no | 10.59% | 26 | 0.79 | 0.24 | 1.90 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 92.04 | -7.96% | 91.14 | 1.013 | no | 10.47% | 39 | 0.87 | 0.26 | 2.04 | 0.0% |
| CPPI | 3x | 3.0% | 1 day | 91.82 | -8.18% | 90.97 | 1.011 | no | 10.64% | 5 | 0.48 | 0.14 | 1.82 | 0.0% |
| CPPI | 3x | 3.0% | 1 hour | 91.98 | -8.02% | 91.09 | 1.012 | no | 10.53% | 8 | 0.53 | 0.16 | 1.98 | 0.0% |
| CPPI | 3x | 3.0% | 1 minute | 91.84 | -8.16% | 91.01 | 1.011 | no | 10.63% | 13 | 0.65 | 0.20 | 1.84 | 0.0% |
| CPPI | 4x | 0.5% | 1 day | 90.78 | -9.22% | 90.27 | 1.003 | no | 11.86% | 14 | 0.86 | 0.26 | 0.78 | 0.0% |
| CPPI | 4x | 0.5% | 1 hour | 90.60 | -9.40% | 90.30 | 1.003 | no | 11.74% | 135 | 1.96 | 0.59 | 0.60 | 0.0% |
| CPPI | 4x | 0.5% | 1 minute | 90.75 | -9.25% | 90.40 | 1.004 | no | 11.33% | 704 | 4.59 | 1.38 | 0.75 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 90.79 | -9.21% | 90.27 | 1.003 | no | 11.85% | 13 | 0.85 | 0.25 | 0.79 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 90.73 | -9.27% | 90.32 | 1.004 | no | 11.73% | 48 | 1.42 | 0.43 | 0.73 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 90.84 | -9.16% | 90.36 | 1.004 | no | 11.64% | 110 | 2.11 | 0.63 | 0.84 | 0.0% |
| CPPI | 4x | 3.0% | 1 day | 90.72 | -9.28% | 90.25 | 1.003 | no | 11.88% | 8 | 0.78 | 0.23 | 0.72 | 0.0% |
| CPPI | 4x | 3.0% | 1 hour | 90.66 | -9.34% | 90.29 | 1.003 | no | 11.88% | 19 | 1.09 | 0.33 | 0.66 | 0.0% |
| CPPI | 4x | 3.0% | 1 minute | 90.94 | -9.06% | 90.37 | 1.004 | no | 11.74% | 26 | 1.16 | 0.35 | 0.94 | 0.0% |
| Buy and hold | - | - | - | 66.19 | -33.81% | 54.48 | 0.605 | yes | 48.62% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 93.24 | -6.76% | 90.90 | 1.010 | no | 10.19% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 89.86 | -10.14% | 86.34 | 0.959 | yes | 15.19% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 86.48 | -13.52% | 81.79 | 0.909 | yes | 20.14% | 0 | 0.00 | - | - | - |

### Fee 0 (band 1.5% only, to separate the cost of fees from the cost of the strategy)

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 1.5% | 1 day | 93.88 | -6.12% | 92.62 | 1.029 | no | 8.54% | 5 | 0.27 | 0.00 | 3.88 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 93.98 | -6.02% | 92.69 | 1.030 | no | 8.47% | 5 | 0.27 | 0.00 | 3.98 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 93.83 | -6.17% | 92.71 | 1.030 | no | 8.45% | 7 | 0.29 | 0.00 | 3.83 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 91.99 | -8.01% | 91.06 | 1.012 | no | 10.64% | 8 | 0.52 | 0.00 | 1.99 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 91.98 | -8.02% | 91.09 | 1.012 | no | 10.64% | 26 | 0.79 | 0.00 | 1.98 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 92.05 | -7.95% | 91.12 | 1.012 | no | 10.60% | 45 | 0.96 | 0.00 | 2.05 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 90.84 | -9.16% | 90.29 | 1.003 | no | 11.95% | 13 | 0.86 | 0.00 | 0.84 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 90.77 | -9.23% | 90.34 | 1.004 | no | 11.89% | 50 | 1.48 | 0.00 | 0.77 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 90.90 | -9.10% | 90.45 | 1.005 | no | 11.77% | 118 | 2.26 | 0.00 | 0.90 | 0.0% |
| Buy and hold | - | - | - | 66.39 | -33.61% | 54.64 | 0.607 | yes | 48.62% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 93.28 | -6.72% | 90.93 | 1.010 | no | 10.21% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 89.92 | -10.08% | 86.39 | 0.960 | yes | 15.22% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 86.55 | -13.45% | 81.86 | 0.910 | yes | 20.17% | 0 | 0.00 | - | - | - |

## Window: unlock-day

- Bounds: 2026-11-23T00:00:00Z to 2026-11-25T00:00:00Z (end exclusive), unix 1795392000 to 1795564800.
- Rule: fixed: 2026-11-23 00:00 to 2026-11-25 00:00 UTC.
- Points: 2880 one-minute closes, first 0.01252, last 0.00946.
- Realised volatility of 1-minute log returns: 0.3400% per minute, 12.90% per day, 246% annualised.
- Largest fall between consecutive checks (a fall above 1 / multiplier breaches the floor: 50% at 2x, 33.3% at 3x, 25% at 4x): 7.91% over one day step (from 2026-11-23T00:00:00Z); 17.02% over one hour step (from 2026-11-24T14:00:00Z); 4.06% over one minute step (from 2026-11-24T14:14:00Z).

### What this shows

MON went from 0.01252 to 0.00946 (-24.44%), realised volatility 12.90% per day (246% annualised). Buy and hold ended at 75.33 (-24.67%), lowest value 72.62, maximum drawdown 34.01%. With 1-minute checks, band 1.5% and fee 0.30%: 2x ended at 95.32 (-4.68%), lowest 94.92, 8 rebalances, fees 0.09; 3x ended at 93.74 (-6.26%), lowest 93.35, 28 rebalances, fees 0.23; 4x ended at 92.51 (-7.49%), lowest 92.15, 73 rebalances, fees 0.51. Value stayed at or above the floor of 90.00 in all 27 runs with fee 0.30%. Across the fee 0.30% runs the final value ranged from 91.62 (4x, band 3.0%, 1 hour) to 95.39 (2x, band 0.5%, 1 minute). Final value with fee 0 minus final value with fee 0.30%, same parameters: 0.03 to 0.33 across the grid (a negative value means the fee-free run ended lower, because the fee changes which checks trigger trades). No run spent time with zero exposure. Floor breaches: 0 of 9 runs with daily checks, 0 of 9 runs with 1-minute checks.

### Fee 0.30%

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 0.5% | 1 day | 95.36 | -4.64% | 94.86 | 1.054 | no | 6.71% | 2 | 0.22 | 0.06 | 5.36 | 0.0% |
| CPPI | 2x | 0.5% | 1 hour | 95.25 | -4.75% | 94.87 | 1.054 | no | 6.92% | 15 | 0.33 | 0.10 | 5.25 | 0.0% |
| CPPI | 2x | 0.5% | 1 minute | 95.39 | -4.61% | 95.01 | 1.056 | no | 6.70% | 36 | 0.40 | 0.12 | 5.39 | 0.0% |
| CPPI | 2x | 1.5% | 1 day | 95.36 | -4.64% | 94.86 | 1.054 | no | 6.71% | 2 | 0.22 | 0.06 | 5.36 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 95.06 | -4.94% | 94.67 | 1.052 | no | 7.04% | 4 | 0.28 | 0.08 | 5.06 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 95.32 | -4.68% | 94.92 | 1.055 | no | 6.65% | 8 | 0.31 | 0.09 | 5.32 | 0.0% |
| CPPI | 2x | 3.0% | 1 day | 95.07 | -4.93% | 94.52 | 1.050 | no | 7.34% | 1 | 0.20 | 0.06 | 5.07 | 0.0% |
| CPPI | 2x | 3.0% | 1 hour | 95.29 | -4.71% | 94.88 | 1.054 | no | 6.99% | 2 | 0.24 | 0.07 | 5.29 | 0.0% |
| CPPI | 2x | 3.0% | 1 minute | 95.37 | -4.63% | 94.94 | 1.055 | no | 6.93% | 2 | 0.23 | 0.07 | 5.37 | 0.0% |
| CPPI | 3x | 0.5% | 1 day | 93.47 | -6.53% | 92.80 | 1.031 | no | 9.04% | 2 | 0.35 | 0.10 | 3.47 | 0.0% |
| CPPI | 3x | 0.5% | 1 hour | 93.35 | -6.65% | 92.99 | 1.033 | no | 9.38% | 28 | 0.76 | 0.23 | 3.35 | 0.0% |
| CPPI | 3x | 0.5% | 1 minute | 93.72 | -6.28% | 93.35 | 1.037 | no | 8.91% | 163 | 1.33 | 0.40 | 3.72 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 93.47 | -6.53% | 92.80 | 1.031 | no | 9.04% | 2 | 0.35 | 0.10 | 3.47 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 93.25 | -6.75% | 92.90 | 1.032 | no | 9.55% | 15 | 0.69 | 0.21 | 3.25 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 93.74 | -6.26% | 93.35 | 1.037 | no | 8.95% | 28 | 0.76 | 0.23 | 3.74 | 0.0% |
| CPPI | 3x | 3.0% | 1 day | 93.47 | -6.53% | 92.80 | 1.031 | no | 9.04% | 2 | 0.35 | 0.10 | 3.47 | 0.0% |
| CPPI | 3x | 3.0% | 1 hour | 93.34 | -6.66% | 92.92 | 1.032 | no | 9.57% | 7 | 0.58 | 0.18 | 3.34 | 0.0% |
| CPPI | 3x | 3.0% | 1 minute | 93.57 | -6.43% | 93.15 | 1.035 | no | 8.94% | 13 | 0.69 | 0.21 | 3.57 | 0.0% |
| CPPI | 4x | 0.5% | 1 day | 91.87 | -8.13% | 91.07 | 1.012 | no | 10.75% | 2 | 0.50 | 0.15 | 1.87 | 0.0% |
| CPPI | 4x | 0.5% | 1 hour | 91.81 | -8.19% | 91.54 | 1.017 | no | 11.28% | 35 | 1.28 | 0.38 | 1.81 | 0.0% |
| CPPI | 4x | 0.5% | 1 minute | 92.36 | -7.64% | 92.06 | 1.023 | no | 10.16% | 384 | 3.16 | 0.95 | 2.36 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 91.87 | -8.13% | 91.07 | 1.012 | no | 10.75% | 2 | 0.50 | 0.15 | 1.87 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 91.63 | -8.37% | 91.40 | 1.016 | no | 11.35% | 24 | 1.24 | 0.37 | 1.63 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 92.51 | -7.49% | 92.15 | 1.024 | no | 10.65% | 73 | 1.68 | 0.51 | 2.51 | 0.0% |
| CPPI | 4x | 3.0% | 1 day | 91.87 | -8.13% | 91.07 | 1.012 | no | 10.75% | 2 | 0.50 | 0.15 | 1.87 | 0.0% |
| CPPI | 4x | 3.0% | 1 hour | 91.62 | -8.38% | 91.32 | 1.015 | no | 11.50% | 13 | 1.10 | 0.33 | 1.62 | 0.0% |
| CPPI | 4x | 3.0% | 1 minute | 92.48 | -7.52% | 92.08 | 1.023 | no | 10.51% | 27 | 1.24 | 0.37 | 2.48 | 0.0% |
| Buy and hold | - | - | - | 75.33 | -24.67% | 72.62 | 0.807 | yes | 34.01% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 95.07 | -4.93% | 94.52 | 1.050 | no | 7.34% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 92.60 | -7.40% | 91.79 | 1.020 | no | 10.90% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 90.13 | -9.87% | 89.05 | 0.989 | yes | 14.39% | 0 | 0.00 | - | - | - |

### Fee 0 (band 1.5% only, to separate the cost of fees from the cost of the strategy)

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 1.5% | 1 day | 95.40 | -4.60% | 94.90 | 1.054 | no | 6.74% | 2 | 0.22 | 0.00 | 5.40 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 95.09 | -4.91% | 94.70 | 1.052 | no | 7.04% | 4 | 0.29 | 0.00 | 5.09 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 95.38 | -4.62% | 94.98 | 1.055 | no | 6.67% | 8 | 0.31 | 0.00 | 5.38 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 93.52 | -6.48% | 92.84 | 1.032 | no | 9.13% | 2 | 0.35 | 0.00 | 3.52 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 93.35 | -6.65% | 92.99 | 1.033 | no | 9.64% | 15 | 0.69 | 0.00 | 3.35 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 93.88 | -6.12% | 93.48 | 1.039 | no | 9.15% | 24 | 0.71 | 0.00 | 3.88 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 91.93 | -8.07% | 91.12 | 1.012 | no | 10.90% | 2 | 0.49 | 0.00 | 1.93 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 91.75 | -8.25% | 91.50 | 1.017 | no | 11.59% | 24 | 1.25 | 0.00 | 1.75 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 92.65 | -7.35% | 92.27 | 1.025 | no | 10.94% | 83 | 1.87 | 0.00 | 2.65 | 0.0% |
| Buy and hold | - | - | - | 75.56 | -24.44% | 72.84 | 0.809 | yes | 34.01% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 95.11 | -4.89% | 94.57 | 1.051 | no | 7.36% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 92.67 | -7.33% | 91.85 | 1.021 | no | 10.92% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 90.22 | -9.78% | 89.14 | 0.990 | yes | 14.42% | 0 | 0.00 | - | - | - |

### Sub-minute checks (31005 seconds with at least one trade from Bybit tick trades, first 2026-11-23T00:00:00Z; seconds without a trade are absent and a check happens only at a second that has a trade), fee 0.30%

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 0.5% | 10 seconds | 95.43 | -4.57% | 95.05 | 1.056 | no | 6.75% | 36 | 0.39 | 0.12 | 5.43 | 0.0% |
| CPPI | 2x | 0.5% | 1 second | 95.45 | -4.55% | 95.04 | 1.056 | no | 6.77% | 39 | 0.40 | 0.12 | 5.45 | 0.0% |
| CPPI | 2x | 1.5% | 10 seconds | 95.26 | -4.74% | 94.86 | 1.054 | no | 6.75% | 10 | 0.34 | 0.10 | 5.26 | 0.0% |
| CPPI | 2x | 1.5% | 1 second | 95.29 | -4.71% | 94.88 | 1.054 | no | 6.77% | 10 | 0.34 | 0.10 | 5.29 | 0.0% |
| CPPI | 2x | 3.0% | 10 seconds | 95.40 | -4.60% | 94.94 | 1.055 | no | 6.99% | 2 | 0.23 | 0.07 | 5.40 | 0.0% |
| CPPI | 2x | 3.0% | 1 second | 95.40 | -4.60% | 94.94 | 1.055 | no | 6.99% | 2 | 0.23 | 0.07 | 5.40 | 0.0% |
| CPPI | 3x | 0.5% | 10 seconds | 93.67 | -6.33% | 93.28 | 1.036 | no | 8.96% | 198 | 1.50 | 0.45 | 3.67 | 0.0% |
| CPPI | 3x | 0.5% | 1 second | 93.71 | -6.29% | 93.32 | 1.037 | no | 8.98% | 237 | 1.59 | 0.48 | 3.71 | 0.0% |
| CPPI | 3x | 1.5% | 10 seconds | 93.67 | -6.33% | 93.28 | 1.036 | no | 9.07% | 36 | 0.86 | 0.26 | 3.67 | 0.0% |
| CPPI | 3x | 1.5% | 1 second | 93.74 | -6.26% | 93.33 | 1.037 | no | 9.08% | 36 | 0.84 | 0.25 | 3.74 | 0.0% |
| CPPI | 3x | 3.0% | 10 seconds | 93.63 | -6.37% | 93.19 | 1.035 | no | 9.04% | 13 | 0.67 | 0.20 | 3.63 | 0.0% |
| CPPI | 3x | 3.0% | 1 second | 93.63 | -6.37% | 93.17 | 1.035 | no | 9.06% | 13 | 0.66 | 0.20 | 3.63 | 0.0% |
| CPPI | 4x | 0.5% | 10 seconds | 92.30 | -7.70% | 92.00 | 1.022 | no | 10.33% | 435 | 3.47 | 1.04 | 2.30 | 0.0% |
| CPPI | 4x | 0.5% | 1 second | 92.25 | -7.75% | 91.95 | 1.022 | no | 10.25% | 659 | 4.18 | 1.25 | 2.25 | 0.0% |
| CPPI | 4x | 1.5% | 10 seconds | 92.42 | -7.58% | 92.07 | 1.023 | no | 10.70% | 90 | 1.92 | 0.58 | 2.42 | 0.0% |
| CPPI | 4x | 1.5% | 1 second | 92.51 | -7.49% | 92.13 | 1.024 | no | 10.53% | 105 | 2.01 | 0.60 | 2.51 | 0.0% |
| CPPI | 4x | 3.0% | 10 seconds | 92.46 | -7.54% | 92.11 | 1.023 | no | 10.59% | 27 | 1.24 | 0.37 | 2.46 | 0.0% |
| CPPI | 4x | 3.0% | 1 second | 92.39 | -7.61% | 91.99 | 1.022 | no | 10.72% | 33 | 1.38 | 0.41 | 2.39 | 0.0% |
| Buy and hold | - | - | - | 75.33 | -24.67% | 72.55 | 0.806 | yes | 34.27% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 95.07 | -4.93% | 94.51 | 1.050 | no | 7.41% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 92.60 | -7.40% | 91.76 | 1.020 | no | 11.01% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 90.13 | -9.87% | 89.02 | 0.989 | yes | 14.53% | 0 | 0.00 | - | - | - |

## Window: rally

- Bounds: 2026-03-28T10:00:00Z to 2026-04-11T10:00:00Z (end exclusive), unix 1774692000 to 1775901600.
- Rule: the 14-day window (start on a whole UTC hour, start >= 2025-11-25T00:00:00Z, i.e. launch day excluded) with the highest return; return 64.62%.
- Points: 20160 one-minute closes, first 0.02216, last 0.03648.
- Realised volatility of 1-minute log returns: 0.1924% per minute, 7.30% per day, 139% annualised.
- Largest fall between consecutive checks (a fall above 1 / multiplier breaches the floor: 50% at 2x, 33.3% at 3x, 25% at 4x): 5.19% over one day step (from 2026-03-29T00:00:00Z); 4.11% over one hour step (from 2026-04-08T18:00:00Z); 1.91% over one minute step (from 2026-04-10T07:26:00Z).

### What this shows

MON went from 0.02216 to 0.03648 (64.62%), realised volatility 7.30% per day (139% annualised). Buy and hold ended at 164.13 (64.13%), lowest value 97.41, maximum drawdown 12.64%. With 1-minute checks, band 1.5% and fee 0.30%: 2x ended at 114.46 (14.46%), lowest 99.37, 29 rebalances, fees 0.20; 3x ended at 123.07 (23.07%), lowest 99.09, 267 rebalances, fees 1.69; 4x ended at 129.84 (29.84%), lowest 98.67, 633 rebalances, fees 4.10. Value stayed at or above the floor of 90.00 in all 27 runs with fee 0.30%. Across the fee 0.30% runs the final value ranged from 114.38 (2x, band 0.5%, 1 minute) to 140.36 (4x, band 0.5%, 1 day). Final value with fee 0 minus final value with fee 0.30%, same parameters: -0.52 to 20.66 across the grid (a negative value means the fee-free run ended lower, because the fee changes which checks trigger trades). No run spent time with zero exposure. Floor breaches: 0 of 9 runs with daily checks, 0 of 9 runs with 1-minute checks.

### Fee 0.30%

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 0.5% | 1 day | 115.47 | 15.47% | 99.41 | 1.105 | no | 4.50% | 13 | 0.40 | 0.12 | 25.47 | 0.0% |
| CPPI | 2x | 0.5% | 1 hour | 114.81 | 14.81% | 99.43 | 1.105 | no | 4.73% | 75 | 0.89 | 0.27 | 24.81 | 0.0% |
| CPPI | 2x | 0.5% | 1 minute | 114.38 | 14.38% | 99.43 | 1.105 | no | 4.67% | 220 | 1.55 | 0.47 | 24.38 | 0.0% |
| CPPI | 2x | 1.5% | 1 day | 115.80 | 15.80% | 99.48 | 1.105 | no | 4.50% | 6 | 0.34 | 0.10 | 25.80 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 114.74 | 14.74% | 99.48 | 1.105 | no | 4.71% | 21 | 0.60 | 0.18 | 24.74 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 114.46 | 14.46% | 99.37 | 1.104 | no | 4.54% | 29 | 0.67 | 0.20 | 24.46 | 0.0% |
| CPPI | 2x | 3.0% | 1 day | 115.19 | 15.19% | 99.48 | 1.105 | no | 4.44% | 4 | 0.33 | 0.10 | 25.19 | 0.0% |
| CPPI | 2x | 3.0% | 1 hour | 115.41 | 15.41% | 99.48 | 1.105 | no | 4.40% | 5 | 0.35 | 0.11 | 25.41 | 0.0% |
| CPPI | 2x | 3.0% | 1 minute | 114.57 | 14.57% | 99.48 | 1.105 | no | 4.62% | 9 | 0.47 | 0.14 | 24.57 | 0.0% |
| CPPI | 3x | 0.5% | 1 day | 127.62 | 27.62% | 99.01 | 1.100 | no | 8.00% | 13 | 1.00 | 0.30 | 37.62 | 0.0% |
| CPPI | 3x | 0.5% | 1 hour | 124.34 | 24.34% | 99.10 | 1.101 | no | 8.77% | 193 | 3.65 | 1.09 | 34.34 | 0.0% |
| CPPI | 3x | 0.5% | 1 minute | 119.50 | 19.50% | 99.03 | 1.100 | no | 8.21% | 1501 | 11.96 | 3.59 | 29.50 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 127.62 | 27.62% | 99.01 | 1.100 | no | 8.00% | 13 | 1.00 | 0.30 | 37.62 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 124.67 | 24.67% | 99.07 | 1.101 | no | 8.82% | 78 | 2.84 | 0.85 | 34.67 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 123.07 | 23.07% | 99.09 | 1.101 | no | 8.48% | 267 | 5.64 | 1.69 | 33.07 | 0.0% |
| CPPI | 3x | 3.0% | 1 day | 128.41 | 28.41% | 99.22 | 1.102 | no | 8.13% | 11 | 0.95 | 0.28 | 38.41 | 0.0% |
| CPPI | 3x | 3.0% | 1 hour | 125.22 | 25.22% | 99.04 | 1.100 | no | 8.32% | 38 | 2.00 | 0.60 | 35.22 | 0.0% |
| CPPI | 3x | 3.0% | 1 minute | 123.60 | 23.60% | 99.05 | 1.101 | no | 8.39% | 80 | 3.25 | 0.98 | 33.60 | 0.0% |
| CPPI | 4x | 0.5% | 1 day | 140.36 | 40.36% | 98.54 | 1.095 | no | 12.21% | 12 | 1.50 | 0.45 | 50.36 | 0.0% |
| CPPI | 4x | 0.5% | 1 hour | 134.99 | 34.99% | 98.70 | 1.097 | no | 13.05% | 226 | 6.02 | 1.81 | 44.99 | 0.0% |
| CPPI | 4x | 0.5% | 1 minute | 118.28 | 18.28% | 98.47 | 1.094 | no | 11.01% | 3241 | 30.12 | 9.03 | 28.28 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 139.99 | 39.99% | 98.54 | 1.095 | no | 12.14% | 11 | 1.49 | 0.45 | 49.99 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 135.80 | 35.80% | 98.74 | 1.097 | no | 12.99% | 131 | 5.22 | 1.57 | 45.80 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 129.84 | 29.84% | 98.67 | 1.096 | no | 12.16% | 633 | 13.68 | 4.10 | 39.84 | 0.0% |
| CPPI | 4x | 3.0% | 1 day | 139.99 | 39.99% | 98.54 | 1.095 | no | 12.14% | 11 | 1.49 | 0.45 | 49.99 | 0.0% |
| CPPI | 4x | 3.0% | 1 hour | 136.50 | 36.50% | 98.71 | 1.097 | no | 12.86% | 66 | 4.14 | 1.24 | 46.50 | 0.0% |
| CPPI | 4x | 3.0% | 1 minute | 133.56 | 33.56% | 98.71 | 1.097 | no | 12.23% | 193 | 7.84 | 2.35 | 43.56 | 0.0% |
| Buy and hold | - | - | - | 164.13 | 64.13% | 97.41 | 1.082 | no | 12.64% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 112.83 | 12.83% | 99.48 | 1.105 | no | 3.45% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 119.24 | 19.24% | 99.22 | 1.102 | no | 4.95% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 125.65 | 25.65% | 98.96 | 1.100 | no | 6.32% | 0 | 0.00 | - | - | - |

### Fee 0 (band 1.5% only, to separate the cost of fees from the cost of the strategy)

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 1.5% | 1 day | 116.00 | 16.00% | 99.54 | 1.106 | no | 4.52% | 6 | 0.34 | 0.00 | 26.00 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 115.05 | 15.05% | 99.54 | 1.106 | no | 4.73% | 21 | 0.60 | 0.00 | 25.05 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 114.94 | 14.94% | 99.44 | 1.105 | no | 4.60% | 29 | 0.68 | 0.00 | 24.94 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 128.35 | 28.35% | 99.09 | 1.101 | no | 8.09% | 13 | 1.02 | 0.00 | 38.35 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 126.18 | 26.18% | 99.16 | 1.102 | no | 8.90% | 80 | 2.95 | 0.00 | 36.18 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 125.65 | 25.65% | 99.20 | 1.102 | no | 8.61% | 298 | 6.31 | 0.00 | 35.65 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 141.17 | 41.17% | 98.64 | 1.096 | no | 12.28% | 11 | 1.51 | 0.00 | 51.17 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 140.32 | 40.32% | 98.91 | 1.099 | no | 12.74% | 129 | 4.85 | 0.00 | 50.32 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 138.87 | 38.87% | 98.88 | 1.099 | no | 12.43% | 557 | 12.08 | 0.00 | 48.87 | 0.0% |
| Buy and hold | - | - | - | 164.62 | 64.62% | 97.70 | 1.086 | no | 12.64% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 112.92 | 12.92% | 99.54 | 1.106 | no | 3.46% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 119.39 | 19.39% | 99.31 | 1.103 | no | 4.96% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 125.85 | 25.85% | 99.08 | 1.101 | no | 6.33% | 0 | 0.00 | - | - | - |

## Window: chop

- Bounds: 2026-01-30T13:00:00Z to 2026-02-13T13:00:00Z (end exclusive), unix 1769778000 to 1770987600.
- Rule: among 14-day windows (same candidates) with absolute return below 5%, the one with the highest realised volatility; return 1.13%, 1m volatility 0.2284% per minute.
- Points: 20160 one-minute closes, first 0.02129, last 0.02153.
- Realised volatility of 1-minute log returns: 0.2284% per minute, 8.67% per day, 166% annualised.
- Largest fall between consecutive checks (a fall above 1 / multiplier breaches the floor: 50% at 2x, 33.3% at 3x, 25% at 4x): 11.86% over one day step (from 2026-02-05T00:00:00Z); 5.92% over one hour step (from 2026-01-31T17:00:00Z); 2.23% over one minute step (from 2026-02-05T17:19:00Z).

### What this shows

MON went from 0.02129 to 0.02153 (1.13%), realised volatility 8.67% per day (166% annualised). Buy and hold ended at 100.82 (0.82%), lowest value 75.16, maximum drawdown 24.79%. With 1-minute checks, band 1.5% and fee 0.30%: 2x ended at 98.90 (-1.10%), lowest 95.34, 12 rebalances, fees 0.11; 3x ended at 96.79 (-3.21%), lowest 93.28, 56 rebalances, fees 0.34; 4x ended at 95.29 (-4.71%), lowest 92.08, 109 rebalances, fees 0.63. Value stayed at or above the floor of 90.00 in all 27 runs with fee 0.30%. Across the fee 0.30% runs the final value ranged from 94.10 (4x, band 0.5%, 1 minute) to 99.65 (2x, band 1.5%, 1 day). Final value with fee 0 minus final value with fee 0.30%, same parameters: -0.02 to 1.23 across the grid (a negative value means the fee-free run ended lower, because the fee changes which checks trigger trades). No run spent time with zero exposure. Floor breaches: 0 of 9 runs with daily checks, 0 of 9 runs with 1-minute checks.

### Fee 0.30%

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 0.5% | 1 day | 99.56 | -0.44% | 95.35 | 1.059 | no | 4.63% | 7 | 0.28 | 0.08 | 9.56 | 0.0% |
| CPPI | 2x | 0.5% | 1 hour | 99.19 | -0.81% | 95.33 | 1.059 | no | 4.61% | 40 | 0.46 | 0.14 | 9.19 | 0.0% |
| CPPI | 2x | 0.5% | 1 minute | 98.99 | -1.01% | 95.27 | 1.059 | no | 4.68% | 77 | 0.60 | 0.18 | 8.99 | 0.0% |
| CPPI | 2x | 1.5% | 1 day | 99.65 | -0.35% | 95.36 | 1.060 | no | 4.62% | 3 | 0.25 | 0.07 | 9.65 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 98.89 | -1.11% | 95.11 | 1.057 | no | 4.83% | 10 | 0.35 | 0.11 | 8.89 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 98.90 | -1.10% | 95.34 | 1.059 | no | 4.60% | 12 | 0.37 | 0.11 | 8.90 | 0.0% |
| CPPI | 2x | 3.0% | 1 day | 99.55 | -0.45% | 95.36 | 1.060 | no | 4.62% | 2 | 0.23 | 0.07 | 9.55 | 0.0% |
| CPPI | 2x | 3.0% | 1 hour | 99.57 | -0.43% | 95.37 | 1.060 | no | 4.62% | 2 | 0.23 | 0.07 | 9.57 | 0.0% |
| CPPI | 2x | 3.0% | 1 minute | 99.63 | -0.37% | 95.37 | 1.060 | no | 4.61% | 2 | 0.23 | 0.07 | 9.63 | 0.0% |
| CPPI | 3x | 0.5% | 1 day | 98.14 | -1.86% | 93.48 | 1.039 | no | 6.50% | 12 | 0.58 | 0.17 | 8.14 | 0.0% |
| CPPI | 3x | 0.5% | 1 hour | 97.31 | -2.69% | 93.63 | 1.040 | no | 6.29% | 111 | 1.27 | 0.38 | 7.31 | 0.0% |
| CPPI | 3x | 0.5% | 1 minute | 96.57 | -3.43% | 93.19 | 1.035 | no | 6.72% | 376 | 2.38 | 0.72 | 6.57 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 98.44 | -1.56% | 93.57 | 1.040 | no | 6.41% | 7 | 0.51 | 0.15 | 8.44 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 97.63 | -2.37% | 93.68 | 1.041 | no | 6.24% | 30 | 0.86 | 0.26 | 7.63 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 96.79 | -3.21% | 93.28 | 1.036 | no | 6.63% | 56 | 1.14 | 0.34 | 6.79 | 0.0% |
| CPPI | 3x | 3.0% | 1 day | 98.30 | -1.70% | 93.57 | 1.040 | no | 6.41% | 6 | 0.51 | 0.15 | 8.30 | 0.0% |
| CPPI | 3x | 3.0% | 1 hour | 97.73 | -2.27% | 93.42 | 1.038 | no | 6.49% | 11 | 0.64 | 0.19 | 7.73 | 0.0% |
| CPPI | 3x | 3.0% | 1 minute | 97.37 | -2.63% | 93.57 | 1.040 | no | 6.34% | 15 | 0.72 | 0.22 | 7.37 | 0.0% |
| CPPI | 4x | 0.5% | 1 day | 96.32 | -3.68% | 91.98 | 1.022 | no | 7.99% | 13 | 0.87 | 0.26 | 6.32 | 0.0% |
| CPPI | 4x | 0.5% | 1 hour | 95.24 | -4.76% | 92.30 | 1.026 | no | 7.58% | 148 | 2.04 | 0.61 | 5.24 | 0.0% |
| CPPI | 4x | 0.5% | 1 minute | 94.10 | -5.90% | 91.69 | 1.019 | no | 8.20% | 662 | 4.28 | 1.28 | 4.10 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 96.39 | -3.61% | 91.98 | 1.022 | no | 7.99% | 11 | 0.84 | 0.25 | 6.39 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 96.02 | -3.98% | 92.28 | 1.025 | no | 7.61% | 48 | 1.46 | 0.44 | 6.02 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 95.29 | -4.71% | 92.08 | 1.023 | no | 7.81% | 109 | 2.09 | 0.63 | 5.29 | 0.0% |
| CPPI | 4x | 3.0% | 1 day | 96.64 | -3.36% | 91.98 | 1.022 | no | 7.99% | 6 | 0.75 | 0.23 | 6.64 | 0.0% |
| CPPI | 4x | 3.0% | 1 hour | 95.72 | -4.28% | 92.32 | 1.026 | no | 7.57% | 23 | 1.17 | 0.35 | 5.72 | 0.0% |
| CPPI | 4x | 3.0% | 1 minute | 95.31 | -4.69% | 92.06 | 1.023 | no | 7.83% | 33 | 1.38 | 0.41 | 5.31 | 0.0% |
| Buy and hold | - | - | - | 100.82 | 0.82% | 75.16 | 0.835 | yes | 24.79% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 100.16 | 0.16% | 95.03 | 1.056 | no | 4.96% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 100.25 | 0.25% | 92.55 | 1.028 | no | 7.43% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 100.33 | 0.33% | 90.06 | 1.001 | no | 9.91% | 0 | 0.00 | - | - | - |

### Fee 0 (band 1.5% only, to separate the cost of fees from the cost of the strategy)

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 1.5% | 1 day | 99.74 | -0.26% | 95.41 | 1.060 | no | 4.63% | 3 | 0.25 | 0.00 | 9.74 | 0.0% |
| CPPI | 2x | 1.5% | 1 hour | 99.00 | -1.00% | 95.17 | 1.057 | no | 4.83% | 10 | 0.36 | 0.00 | 9.00 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 99.27 | -0.73% | 95.39 | 1.060 | no | 4.61% | 10 | 0.34 | 0.00 | 9.27 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 98.61 | -1.39% | 93.64 | 1.040 | no | 6.43% | 7 | 0.51 | 0.00 | 8.61 | 0.0% |
| CPPI | 3x | 1.5% | 1 hour | 97.82 | -2.18% | 93.72 | 1.041 | no | 6.28% | 32 | 0.90 | 0.00 | 7.82 | 0.0% |
| CPPI | 3x | 1.5% | 1 minute | 97.68 | -2.32% | 93.64 | 1.040 | no | 6.36% | 50 | 1.06 | 0.00 | 7.68 | 0.0% |
| CPPI | 4x | 1.5% | 1 day | 96.88 | -3.12% | 92.03 | 1.023 | no | 8.06% | 10 | 0.83 | 0.00 | 6.88 | 0.0% |
| CPPI | 4x | 1.5% | 1 hour | 96.10 | -3.90% | 92.42 | 1.027 | no | 7.58% | 58 | 1.63 | 0.00 | 6.10 | 0.0% |
| CPPI | 4x | 1.5% | 1 minute | 95.64 | -4.36% | 92.18 | 1.024 | no | 7.82% | 125 | 2.36 | 0.00 | 5.64 | 0.0% |
| Buy and hold | - | - | - | 101.13 | 1.13% | 75.39 | 0.838 | yes | 24.79% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 100.23 | 0.23% | 95.08 | 1.056 | no | 4.97% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 100.34 | 0.34% | 92.62 | 1.029 | no | 7.45% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 100.45 | 0.45% | 90.16 | 1.002 | no | 9.93% | 0 | 0.00 | - | - | - |

## Window: full

- Bounds: 2025-11-24T15:00:00Z to 2026-12-05T08:00:00Z (end exclusive), unix 1763996400 to 1796457600.
- Rule: the whole 1-minute history in data/mon-usd-1m.csv (first point is the close of the first candle after the listing, 2025-11-24 15:00 UTC; the 0.005 auction open is not used).
- Points: 541020 one-minute closes, first 0.02542, last 0.00798.
- Realised volatility of 1-minute log returns: 0.1808% per minute, 6.86% per day, 131% annualised.
- Largest fall between consecutive checks (a fall above 1 / multiplier breaches the floor: 50% at 2x, 33.3% at 3x, 25% at 4x): 17.95% over one day step (from 2026-11-24T00:00:00Z); 17.02% over one hour step (from 2026-11-24T14:00:00Z); 5.74% over one minute step (from 2025-11-30T05:34:00Z).

### What this shows

MON went from 0.02542 to 0.00798 (-68.61%), realised volatility 6.86% per day (131% annualised). Buy and hold ended at 31.30 (-68.70%), lowest value 26.94, maximum drawdown 86.04%. With 1-minute checks, band 1.5% and fee 0.30%: 2x ended at 90.00 (-10.00%), lowest 90.00, 157 rebalances, fees 0.88; 3x ended at 90.00 (-10.00%), lowest 90.00, 745 rebalances, fees 5.23; 4x ended at 90.00 (-10.00%), lowest 90.00, 903 rebalances, fees 7.17. Value fell below the floor of 90.00 in 22 of 27 runs with fee 0.30% (multiplier/check combinations: 2x/1 day, 2x/1 minute, 2x/1 hour, 3x/1 day, 3x/1 hour, 3x/1 minute, 4x/1 day, 4x/1 hour, 4x/1 minute). The lowest value was 89.91 (0.999 of the floor) at 2x, band 3.0%, 1 minute checks. Across the fee 0.30% runs the final value ranged from 89.91 (2x, band 3.0%, 1 minute) to 90.19 (2x, band 0.5%, 1 day). Final value with fee 0 minus final value with fee 0.30%, same parameters: -0.04 to 0.10 across the grid (a negative value means the fee-free run ended lower, because the fee changes which checks trigger trades). 22 of 27 runs spent time with zero exposure (up to 84.9% of the window, 4x, band 3.0%, 1 hour); after the cushion is gone the position stays in the safe asset. Floor breaches: 7 of 9 runs with daily checks, 8 of 9 runs with 1-minute checks.

### Fee 0.30%

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 0.5% | 1 day | 90.19 | -9.81% | 90.09 | 1.001 | no | 26.06% | 115 | 1.49 | 0.45 | 0.19 | 0.0% |
| CPPI | 2x | 0.5% | 1 hour | 90.10 | -9.90% | 90.07 | 1.001 | no | 25.67% | 350 | 3.29 | 0.99 | 0.10 | 0.0% |
| CPPI | 2x | 0.5% | 1 minute | 90.12 | -9.88% | 90.07 | 1.001 | no | 25.17% | 966 | 6.53 | 1.96 | 0.12 | 0.0% |
| CPPI | 2x | 1.5% | 1 day | 89.99 | -10.01% | 89.94 | 0.999 | yes | 26.19% | 40 | 1.15 | 0.35 | 0.00 | 2.8% |
| CPPI | 2x | 1.5% | 1 hour | 90.07 | -9.93% | 90.01 | 1.000 | no | 25.73% | 77 | 1.92 | 0.57 | 0.07 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 25.76% | 157 | 2.92 | 0.88 | 0.00 | 1.4% |
| CPPI | 2x | 3.0% | 1 day | 90.08 | -9.92% | 90.01 | 1.000 | no | 26.13% | 13 | 0.79 | 0.24 | 0.08 | 0.0% |
| CPPI | 2x | 3.0% | 1 hour | 89.99 | -10.01% | 89.98 | 1.000 | yes | 26.08% | 35 | 1.46 | 0.44 | 0.00 | 3.8% |
| CPPI | 2x | 3.0% | 1 minute | 89.91 | -10.09% | 89.91 | 0.999 | yes | 25.68% | 45 | 1.68 | 0.51 | 0.00 | 2.9% |
| CPPI | 3x | 0.5% | 1 day | 90.00 | -10.00% | 89.99 | 1.000 | yes | 34.79% | 90 | 2.46 | 0.74 | 0.00 | 7.8% |
| CPPI | 3x | 0.5% | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | yes | 33.52% | 315 | 7.30 | 2.19 | 0.00 | 8.7% |
| CPPI | 3x | 0.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 29.97% | 2553 | 27.06 | 8.12 | 0.00 | 5.4% |
| CPPI | 3x | 1.5% | 1 day | 89.99 | -10.01% | 89.98 | 1.000 | yes | 34.80% | 34 | 2.22 | 0.67 | 0.00 | 4.1% |
| CPPI | 3x | 1.5% | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | yes | 33.09% | 132 | 6.26 | 1.88 | 0.00 | 4.1% |
| CPPI | 3x | 1.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 30.72% | 745 | 17.44 | 5.23 | 0.00 | 4.3% |
| CPPI | 3x | 3.0% | 1 day | 89.96 | -10.04% | 89.96 | 1.000 | yes | 34.82% | 18 | 2.01 | 0.60 | 0.00 | 8.6% |
| CPPI | 3x | 3.0% | 1 hour | 89.99 | -10.01% | 89.94 | 0.999 | yes | 32.95% | 70 | 5.21 | 1.56 | 0.00 | 49.0% |
| CPPI | 3x | 3.0% | 1 minute | 89.96 | -10.04% | 89.96 | 1.000 | yes | 31.14% | 259 | 11.05 | 3.32 | 0.00 | 80.5% |
| CPPI | 4x | 0.5% | 1 day | 89.99 | -10.01% | 89.98 | 1.000 | yes | 41.37% | 54 | 2.39 | 0.72 | 0.00 | 43.2% |
| CPPI | 4x | 0.5% | 1 hour | 90.00 | -10.00% | 90.00 | 1.000 | yes | 41.70% | 247 | 6.99 | 2.10 | 0.00 | 49.0% |
| CPPI | 4x | 0.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 33.82% | 2720 | 35.83 | 10.75 | 0.00 | 49.7% |
| CPPI | 4x | 1.5% | 1 day | 89.97 | -10.03% | 89.97 | 1.000 | yes | 41.38% | 21 | 2.18 | 0.65 | 0.00 | 84.7% |
| CPPI | 4x | 1.5% | 1 hour | 90.00 | -10.00% | 89.99 | 1.000 | yes | 41.70% | 119 | 6.38 | 1.91 | 0.00 | 81.9% |
| CPPI | 4x | 1.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 36.70% | 903 | 23.89 | 7.17 | 0.00 | 84.8% |
| CPPI | 4x | 3.0% | 1 day | 89.94 | -10.06% | 89.93 | 0.999 | yes | 41.40% | 16 | 2.18 | 0.65 | 0.00 | 84.7% |
| CPPI | 4x | 3.0% | 1 hour | 90.00 | -10.00% | 89.99 | 1.000 | yes | 41.31% | 70 | 5.70 | 1.71 | 0.00 | 84.9% |
| CPPI | 4x | 3.0% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 38.29% | 356 | 15.92 | 4.77 | 0.00 | 4.4% |
| Buy and hold | - | - | - | 31.30 | -68.70% | 26.94 | 0.299 | yes | 86.04% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 86.26 | -13.74% | 85.39 | 0.949 | yes | 28.01% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 79.39 | -20.61% | 78.08 | 0.868 | yes | 38.96% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 72.52 | -27.48% | 70.78 | 0.786 | yes | 48.42% | 0 | 0.00 | - | - | - |

### Fee 0 (band 1.5% only, to separate the cost of fees from the cost of the strategy)

| Strategy | Multiplier | Band | Check | Final value | Return | Min value | Min / floor | Below floor | Max drawdown | Rebalances | Turnover | Fees paid | Final cushion | Cash-locked |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CPPI | 2x | 1.5% | 1 day | 89.99 | -10.01% | 89.94 | 0.999 | yes | 26.33% | 38 | 1.12 | 0.00 | 0.00 | 2.8% |
| CPPI | 2x | 1.5% | 1 hour | 90.04 | -9.96% | 90.03 | 1.000 | no | 26.01% | 80 | 1.99 | 0.00 | 0.04 | 0.0% |
| CPPI | 2x | 1.5% | 1 minute | 90.03 | -9.97% | 90.02 | 1.000 | no | 26.14% | 158 | 2.96 | 0.00 | 0.03 | 0.0% |
| CPPI | 3x | 1.5% | 1 day | 89.98 | -10.02% | 89.97 | 1.000 | yes | 35.07% | 31 | 2.19 | 0.00 | 0.00 | 3.8% |
| CPPI | 3x | 1.5% | 1 hour | 90.00 | -10.00% | 89.99 | 1.000 | yes | 33.93% | 142 | 6.69 | 0.00 | 0.00 | 8.7% |
| CPPI | 3x | 1.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | no | 33.35% | 857 | 20.89 | 0.00 | 0.00 | 4.0% |
| CPPI | 4x | 1.5% | 1 day | 89.98 | -10.02% | 89.96 | 1.000 | yes | 41.65% | 21 | 2.22 | 0.00 | 0.00 | 84.7% |
| CPPI | 4x | 1.5% | 1 hour | 90.00 | -10.00% | 89.99 | 1.000 | yes | 42.45% | 131 | 6.81 | 0.00 | 0.00 | 49.4% |
| CPPI | 4x | 1.5% | 1 minute | 90.00 | -10.00% | 90.00 | 1.000 | yes | 42.34% | 981 | 23.80 | 0.00 | 0.00 | 4.0% |
| Buy and hold | - | - | - | 31.39 | -68.61% | 27.03 | 0.300 | yes | 86.04% | 0 | 0.00 | - | - | - |
| Constant mix | 2x (20% risk at start) | - | - | 86.28 | -13.72% | 85.41 | 0.949 | yes | 28.06% | 0 | 0.00 | - | - | - |
| Constant mix | 3x (30% risk at start) | - | - | 79.42 | -20.58% | 78.11 | 0.868 | yes | 39.02% | 0 | 0.00 | - | - | - |
| Constant mix | 4x (40% risk at start) | - | - | 72.56 | -27.44% | 70.81 | 0.787 | yes | 48.48% | 0 | 0.00 | - | - | - |
