# Keys and accounts

Which accounts the testnet instance uses, what each may do, and how their keys are handled.

## Roles

| Role | Address | What it can do | What it cannot do |
| --- | --- | --- | --- |
| Deployer and admin | `0x4759dd9d9b31cAb56439E596b920e9DCCd606D23` | Sent the deployment transaction; owns the two test tokens, so it can name minters. Also used as the first demo depositor. | Nothing on the vault or the pool: neither has an owner. |
| Operator | `0x06823DFDf5EADb0104979521D5A20Cc2473f1840` | Mints the test tokens and trades them against the pool, which is how the replayer sets the price. | Touch any position. |
| Keeper | `0xcd48CC7BA81E0C99092Be7e99715b2E8486fc99A` | Calls `rebalanceMany`, which anyone may call. | Anything a stranger could not do. |
| Demo depositors 2 and 3 | `0xaf7D0f5B8C82F33f285FC8dCbE2ce1bcDa9D17fA`, `0x83d4Af87A66429Fb907b035c03669914A21B7603` | Open, add to and close their own positions. | |

The vault and the pool hold no privileged role at all. The only power in the system is the
operator's power to mint valueless test tokens; it exists because the testnet has no MON market and
the demo needs recorded prices replayed into the pool.

## How the keys are handled

- Every key was generated for this project on the day it was built, is used on Monad testnet only,
  and holds test MON only. None of them is anybody's personal wallet.
- The keys live in `.env` at the repository root. The file is git-ignored and readable by its owner
  only (`chmod 600`). `.env.example` lists the variable names without values.
- No script, log or test prints a key. Tools that need an account print its address.
- The deploy script reads the deployer's key from the environment, so it never appears on a
  command line or in shell history.
- `scripts/local-env.sh` contains anvil's well-known development keys. They are public by design
  and control nothing outside a local chain.

A deployment with real assets must not be made this way: the admin should be a multisig, the
operator role should not exist (a real market sets the price), and the deployment transaction
should be proposed to that multisig instead of signed from a file on a laptop.

## Funding

Monad charges the gas limit of every transaction, so each account needs a balance for the limits it
will sign. `pnpm doctor` prints every account's balance and warns below 10 MON: an account under
that reserve may have only a limited gas budget in flight, and a freshly funded account has to wait
about three blocks before it can send.

Measured cost of one replay of the eight hour scenario (60 price updates): the operator spent
0.95 MON and the keeper 0.39 MON (14 transactions). The deployment transaction cost 1.07 MON.
