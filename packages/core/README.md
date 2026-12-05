# @vestroia/core

Shared TypeScript for the Vestroia off-chain services: chain config, validated environment, deployment file loader, ABIs, exact bigint mirrors of the pool and CPPI math, a sequential transaction sender for Monad, and a JSON-lines logger.

Everything is plain Node.js 24 TypeScript (type stripping, no build step). The only runtime dependency is `viem`.

## Commands

```
pnpm --filter @vestroia/core test        # node --test
pnpm --filter @vestroia/core typecheck
pnpm --filter @vestroia/core abi:sync    # regenerate src/abi/*.ts from contracts/out
```

`abi:sync` prefers the implementation artifacts (`VestroiaVault`, `ConstantProductPool`, `TestToken`) and falls back to the interface artifacts. Run it after every contract change and commit the result.

## Modules

| Module | Job |
| --- | --- |
| `chains.ts` | `CHAIN_ID` to a viem chain (31337 anvil, 10143 Monad testnet), RPC/WS overrides, read and WebSocket clients |
| `env.ts` | `EnvReader` collects every missing or invalid variable into one error; `loadDotEnv()` loads `<repo>/.env` if present |
| `deployment.ts` | loads and validates `contracts/deployments/<chainId>.json` relative to the repo root |
| `math/pool.ts` | `getAmountOut`, `spotPriceWad`, `applySwap`, `solveSwapToPrice` (exact, bisection on the pool math) |
| `math/cppi.ts` | rebalance rule mirror for logs and tests (the contract is authoritative) |
| `math/decimal.ts` | exact decimal string and fixed-point conversion |
| `tx.ts`, `tx-viem.ts` | `TxSender`: one account, sequential, local nonce, per-call gas estimate plus buffer, EIP-1559 fees, receipt, typed revert error |
| `log.ts` | JSON-lines logger to stdout and optionally `logs/<service>-<chainId>.jsonl` |

## Environment read here

| Variable | Meaning |
| --- | --- |
| `CHAIN_ID` | 31337 or 10143 |
| `RPC_URL` | optional override of the chain's default HTTP endpoint |
| `WS_URL` | optional WebSocket endpoint; when set, services subscribe to blocks instead of polling |

Service-specific variables live in each service.
