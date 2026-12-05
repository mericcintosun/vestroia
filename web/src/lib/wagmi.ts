import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { monadTestnet, RPC_URL } from "./chain.ts";

export const wagmiConfig = createConfig({
  chains: [monadTestnet],
  connectors: [injected()],
  // Only the injected connector: no EIP-6963 discovery list, no SDK wallets.
  multiInjectedProviderDiscovery: false,
  transports: { [monadTestnet.id]: http(RPC_URL) },
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
