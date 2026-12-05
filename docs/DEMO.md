# Demo video: script

The demo is a recording of the deployed page (https://vestroia.vercel.app) taken while a recorded
MON crash is replayed on the Monad testnet deployment with the keeper running. Nothing in it is
staged: the page reads the chain once per second, and every rebalance in it is a transaction that
can be opened from the events feed. It runs 1 minute 56 seconds.

To reproduce the run it shows:

```bash
PHASE=prepare scripts/demo-testnet.sh   # opens three positions: 100 tUSD each, floor 90, 2x / 3x / 4x
PHASE=replay scripts/demo-testnet.sh    # replays the crash (about 27% down in one minute) with the keeper on
```

## Shots and narration

| Time | On screen | Narration |
| --- | --- | --- |
| 0:00 | The top of the page | This is Vestroia: a vault on Monad that puts a floor under your crypto position. |
| 0:06 | How it works | You deposit, and you pick the share you want to keep: say 90 out of 100. The vault keeps a multiple of the cushion above that floor in the risk asset, and the rest in the safe asset. |
| 0:13 | Try it: the price is dragged down, then the three presets | Here you can try the rule. As the price falls, simply holding keeps losing value. The vault sells on the way down, so the position bends and aims to stay above the floor. Cautious or bold: the floor and the multiplier are yours to choose. |
| 0:27 | Live: the positions table | This is not a mock-up. These are real positions on Monad testnet, read from the chain every second. |
| 0:38 | Live: the price starts to fall | Testnet has no MON market, so a recorded MON crash is replayed on a test pool: about 27 percent down in one minute. |
| 0:56 | Live: values fall, the risk share shrinks | A keeper bot watches every position and rebalances it on-chain when it drifts five percent from its target. |
| 1:16 | Live: the value / floor column | This column is each position's value against its floor: one hundred percent is the floor. |
| 1:36 | History and Events | The chart is the history the contract recorded, and every rebalance is listed with a link to its transaction. |
| 1:48 | The top of the page | The vault has no owner, and only you can withdraw your position. Try it at vestroia.vercel.app. |

## The run in the recording

Measured by `services/ops` `watch` during the recording (blocks 85520928 to 85521158): the pool
price went from 0.013762 to 0.010049 (-26.98%). The keeper made 22 rebalances in 18 transactions,
none failed, and a rebalance was included 2.68 blocks after it became due on average (4 at most).

| Position | Floor | Start | End | Lowest, as a share of the floor | Holding the risk asset instead |
| --- | --- | --- | --- | --- | --- |
| 2x | 90.00 | 99.94 | 94.94 | 105.49% | 72.97 |
| 3x | 90.00 | 99.91 | 93.09 | 103.44% | 72.95 |
| 4x | 90.00 | 99.88 | 91.57 | 101.75% | 72.93 |
| 4x, opened by a visitor of the page | 6.90 | 9.97 | 7.44 | 107.91% | 7.28 |

No sample was under its floor in this run. That is a measurement of one run, not a promise: the
floor holds while the price falls less than the documented bound between two rebalances (see
[architecture.md](architecture.md) and the keeper-off runs in [STATUS.md](STATUS.md)).
