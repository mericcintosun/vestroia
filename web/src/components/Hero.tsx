"use client";

import NumberFlow from "@number-flow/react";
import { Activity, ArrowRight, Layers, Users } from "lucide-react";
import { motion } from "motion/react";
import type { Variants } from "motion/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { formatUnits } from "viem";
import peek from "@/assets/brand/taban-peek.png";
import { useVaultData } from "./VaultData.tsx";

const list: Variants = { hidden: {}, shown: { transition: { staggerChildren: 0.09, delayChildren: 0.15 } } };
const item: Variants = { hidden: { opacity: 0, y: 18 }, shown: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.21, 0.6, 0.35, 1] } } };

/** The ribbon film behind the headline: the amber line falls through the floor, the violet one levels out above it. */
function Backdrop() {
  const video = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStill(true);
      return;
    }
    const element = video.current;
    if (element === null) return;
    element.muted = true;
    element.play().catch(() => setStill(true));
  }, []);
  return (
    <div className="absolute inset-0" aria-hidden>
      {still ? (
        <img src="/brand/hero-still.jpg" alt="" className="h-full w-full object-cover object-[center_85%]" />
      ) : (
        <video ref={video} className="h-full w-full object-cover object-[center_85%]" muted loop playsInline preload="auto">
          <source src="/brand/hero.webm" type="video/webm" />
          <source src="/brand/hero.mp4" type="video/mp4" />
        </video>
      )}
      <div className="absolute inset-0 bg-linear-to-r from-ink via-ink/70 to-ink/5" />
      <div className="absolute inset-x-0 top-0 h-24 bg-linear-to-b from-ink/80 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-44 bg-linear-to-t from-ink via-ink/70 to-transparent" />
    </div>
  );
}

function Stat({ icon, label, children, unit }: { icon: ReactNode; label: string; children: ReactNode; unit?: string }) {
  return (
    <div className="flex items-center gap-4 px-5 py-3 sm:py-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">{icon}</span>
      <div className="min-w-0">
        <div className="text-xs text-muted">{label}</div>
        <div className="num text-2xl font-semibold leading-tight text-text">{children}</div>
        {unit !== undefined && <div className="text-xs text-dim">{unit}</div>}
      </div>
    </div>
  );
}

const reading = <span className="text-sm font-normal text-dim">Zincirden okunuyor…</span>;

export function Hero() {
  const { snapshot, config } = useVaultData();
  const total =
    snapshot === undefined || config === undefined
      ? undefined
      : Number(formatUnits(snapshot.totalSafe + (snapshot.totalRisk * snapshot.twapWad) / config.priceScale, config.safeDecimals));
  const price = snapshot === undefined ? undefined : Number(formatUnits(snapshot.twapWad, 18));

  return (
    <section id="top" className="relative mt-6 overflow-hidden rounded-3xl border border-rule bg-ink">
      <Backdrop />
      <motion.div variants={list} initial="hidden" animate="shown" className="relative px-6 pb-10 pt-12 sm:px-10 lg:px-14 lg:pb-16 lg:pt-20">
        <motion.div variants={item} className="inline-flex items-center gap-2 rounded-full border border-rule bg-panel/70 px-3 py-1.5 text-xs text-muted backdrop-blur">
          <span className="live-dot h-2 w-2 rounded-full bg-safe" />
          Monad test ağında çalışıyor · emanetsiz
        </motion.div>
        <motion.h1 variants={item} className="mt-6 max-w-3xl text-4xl font-semibold leading-[1.08] tracking-tight text-text sm:text-5xl lg:text-6xl">
          Ne kadarını koruyacağını <span className="text-accent">sen seç.</span>
        </motion.h1>
        <motion.p variants={item} className="mt-5 max-w-xl text-lg leading-relaxed text-muted">
          Vestroia taban hedefli bir kasa: fiyat düştükçe riskli varlığı kendiliğinden satar ve pozisyonunu seçtiğin tabanın üstünde tutmayı hedefler. Paranı yalnızca sen
          çekebilirsin.
        </motion.p>
        <motion.div variants={item} className="mt-8 flex flex-wrap items-center gap-3">
          <a href="#dene" className="group inline-flex items-center gap-2 rounded-xl bg-accent px-6 py-3.5 text-base font-semibold text-white shadow-[0_8px_30px_rgb(131_110_249/0.35)] transition hover:brightness-110">
            Kendin dene
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </a>
          <a href="#pozisyon" className="inline-flex items-center gap-2 rounded-xl border border-rule bg-panel/70 px-6 py-3.5 text-base font-semibold text-text backdrop-blur transition hover:border-accent/60">
            Pozisyon aç
          </a>
          <a href="#canli-izleme" className="inline-flex items-center gap-2 px-3 py-3.5 text-sm font-medium text-muted transition hover:text-text">
            <Activity className="h-4 w-4" />
            Canlı izle
          </a>
        </motion.div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.55, ease: [0.21, 0.6, 0.35, 1] }}
        className="relative mx-4 mb-4 sm:mx-8 sm:mb-6 lg:mx-12"
      >
        {/* Taban looks over the edge of the panel: its top border is the floor line. */}
        <div className="pointer-events-none absolute bottom-full right-6 hidden overflow-hidden sm:block">
          <motion.div initial={{ y: "100%" }} animate={{ y: 0 }} transition={{ duration: 0.7, delay: 1.5, ease: [0.3, 1.3, 0.5, 1] }}>
            <Image src={peek} alt="Taban, Vestroia'nın maskotu, çizginin üstünden bakıyor" className="h-auto w-32 lg:w-36" priority />
          </motion.div>
        </div>
        <div className="grid divide-y divide-rule/70 rounded-2xl border border-rule border-t-floor/70 bg-panel/80 backdrop-blur-md sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Stat icon={<Users className="h-5 w-5" />} label="Açık pozisyon">
            {snapshot === undefined ? reading : <NumberFlow value={Number(snapshot.accountCount)} locales="tr-TR" />}
          </Stat>
          <Stat icon={<Layers className="h-5 w-5" />} label="Kasadaki toplam değer" {...(config === undefined ? {} : { unit: `${config.safeSymbol}, TWAP ile` })}>
            {total === undefined ? reading : <NumberFlow value={total} locales="tr-TR" format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }} />}
          </Stat>
          <Stat icon={<Activity className="h-5 w-5" />} label="Riskli varlığın fiyatı" {...(config === undefined ? {} : { unit: `${config.safeSymbol} / ${config.riskSymbol}, TWAP` })}>
            {price === undefined ? reading : <NumberFlow value={price} locales="tr-TR" format={{ minimumFractionDigits: 6, maximumFractionDigits: 6 }} />}
          </Stat>
        </div>
      </motion.div>
    </section>
  );
}
