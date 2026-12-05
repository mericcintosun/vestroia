"use client";

import { motion } from "motion/react";
import Image from "next/image";
import type { StaticImageData } from "next/image";
import floorArt from "@/assets/brand/how-floor.png";
import keeperArt from "@/assets/brand/how-keeper.png";
import sellArt from "@/assets/brand/how-sell.png";
import splitArt from "@/assets/brand/how-split.png";
import { formatPercentTr } from "@/lib/format.ts";
import { Reveal } from "./Reveal.tsx";
import { useVaultData } from "./VaultData.tsx";

interface Step {
  art: StaticImageData;
  title: string;
  text: string;
}

export function HowItWorks() {
  const { config } = useVaultData();
  const band = config === undefined ? "belirli bir oranda" : formatPercentTr(config.rebalanceBandBps / 1e4, 0);
  const steps: Step[] = [
    { art: floorArt, title: "Tabanını seç", text: "Paranın yüzde kaçını korumak istiyorsun? 100 yatırıp %90 dersen taban 90 olur." },
    { art: splitArt, title: "Kasa parayı ikiye ayırır", text: "Tabanın üstünde kalan kısım yastıktır. Yastığın çarpan katı riskli varlıkta, kalanı güvenli varlıkta durur." },
    { art: sellArt, title: "Fiyat düştükçe satar", text: "Fiyat düşünce yastık incelir; kasa riskli varlığı azaltıp güvenli varlığa geçer. Fiyat yükselince tersini yapar." },
    { art: keeperArt, title: "Bot nöbette", text: `Pozisyon hedeften ${band} saptığında dengelemeyi herkes tetikleyebilir. Keeper botu bunu senin yerine yapar.` },
  ];
  return (
    <section id="nasil-calisir" className="pt-20">
      <Reveal>
        <h2 className="text-3xl font-semibold tracking-tight">Nasıl çalışır?</h2>
        <p className="mt-2 max-w-2xl text-muted">Dört adım, tek kural: riskli varlıktaki pay = çarpan × (değer − taban).</p>
      </Reveal>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
