"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { VaultDataProvider } from "@/components/VaultData.tsx";
import { wagmiConfig } from "@/lib/wagmi.ts";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <VaultDataProvider>{children}</VaultDataProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
