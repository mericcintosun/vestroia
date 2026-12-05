import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

/** The numbers most visitors do not need on a first visit: closed until asked for. */
export function Details({ children }: { children: ReactNode }) {
  return (
    <details id="details" className="group mt-20 scroll-mt-24">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-2xl border border-rule bg-panel px-6 py-5 transition-colors hover:border-accent/50 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-lg font-semibold text-text">Details</span>
          <span className="block text-sm text-muted">The vault and pool numbers, and the backtest on real MON/USDT prices.</span>
        </span>
        <ChevronDown className="h-5 w-5 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div>{children}</div>
    </details>
  );
}
