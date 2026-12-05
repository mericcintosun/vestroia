"use client";

import { ArrowRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import type { StaticImageData } from "next/image";
import { useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";
import calmFace from "@/assets/brand/taban-face-calm.png";
import focusFace from "@/assets/brand/taban-face-focus.png";
import happyFace from "@/assets/brand/taban-face-happy.png";
import wowFace from "@/assets/brand/taban-face-wow.png";
import { fallBound } from "@/lib/bound.ts";
import { formatNumber, formatPercent } from "@/lib/format.ts";
import type { VaultConfig } from "@/lib/reads.ts";
import { simulateFall } from "@/lib/simulate.ts";
import type { FallPoint } from "@/lib/simulate.ts";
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
  display: string;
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

function Playground({ config }: { config: VaultConfig }) {
  const minFloor = config.minFloorBps / 100;
  const maxFloor = config.maxFloorBps / 100;
  const minMultiplier = Number(config.minMultiplierWad) / 1e18;
  const maxMultiplier = Number(config.maxMultiplierWad) / 1e18;
  const band = config.rebalanceBandBps / 1e4;
  const symbol = config.safeSymbol;

  // Three starting points inside the limits the vault accepts.
  const presets = [
    { label: "Cautious", floorPct: clamp(95, minFloor, maxFloor), multiplier: clamp(2, minMultiplier, maxMultiplier) },
    { label: "Balanced", floorPct: clamp(90, minFloor, maxFloor), multiplier: clamp(4, minMultiplier, maxMultiplier) },
    { label: "Bold", floorPct: clamp(80, minFloor, maxFloor), multiplier: clamp(6, minMultiplier, maxMultiplier) },
  ];
  const [floorPct, setFloorPct] = useState(() => clamp(90, minFloor, maxFloor));
  const [multiplier, setMultiplier] = useState(() => clamp(4, minMultiplier, maxMultiplier));
  const [fallPct, setFallPct] = useState(30);
  const [custom, setCustom] = useState(false);
  const chart = useRef<SVGSVGElement>(null);

  const floor = (DEPOSIT * floorPct) / 100;
  const points = useMemo(
    () => simulateFall({ deposit: DEPOSIT, floorShare: floorPct / 100, multiplier, band, fall: fallPct / 100, mode: "stepwise" }),
    [floorPct, multiplier, band, fallPct],
  );
  const last = points.at(-1) ?? { fall: 0, hold: DEPOSIT, value: DEPOSIT, riskShare: 0, rebalanced: false };
  const trades = points.filter((point) => point.rebalanced);
  const held = last.value >= floor - 1e-9;
  const bound = Math.min(fallBound(band, multiplier, config.maxDeviationBps / 1e4), 1);
  const money = (value: number): string => `${formatNumber(value, 2)} ${symbol}`;
  const fallShown = formatPercent(fallPct / 100, 0);

  const scrub = (event: PointerEvent<SVGSVGElement>): void => {
    const element = chart.current;
    if (element === null) return;
    const box = element.getBoundingClientRect();
    const viewX = ((event.clientX - box.left) / box.width) * W;
    setFallPct(Math.round(clamp(((viewX - X0) / (X1 - X0)) * MAX_FALL, 0, MAX_FALL) * 100));
  };

  const mood: { key: string; face: StaticImageData } =
    fallPct === 0 ? { key: "happy", face: happyFace } : fallPct < 15 ? { key: "calm", face: calmFace } : fallPct < 50 ? { key: "focus", face: focusFace } : { key: "wow", face: wowFace };
  const story =
    fallPct === 0
      ? "Drag the slider, or drag across the chart, and watch what a falling price does."
      : held
        ? `The price falls ${fallShown}. Holding ${config.riskSymbol} alone, ${money(DEPOSIT)} becomes ${money(last.hold)}. In the vault it is ${money(last.value)}: the vault sold ${trades.length} ${trades.length === 1 ? "time" : "times"} on the way down and stayed above your ${money(floor)} floor.`
        : `The price falls ${fallShown}. Holding ${config.riskSymbol} alone, ${money(DEPOSIT)} becomes ${money(last.hold)}. In the vault it is ${money(last.value)}, under your ${money(floor)} floor.`;

  const valuePath = line(points, (point) => point.value);
  const area = `${valuePath}L${sx(last.fall).toFixed(1)},${sy(floor).toFixed(1)}L${sx(0).toFixed(1)},${sy(floor).toFixed(1)}Z`;
  const labelOnLeft = last.fall > MAX_FALL * 0.72;

  return (
    <div className="mt-8 grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="rounded-2xl border border-rule bg-panel p-4 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-5 rounded bg-risk" /> Holding {config.riskSymbol}
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-1 w-5 rounded bg-accent" /> In the vault
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-0.5 w-5 rounded bg-floor" /> Your floor
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-safe" /> Rebalance
          </span>
        </div>
        <svg
          ref={chart}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full cursor-ew-resize touch-pan-y select-none"
          role="img"
          aria-label={`At a ${fallShown} price fall, holding is worth ${money(last.hold)}, the vault position ${money(last.value)}, and the floor is ${money(floor)}`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            scrub(event);
          }}
          onPointerMove={(event) => {
            if (event.buttons === 1) scrub(event);
          }}
        >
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
              {tick === 0 ? "today" : `−${tick}%`}
            </text>
          ))}

          <path d={area} fill={held ? "#836ef9" : "#f04438"} opacity="0.2" />
          <line x1={X0} x2={X1} y1={sy(floor)} y2={sy(floor)} stroke="#e6e9f2" strokeWidth="2" />
          <text x={X1} y={sy(floor) + 16} textAnchor="end" fontSize="12" fill="#e6e9f2">
            floor {formatNumber(floor, 0)}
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
          <motion.path
            d={valuePath}
            fill="none"
            stroke={held ? "#836ef9" : "#f04438"}
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 1.1, delay: 0.2, ease: "easeOut" }}
          />
          {trades.map((point) => (
            <circle key={point.fall} cx={sx(point.fall)} cy={sy(point.value)} r="2.4" fill="#2dd4bf" />
          ))}

          <line x1={sx(last.fall)} x2={sx(last.fall)} y1={Y0} y2={Y1} stroke="#8b95ad" strokeWidth="1" strokeDasharray="3 4" />
          <circle cx={sx(last.fall)} cy={sy(last.hold)} r="5" fill="#f5a524" stroke="#0d1322" strokeWidth="2" />
          <circle cx={sx(last.fall)} cy={sy(last.value)} r="6.5" fill={held ? "#836ef9" : "#f04438"} stroke="#0d1322" strokeWidth="2" />
          <text x={sx(last.fall) + (labelOnLeft ? -12 : 12)} y={sy(last.value) - 10} textAnchor={labelOnLeft ? "end" : "start"} fontSize="13" fontWeight="600" fill="#e6e9f2">
            {formatNumber(last.value, 2)}
          </text>
          {Math.abs(sy(last.hold) - sy(last.value)) > 22 && (
            <text x={sx(last.fall) + (labelOnLeft ? -12 : 12)} y={sy(last.hold) + 18} textAnchor={labelOnLeft ? "end" : "start"} fontSize="12" fill="#f5a524">
              {formatNumber(last.hold, 2)}
            </text>
          )}
          <g transform={`translate(${sx(last.fall)},${Y1})`}>
            <circle r="9" fill="#e6e9f2" />
            <path d="M-4,0 L-1.5,-3 M-4,0 L-1.5,3 M4,0 L1.5,-3 M4,0 L1.5,3" stroke="#070b14" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          </g>
        </svg>
        <p className="mt-3 text-xs leading-relaxed text-dim">
          This chart is a calculation of the vault's rule, not a measurement: it has no trading costs and assumes the vault can trade at every step. The floor is a target:
          with this multiplier it holds while the price falls less than about <span className="num text-muted">{formatPercent(bound, 1)}</span> between two rebalances.
          Measured results are under{" "}
          <a href="#live" className="text-accent hover:underline">
            Live
          </a>{" "}
          and{" "}
          <a href="#details" className="text-accent hover:underline">
            Details
          </a>
          .
        </p>
      </div>

      <div className="flex flex-col gap-6 rounded-2xl border border-rule bg-panel p-6">
        <div>
          <p className="text-sm text-muted">
            Imagine you deposit <span className="num font-semibold text-text">{money(DEPOSIT)}</span>. Pick a style:
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {presets.map((preset) => {
              const active = !custom && preset.floorPct === floorPct && preset.multiplier === multiplier;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setCustom(false);
                    setFloorPct(preset.floorPct);
                    setMultiplier(preset.multiplier);
                  }}
                  aria-pressed={active}
                  className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${active ? "border-accent bg-accent-soft" : "border-rule hover:border-accent/60"}`}
                >
                  <span className="block text-sm font-semibold text-text">{preset.label}</span>
                  <span className="num block text-xs text-muted">
                    {formatPercent(preset.floorPct / 100, 0)} floor · {formatNumber(preset.multiplier, 0)}x
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setCustom(true)}
              aria-pressed={custom}
              className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${custom ? "border-accent bg-accent-soft" : "border-rule hover:border-accent/60"}`}
            >
              <span className="block text-sm font-semibold text-text">Custom</span>
              <span className="num block text-xs text-muted">{custom ? `${formatPercent(floorPct / 100, 0)} floor · ${formatNumber(multiplier, 1)}x` : "Your own numbers"}</span>
            </button>
          </div>
        </div>
        {custom && (
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="flex flex-col gap-6">
            <Slider
              label="Floor"
              display={formatPercent(floorPct / 100, 0)}
              hint={`The share you want to keep: ${money(floor)}.`}
              value={floorPct}
              min={minFloor}
              max={maxFloor}
              step={1}
              onChange={setFloorPct}
            />
            <Slider
              label="Multiplier"
              display={`${formatNumber(multiplier, 1)}x`}
              hint={`How many times your cushion goes into the risk asset: ${formatPercent(points[0]?.riskShare ?? 0, 0)} at the start.`}
              value={multiplier}
              min={minMultiplier}
              max={maxMultiplier}
              step={0.5}
              onChange={setMultiplier}
            />
          </motion.div>
        )}
        <Slider label="Price fall" display={fallShown} hint="How far does the price of the risk asset fall?" value={fallPct} min={0} max={MAX_FALL * 100} step={1} onChange={setFallPct} />

        <div className={`flex items-center gap-4 rounded-xl border px-4 py-3 ${held ? "border-rule bg-panel-2" : "border-breach/50 bg-breach/10"}`}>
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

        <a
          href="#position"
          className="group mt-auto inline-flex items-center justify-center gap-2 rounded-xl border border-accent/50 bg-accent-soft px-4 py-3 text-sm font-semibold text-text transition hover:bg-accent hover:text-white"
        >
          Open a real one on testnet
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </a>
      </div>
    </div>
  );
}

export function Simulator() {
  const { config } = useVaultData();
  return (
    <section id="try" className="pt-20">
      <Reveal>
        <h2 className="text-3xl font-semibold tracking-tight">Try it</h2>
        <p className="mt-2 max-w-2xl text-muted">Make the price fall and compare: the amber line is simply holding, the violet line is the same money in the vault.</p>
      </Reveal>
      <Reveal delay={0.1}>
        {config === undefined ? (
          <div className="mt-8 rounded-2xl border border-rule bg-panel p-10 text-center text-dim">Reading the vault's settings from the chain…</div>
        ) : (
          <Playground config={config} />
        )}
      </Reveal>
    </section>
  );
}
