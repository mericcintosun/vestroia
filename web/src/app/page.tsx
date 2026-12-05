import summary from "@/generated/backtest-summary.json";
import { Backtest } from "@/components/Backtest.tsx";
import type { BacktestRun } from "@/components/Backtest.tsx";
import { Details } from "@/components/Details.tsx";
import { EventFeed } from "@/components/EventFeed.tsx";
import { Footer } from "@/components/Footer.tsx";
import { Header } from "@/components/Header.tsx";
import { Hero } from "@/components/Hero.tsx";
import { HistoryChart } from "@/components/HistoryChart.tsx";
import { HowItWorks } from "@/components/HowItWorks.tsx";
import { LiveWatch } from "@/components/LiveWatch.tsx";
import { PositionPanel } from "@/components/PositionPanel.tsx";
import { Simulator } from "@/components/Simulator.tsx";
import { VaultStats } from "@/components/VaultStats.tsx";

// The backtest table is rendered from the generated summary at build time; only the headline band
// is sent to the browser.
const runs: BacktestRun[] = summary.runs
  .filter((r) => r.bandBps === summary.headline.bandBps)
  .map((r) => ({
    window: r.window,
    multiplier: r.multiplier,
    intervalSeconds: r.intervalSeconds,
    feeBps: r.feeBps,
    hold: r.hold,
    final: r.final,
    min: r.min,
    breached: r.breached,
    rebalances: r.rebalances,
  }));

export default function Page() {
  return (
    <main className="mx-auto max-w-[1480px] px-6 pb-6 lg:px-10">
      <Header />
      <Hero />
      <HowItWorks />
      <Simulator />
      <LiveWatch />
      <div className="grid gap-x-8 xl:grid-cols-[1.15fr_1fr]">
        <HistoryChart />
        <EventFeed />
      </div>
      <PositionPanel />
      <Details>
        <VaultStats />
        <Backtest
          runs={runs}
          headlineFeeBps={summary.headline.feeBps}
          bandBps={summary.headline.bandBps}
          generatedAt={summary.generatedAt}
          source={`${summary.source.exchange} ${summary.source.symbol}`}
        />
      </Details>
      <Footer />
    </main>
  );
}
