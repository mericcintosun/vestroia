# Demo video: script

The demo ([assets/vestroia-demo.mp4](assets/vestroia-demo.mp4), 1 minute 7 seconds, English
captions) is a recording of the deployed page (https://vestroia.vercel.app) taken while a recorded
MON crash is replayed on the Monad testnet deployment with the keeper running. Nothing in it is
staged: the page reads the chain once per second, and every rebalance in it is a transaction that
can be opened from the events feed.

How it was made: the page was captured frame by frame and the zoom, the cursor and the captions
were added afterwards. The live part was captured in real time (70 seconds) and is played back
about three times faster. The last seconds scroll through the project's profile on X
([@getvestroia](https://x.com/getvestroia)).

To reproduce the run it shows:

```bash
PHASE=prepare scripts/demo-testnet.sh   # opens three positions: 100 tUSD each, floor 90, 2x / 3x / 4x
PHASE=replay scripts/demo-testnet.sh    # replays the crash (about 27% down in one minute) with the keeper on
```

## Shots and narration

| Time | On screen | Narration |
| --- | --- | --- |
| 0:00 | The top of the page | This is Vestroia: a vault on Monad that puts a floor under your crypto position. |
| 0:06 | How it works | You deposit, and you pick the share you want to keep: say 90 out of 100. A multiple of the cushion above that floor goes into the risk asset, and the rest stays in the safe asset. |
| 0:12 | Try it: the price is dragged down | Here you can try the rule. As the price falls, simply holding keeps losing value. The vault sells on the way down and aims to stay above the floor. |
| 0:18 | Try it: the three presets | Cautious or bold: the floor and the multiplier are yours to choose. |
| 0:23 | Live: the positions table | This is not a mock-up. These are real positions on Monad testnet, read from the chain every second. |
| 0:27 | Live: the price starts to fall | Testnet has no MON market, so a recorded MON crash is replayed on a test pool: about 27 percent down in one minute. |
| 0:35 | Live: values fall, the risk share shrinks | A keeper bot checks every position each block and rebalances it on-chain when it drifts five percent from its target. The keeper can only trigger the rule: only the owner of a position can withdraw it. |
| 0:42 | Live: the value / floor column | This column is each position's value against its floor: one hundred percent is the floor. |
| 0:47 | History and events | In this run the keeper made 28 rebalances and none failed. Each landed about three Monad blocks after it became due, and every position ended above its floor. |
| 0:54 | The project's profile on X | Follow the build on X: @getvestroia. |
| 1:02 | The top of the page | The vault has no owner, and only you can withdraw your position. Try it at vestroia.vercel.app. |

## The run in the recording

Measured by `services/ops` `watch` during the recording (blocks 85523180 to 85523413): the pool
price went from 0.013762 to 0.010049 (-26.98%). The keeper made 28 rebalances in 16 transactions,
none failed, and a rebalance was included 2.82 blocks after it became due on average (5 at most).

| Position | Floor | Start | End | Lowest, as a share of the floor | Holding the risk asset instead |
| --- | --- | --- | --- | --- | --- |
| 2x | 90.00 | 99.94 | 94.94 | 105.49% | 72.97 |
| 3x | 90.00 | 99.91 | 93.04 | 103.38% | 72.95 |
| 4x | 90.00 | 99.88 | 91.63 | 101.81% | 72.93 |
| 4x, opened by a visitor of the page | 6.90 | 8.25 | 7.12 | 103.23% | 6.02 |

No sample was under its floor in this run. That is a measurement of one run, not a promise: the
floor holds while the price falls less than the documented bound between two rebalances (see
[architecture.md](architecture.md) and the keeper-off runs in [STATUS.md](STATUS.md)).
