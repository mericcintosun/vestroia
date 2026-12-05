"use client";

import { motion } from "motion/react";
import Image from "next/image";
import type { StaticImageData } from "next/image";
import floorArt from "@/assets/brand/how-floor.png";
import sellArt from "@/assets/brand/how-sell.png";
import splitArt from "@/assets/brand/how-split.png";
import { formatPercent } from "@/lib/format.ts";
import { Reveal } from "./Reveal.tsx";
import { useVaultData } from "./VaultData.tsx";

interface Step {
  art: StaticImageData;
  title: string;
  text: string;
}

export function HowItWorks() {
  const { config } = useVaultData();
  const drift = config === undefined ? "too far" : formatPercent(config.rebalanceBandBps / 1e4, 0);
  const steps: Step[] = [
    { art: floorArt, title: "Pick your floor", text: "Choose how much of your deposit you want to keep. Deposit 100 at 90%: your floor is 90." },
    { art: splitArt, title: "The vault splits your deposit", text: "What sits above the floor is your cushion. A multiple of it goes into the risk asset; the rest stays in the safe asset." },
    { art: sellArt, title: "It sells as the price falls", text: `A falling price shrinks the cushion, so a keeper bot sells the risk asset whenever your position drifts ${drift} from its target. When the price rises, it buys back.` },
  ];
  return (
    <section id="how-it-works" className="pt-20">
      <Reveal>
        <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
        <p className="mt-2 max-w-2xl text-muted">
          Three steps, one rule: <span className="num text-text">risk asset = multiplier × (value − floor)</span>.
        </p>
      </Reveal>
      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {steps.map((step, index) => (
          <Reveal key={step.title} delay={index * 0.08}>
            <motion.article
              whileHover={{ y: -6 }}
              transition={{ type: "spring", stiffness: 300, damping: 22 }}
              className="group h-full rounded-2xl border border-rule bg-panel p-6 transition-colors hover:border-accent/50"
            >
              <div className="flex h-36 items-end justify-center">
                <Image src={step.art} alt="" className="max-h-full w-auto object-contain transition-transform duration-500 group-hover:scale-105" sizes="320px" />
              </div>
              <div className="mt-6 flex items-center gap-3">
                <span className="num flex h-7 w-7 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent">{index + 1}</span>
                <h3 className="text-lg font-semibold">{step.title}</h3>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-muted">{step.text}</p>
            </motion.article>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
