"use client";

import NumberFlow from "@number-flow/react";
import { ArrowRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import type { StaticImageData } from "next/image";
import { useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import calmFace from "@/assets/brand/taban-face-calm.png";
import focusFace from "@/assets/brand/taban-face-focus.png";
import happyFace from "@/assets/brand/taban-face-happy.png";
import wowFace from "@/assets/brand/taban-face-wow.png";
import { fallBound } from "@/lib/bound.ts";
import { ablativeSuffix, formatNumberTr, formatPercentTr } from "@/lib/format.ts";
import type { VaultConfig } from "@/lib/reads.ts";
import { simulateFall } from "@/lib/simulate.ts";
import type { FallInput, FallPoint } from "@/lib/simulate.ts";
import { Reveal } from "./Reveal.tsx";
import { useVaultData } from "./VaultData.tsx";

/** The example deposit the chart is drawn for, in the safe asset. */
const DEPOSIT = 100;
/** The furthest fall the chart shows, as a fraction. */
const MAX_FALL = 0.7;

const W = 720;
const H = 340;
const X0 = 46;
const X1 = W - 20;
const Y0 = 18;
const Y1 = H - 34;
const Y_MAX = DEPOSIT * 1.06;
const sx = (fall: number): number => X0 + (fall / MAX_FALL) * (X1 - X0);
const sy = (value: number): number => Y0 + (1 - value / Y_MAX) * (Y1 - Y0);
const line = (points: FallPoint[], pick: (point: FallPoint) => number): string =>
  points.map((point, index) => `${index === 0 ? "M" : "L"}${sx(point.fall).toFixed(1)},${sy(pick(point)).toFixed(1)}`).join("");
const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

function Slider({
  label,
  hint,
  display,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  hint: string;
  display: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const fill = max === min ? 0 : ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-text">
          {label}
        </label>
        <span className="num text-xl font-semibold text-text">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="vx-range mt-3 w-full"
        style={{ "--fill": `${fill}%` } as CSSProperties}
      />
      <p className="mt-2 text-xs leading-relaxed text-dim">{hint}</p>
    </div>
  );
}

function Result({ label, value, unit, tone }: { label: string; value: number; unit: string; tone: string }) {
  return (
    <div className="rounded-xl border border-rule bg-panel-2 px-4 py-3">
      <div className="flex items-center gap-2 text-xs text-muted">
        <span className={`h-2 w-2 rounded-full ${tone}`} />
        {label}
      </div>
      <div className="num mt-1 text-2xl font-semibold text-text">
        <NumberFlow value={value} locales="tr-TR" format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }} /> <span className="text-sm font-normal text-muted">{unit}</span>
      </div>
    </div>
  );
}

function Playground({ config }: { config: VaultConfig }) {
  const minFloor = config.minFloorBps / 100;
  const maxFloor = config.maxFloorBps / 100;
  const minMultiplier = Number(config.minMultiplierWad) / 1e18;
  const maxMultiplier = Number(config.maxMultiplierWad) / 1e18;
  const band = config.rebalanceBandBps / 1e4;
  const symbol = config.safeSymbol;

  // Three starting points inside the limits the vault accepts.
  const presets = [
    { label: "Temkinli", floorPct: clamp(95, minFloor, maxFloor), multiplier: clamp(2, minMultiplier, maxMultiplier) },
    { label: "Dengeli", floorPct: clamp(90, minFloor, maxFloor), multiplier: clamp(4, minMultiplier, maxMultiplier) },
    { label: "Atak", floorPct: clamp(80, minFloor, maxFloor), multiplier: clamp(6, minMultiplier, maxMultiplier) },
  ];
  const [floorPct, setFloorPct] = useState(() => clamp(90, minFloor, maxFloor));
  const [multiplier, setMultiplier] = useState(() => clamp(4, minMultiplier, maxMultiplier));
  const [fallPct, setFallPct] = useState(30);
  const [mode, setMode] = useState<FallInput["mode"]>("stepwise");
  const chart = useRef<SVGSVGElement>(null);
  const clipId = useId();

  const floor = (DEPOSIT * floorPct) / 100;
  const points = useMemo(
    () => simulateFall({ deposit: DEPOSIT, floorShare: floorPct / 100, multiplier, band, fall: fallPct / 100, mode }),
    [floorPct, multiplier, band, fallPct, mode],
  );
  const last = points.at(-1) ?? { fall: 0, hold: DEPOSIT, value: DEPOSIT, riskShare: 0, rebalanced: false };
  const trades = points.filter((point) => point.rebalanced);
  const breached = last.value < floor - 1e-9;
  const bound = Math.min(fallBound(band, multiplier, config.maxDeviationBps / 1e4), 1);
  const boundShown = formatPercentTr(bound, 1);
  const money = (value: number): string => `${formatNumberTr(value, 2)} ${symbol}`;
  const fallShown = formatPercentTr(fallPct / 100, 0);

  const scrub = (event: PointerEvent<SVGSVGElement>): void => {
    const element = chart.current;
    if (element === null) return;
    const box = element.getBoundingClientRect();
    const viewX = ((event.clientX - box.left) / box.width) * W;
    setFallPct(Math.round(clamp(((viewX - X0) / (X1 - X0)) * MAX_FALL, 0, MAX_FALL) * 100));
  };

  const mood: { key: string; face: StaticImageData } = breached
    ? { key: "wow", face: wowFace }
    : fallPct === 0
      ? { key: "happy", face: happyFace }
      : fallPct < 15
        ? { key: "calm", face: calmFace }
        : { key: "focus", face: focusFace };
  const story =
    fallPct === 0
      ? "Kaydırıcıyı çek ya da grafiğin üstünde sürükle: fiyat düşerken pozisyona ne olduğunu gör."
      : mode === "stepwise"
        ? `Fiyat ${fallShown} düştü. Korumasız pozisyon: ${money(last.hold)}. Kasa yol boyunca ${trades.length} kez sattı; değer: ${money(last.value)}, taban: ${money(floor)}.`
        : breached
          ? `Arada hiç dengeleme olmadan ${fallShown} düşüş bu çarpan için fazla: değer tabanın ${money(floor - last.value)} altına iner. Taban bu yüzden bir hedeftir; sınırı aşağıda yazıyor.`
          : `Tek seferde ${fallShown} düşüş, arada dengeleme yok: değer ${money(last.value)}, taban hâlâ altında.`;

  const area = `${line(points, (point) => point.value)}L${sx(last.fall).toFixed(1)},${sy(floor).toFixed(1)}L${sx(0).toFixed(1)},${sy(floor).toFixed(1)}Z`;
  const valuePath = line(points, (point) => point.value);
  const labelOnLeft = last.fall > MAX_FALL * 0.72;

  return (
    <div className="mt-8 grid gap-4 lg:grid-cols-[360px_1fr]">
      <div className="flex flex-col gap-7 rounded-2xl border border-rule bg-panel p-6">
        <div>
          <p className="text-sm text-muted">
            <span className="num font-semibold text-text">{money(DEPOSIT)}</span> yatırdığını düşün.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {presets.map((preset) => {
              const active = preset.floorPct === floorPct && preset.multiplier === multiplier;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setFloorPct(preset.floorPct);
                    setMultiplier(preset.multiplier);
                  }}
                  aria-pressed={active}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${active ? "border-accent bg-accent-soft text-text" : "border-rule text-muted hover:border-accent/60 hover:text-text"}`}
                >
                  {preset.label} · {formatPercentTr(preset.floorPct / 100, 0)} · {formatNumberTr(preset.multiplier, 0)}x
                </button>
              );
            })}
          </div>
        </div>
        <Slider
          label="Taban"
          display={formatPercentTr(floorPct / 100, 0)}
          hint={`Korumak istediğin pay. Taban: ${money(floor)}.`}
          value={floorPct}
          min={minFloor}
          max={maxFloor}
          step={1}
          onChange={setFloorPct}
        />
        <Slider
          label="Çarpan"
          display={`${formatNumberTr(multiplier, 1)}x`}
          hint={`Yastığın kaç katı riskli varlıkta dursun? Başlangıçta ${formatPercentTr((points[0]?.riskShare ?? 0), 0)} riskli varlıkta.`}
          value={multiplier}
          min={minMultiplier}
          max={maxMultiplier}
          step={0.5}
          onChange={setMultiplier}
        />
        <Slider label="Fiyat düşüşü" display={fallShown} hint="Riskli varlığın fiyatı ne kadar düşsün?" value={fallPct} min={0} max={MAX_FALL * 100} step={1} onChange={setFallPct} />
        <div>
          <div className="text-sm font-medium text-text">Düşüş nasıl olsun?</div>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-rule bg-panel-2 p-1">
            {(
              [
                ["stepwise", "Adım adım"],
                ["sudden", "Tek seferde"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMode(key)}
                aria-pressed={mode === key}
                className={`relative rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${mode === key ? "text-white" : "text-muted hover:text-text"}`}
              >
                {mode === key && <motion.span layoutId="fall-mode" className="absolute inset-0 rounded-lg bg-accent" transition={{ type: "spring", stiffness: 400, damping: 32 }} />}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-dim">
            {mode === "stepwise" ? "Kasa, her sapmada dengeleyebiliyor." : "En kötü durum: düşüş sırasında kimse dengeleyemiyor."}
          </p>
        </div>
        <a
          href="#pozisyon"
          className="group mt-auto inline-flex items-center justify-center gap-2 rounded-xl border border-accent/50 bg-accent-soft px-4 py-3 text-sm font-semibold text-text transition hover:bg-accent hover:text-white"
        >
          Test ağında gerçeğini aç
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </a>
      </div>

      <div className="rounded-2xl border border-rule bg-panel p-4 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-5 rounded bg-risk" /> Korumasız
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-1 w-5 rounded bg-accent" /> Vestroia
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-5 rounded bg-floor" /> Taban
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-safe" /> Dengeleme
          </span>
        </div>
        <svg
          ref={chart}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full cursor-ew-resize touch-pan-y select-none"
          role="img"
          aria-label={`${fallShown} fiyat düşüşünde korumasız pozisyon ${money(last.hold)}, Vestroia ${money(last.value)}, taban ${money(floor)}`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            scrub(event);
          }}
          onPointerMove={(event) => {
            if (event.buttons === 1) scrub(event);
          }}
        >
          <defs>
            <clipPath id={`${clipId}-above`}>
              <rect x="0" y="0" width={W} height={sy(floor)} />
            </clipPath>
            <clipPath id={`${clipId}-below`}>
              <rect x="0" y={sy(floor)} width={W} height={H - sy(floor)} />
            </clipPath>
          </defs>
          {[0, 25, 50, 75, 100].map((tick) => (
            <g key={tick}>
              <line x1={X0} x2={X1} y1={sy(tick)} y2={sy(tick)} stroke="#1e2840" strokeWidth="1" />
              <text x={X0 - 8} y={sy(tick) + 4} textAnchor="end" fontSize="11" fill="#5b6580">
                {tick}
              </text>
            </g>
          ))}
          {[0, 10, 20, 30, 40, 50, 60, 70].map((tick) => (
            <text key={tick} x={sx(tick / 100)} y={H - 12} textAnchor="middle" fontSize="11" fill="#5b6580">
              {tick === 0 ? "bugün" : `−%${tick}`}
            </text>
          ))}

          <path d={area} fill="#836ef9" opacity="0.2" clipPath={`url(#${clipId}-above)`} />
          <path d={area} fill="#f04438" opacity="0.22" clipPath={`url(#${clipId}-below)`} />

          <line x1={X0} x2={X1} y1={sy(floor)} y2={sy(floor)} stroke="#e6e9f2" strokeWidth="2" />
          <text x={X1} y={sy(floor) + 16} textAnchor="end" fontSize="12" fill="#e6e9f2">
            taban {formatNumberTr(floor, 0)}
          </text>

          <motion.path
            d={line(points, (point) => point.hold)}
            fill="none"
            stroke="#f5a524"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 1.1, ease: "easeOut" }}
          />
          <g clipPath={`url(#${clipId}-above)`}>
            <motion.path
              d={valuePath}
              fill="none"
              stroke="#836ef9"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              whileInView={{ pathLength: 1 }}
              viewport={{ once: true }}
              transition={{ duration: 1.1, delay: 0.2, ease: "easeOut" }}
            />
          </g>
          <path d={valuePath} fill="none" stroke="#f04438" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" clipPath={`url(#${clipId}-below)`} />
          {trades.map((point) => (
            <circle key={point.fall} cx={sx(point.fall)} cy={sy(point.value)} r="2.4" fill="#2dd4bf" />
          ))}

          <line x1={sx(last.fall)} x2={sx(last.fall)} y1={Y0} y2={Y1} stroke="#8b95ad" strokeWidth="1" strokeDasharray="3 4" />
          <circle cx={sx(last.fall)} cy={sy(last.hold)} r="5" fill="#f5a524" stroke="#0d1322" strokeWidth="2" />
          <circle cx={sx(last.fall)} cy={sy(last.value)} r="6.5" fill={breached ? "#f04438" : "#836ef9"} stroke="#0d1322" strokeWidth="2" />
          <text x={sx(last.fall) + (labelOnLeft ? -12 : 12)} y={sy(last.value) - 10} textAnchor={labelOnLeft ? "end" : "start"} fontSize="13" fontWeight="600" fill="#e6e9f2">
            {formatNumberTr(last.value, 2)}
          </text>
          {Math.abs(sy(last.hold) - sy(last.value)) > 22 && (
            <text x={sx(last.fall) + (labelOnLeft ? -12 : 12)} y={sy(last.hold) + 18} textAnchor={labelOnLeft ? "end" : "start"} fontSize="12" fill="#f5a524">
              {formatNumberTr(last.hold, 2)}
            </text>
          )}
          <g transform={`translate(${sx(last.fall)},${Y1})`}>
            <circle r="9" fill="#e6e9f2" />
            <path d="M-4,0 L-1.5,-3 M-4,0 L-1.5,3 M4,0 L1.5,-3 M4,0 L1.5,3" stroke="#070b14" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          </g>
        </svg>

        <div className="mt-4">
          <div className="flex justify-between text-xs text-muted">
            <span>
              Riskli varlıkta <span className="num text-risk">{formatPercentTr(last.riskShare, 0)}</span>
            </span>
            <span>
              Güvenli varlıkta <span className="num text-safe">{formatPercentTr(1 - last.riskShare, 0)}</span>
            </span>
          </div>
          <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-safe">
            <motion.div className="h-full bg-risk" animate={{ width: `${last.riskShare * 100}%` }} transition={{ type: "spring", stiffness: 260, damping: 30 }} />
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Result label="Korumasız" value={last.hold} unit={symbol} tone="bg-risk" />
          <Result label="Vestroia" value={last.value} unit={symbol} tone={breached ? "bg-breach" : "bg-accent"} />
          <Result label="Taban" value={floor} unit={symbol} tone="bg-floor" />
        </div>

        <div className={`mt-4 flex items-center gap-4 rounded-xl border px-4 py-3 ${breached ? "border-breach/50 bg-breach/10" : "border-rule bg-panel-2"}`}>
          <div className="relative h-16 w-14 shrink-0">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={mood.key}
                initial={{ opacity: 0, scale: 0.7, rotate: -8 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ type: "spring", stiffness: 380, damping: 22 }}
                className="absolute inset-0"
              >
                <Image src={mood.face} alt="" className="h-full w-full object-contain" sizes="64px" />
              </motion.div>
            </AnimatePresence>
          </div>
          <p className="text-sm leading-relaxed text-text">{story}</p>
        </div>

        <p className="mt-4 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm text-text">
          Bu çarpanla, iki dengeleme arasında fiyat yaklaşık <span className="num font-semibold">{boundShown}</span>
          {ablativeSuffix(boundShown)} az düştüğü sürece taban hedefi korunur.
          <span className="mt-1 block text-xs text-muted">
            Hesap: dengeleme bandı {formatPercentTr(band, 0)}, kasanın kabul ettiği en kötü işlem maliyeti {formatPercentTr(config.maxDeviationBps / 1e4, 0)} (zincirden).
          </span>
        </p>
        <p className="mt-3 text-xs leading-relaxed text-dim">
          Bu grafik bir ölçüm değil, kasanın kuralının hesabıdır: işlem maliyeti ve dengeleme gecikmesi yoktur. Gerçek MON/USDT verisiyle ölçülen sonuçlar için{" "}
          <a href="#geri-test" className="text-accent hover:underline">
            geri teste
          </a>
          , test ağındaki pozisyonlar için{" "}
          <a href="#canli-izleme" className="text-accent hover:underline">
            canlı izlemeye
          </a>{" "}
          bak.
        </p>
      </div>
    </div>
  );
}

export function Simulator() {
  const { config } = useVaultData();
  return (
    <section id="dene" className="pt-20">
      <Reveal>
        <h2 className="text-3xl font-semibold tracking-tight">Kendin dene</h2>
        <p className="mt-2 max-w-2xl text-muted">Tabanını ve çarpanını seç, fiyatı düşür: turuncu çizgi korumasız parayı, mor çizgi kasadaki pozisyonu gösterir.</p>
      </Reveal>
      <Reveal delay={0.1}>
        {config === undefined ? (
          <div className="mt-8 rounded-2xl border border-rule bg-panel p-10 text-center text-dim">Kasanın ayarları zincirden okunuyor…</div>
        ) : (
          <Playground config={config} />
        )}
      </Reveal>
    </section>
  );
}
