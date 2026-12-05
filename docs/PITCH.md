# Vestroia: talk script

A three-minute talk, a live demo and Q&A preparation. Every number here is the output of a command
in this repository; the sources are `docs/STATUS.md` and `docs/BACKTEST.md`. The Turkish version
is [PITCH.tr.md](PITCH.tr.md).

## One sentence

Vestroia is a vault on Monad where you choose how much of your money you want to protect, and it
aims to keep your position above that floor by selling the risk asset on its own as the price
falls.

## Before the talk (one minute before going on stage)

```bash
pnpm doctor                              # do not start until it shows 0 errors
PHASE=prepare scripts/demo-testnet.sh    # closes old positions, resets the price, opens 2x/3x/4x positions
pnpm dev:web                             # the page is open, the "Live" section is visible
```

On stage, at the moment of the demo:

```bash
PHASE=replay scripts/demo-testnet.sh     # keeper on: the 8-hour crash plays in about 1 minute
```

Fallback: if the internet or the testnet causes trouble, `pnpm demo:local` plays the same scenario
on a local chain. Also have a screen recording ready in advance.

## Script (about 3 minutes)

**1. The problem (20 s).**
"On 24 November MON fell 27 percent in eight hours. Someone holding MON that morning did not know
how much they would lose. To place a stop-loss order they needed an exchange, that is, custody."

**2. The solution (30 s).**
"In Vestroia you choose one thing: how much of your money you want to protect. If you deposit 100
dollars and choose a floor of 90, the contract treats the 10 dollars above the floor as a cushion
and holds that cushion times the multiplier in MON. As the price falls it sells MON; as it rises it
buys it back. This is a rule traditional finance has used for decades: constant proportion
portfolio insurance. Your money always stays in your own position; the vault has no owner, no
pause switch and no upgrade path."

**3. Live demo (80 s).**
"We are on Monad testnet right now. Three positions are open: 2x, 3x and 4x; all three are 100
dollars with a floor of 90. Now I am playing the real prices of 24 November, compressing eight
hours into one minute."

(Start the crash. While the price falls on screen, point at the rows flashing.)

"Each flash is a rebalance. The bot looks at every position in every block, that is, three times a
second. The price fell 27 percent. 100 dollars held only in MON went down to 73. Our positions are
at 95, 93 and 92; all three are above their floor."

"When we play the same scenario with the bot turned off, the 4x position goes down to 89, that is,
below its floor. The protection comes not from the rule, but from applying the rule on time."

(Measured values: 94.93 / 93.00 / 91.56. A live run may differ slightly; read the number on the
screen.)

**4. Why Monad (25 s).**
"This rule depends on how far the price can fall between two checks. In the trade data of those
same days, the largest fall in one Monad block was 1.6 percent; in one hour, 18 percent. An 8x
position checked once an hour went below its floor; one checked every block did not. Looking at
every position three times a second, and trading when needed, is affordable only on a chain with
fast blocks and cheap transactions."

**5. Honest limits (15 s).**
"The floor is a target, not a promise: if the price falls more than our documented bound between
two rebalances, the floor is breached and the contract reports it itself. We measured this too: 6x,
the highest multiplier the vault allows, ended half a point below its floor in this compressed
replay. Protection also has a price: in a sideways market 4x fell behind simply holding. It is all
written in the README."

**6. What we built (10 s).**
"Written today: contracts verified on testnet, more than 400 tests, a rebalancing bot, a backtest
on a year of real data, and this interface."

## Q&A preparation

**Is the floor certain?**
No. The floor is a target that holds as long as the price falls less than the documented bound
between two rebalances. For 4x that bound is 13.88 percent at the highest trading cost the contract
accepts, and 20.41 percent at a cost equal to the pool fee. If the bound is exceeded, the contract
emits a `FloorBreached` event.

**Why did 6x go below its floor?**
When eight hours are compressed into one minute, the last part of the fall becomes 17 percent in 9
seconds. The contract does not sell while the pool price is more than 2 percent below the average
price (this protects against moving the price to force a position to sell), so in those 9 seconds
it could not sell. The 6x bound is 15.87 percent between two rebalances; the position ended at
89.47 and the contract emitted `FloorBreached`. The same position went down to 83.68 with the bot
off. In the real market that fall took about an hour; in that time the vault gets thousands of
chances to rebalance. That is why the demo on stage uses 2x, 3x and 4x.

**Who sets the price on testnet?**
We do. There is no MON market on testnet; an operator replays real prices downloaded from an
exchange into the pool. The data is real, the market is a test market. We say this plainly on the
page and in the README.

**What happens if the bot stops?**
The money stays where it is; anyone can call `rebalance`, and the bot has no power to touch the
money. If nobody calls it, the position is not protected: we measured this, 4x went down to 89 and
6x to 84.

**Why on chain, why not an exchange order?**
An exchange order needs custody and sells everything at a single price level. Here the money stays
in the user's position, the rule is a contract anyone can read, and selling is gradual: if the
price comes back, the position buys MON again.

**Can someone move the price and force a position to sell?**
Valuation uses a ten-block average price that cannot be moved within the same block. A trade may
deviate from that price by at most 2 percent; at a worse price no trade happens. The loss to a
sandwich attack is limited to at most 2 percent per trade, and it pays for the attacker only if the
trade is larger than about three thousandths of the pool reserve; the tests are under
`contracts/test/attack`.

**Won't a large position drain the pool?**
A trade the pool cannot absorb within the 2 percent bound is split into parts and done over several
blocks. During that time the position carries more risk than its target; depth is a real limit and
it is in the docs.

**Why no shared pool and no shares?**
Each account has its own position. That way one position's loss cannot touch another's floor, and
attacks through the share price do not apply.

**Business model?**
None today; the contract charges no fee. A mainnet version could consider a small fee per
rebalance or a management fee, but we do not claim that in today's delivery.

**What's next?**
Connecting to a real market (the vault works with any market that implements the `ISpotMarket`
interface), an independent security audit, and incentives for those who run the bot.
