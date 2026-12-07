"use client";

import type { ReactNode } from "react";
import type { Chart, ChartOptions, Plugin } from "chart.js";
import { DecimalInput } from "@/components/DecimalInput";
import type { FigureSource } from "@/lib/fire/snapshot";

/**
 * FIRE chart colours. The brand palette is fixed, so the planner uses its colours in an order
 * checked with the dataviz palette validator: moss → gold → sky → rust keeps every neighbouring
 * pair distinguishable (also for colour-blind readers). Moss and sky are never placed next to
 * each other; every multi-series chart has a legend, and lines also differ by dash.
 */
export const FIRE_COLORS = {
  moss: "#2f5d3a",
  gold: "#c08a2e",
  sky: "#3d6b8e",
  rust: "#b5482e",
  ink: "#11201a",
  muted: "#7d7560",
  grid: "#e6dfca",
  mossFill: "rgba(47, 93, 58, 0.14)",
  goldFill: "rgba(192, 138, 46, 0.16)",
  skyFill: "rgba(61, 107, 142, 0.14)",
} as const;

export const money = (n: number | null | undefined): string => {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(a >= 10_000_000 ? 1 : 2)}M`;
  if (a >= 10_000) return `${sign}$${Math.round(a / 1_000)}k`;
  return `${sign}$${Math.round(a).toLocaleString("en-US")}`;
};

export const moneyFull = (n: number | null | undefined): string =>
  n == null || !Number.isFinite(n) ? "—" : `${n < 0 ? "-" : ""}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

export const pct = (r: number | null | undefined, dp = 0): string =>
  r == null || !Number.isFinite(r) ? "—" : `${(r * 100).toFixed(dp)}%`;

export const pctFlex = (r: number): string => `${Number((r * 100).toFixed(2))}%`;

export const ageLabel = (a: number | null | undefined): string =>
  a == null || !Number.isFinite(a) ? "—" : Number.isInteger(a) ? String(a) : a.toFixed(1);

const SOURCE_LABEL: Record<FigureSource, string> = {
  actual: "Your records",
  budget: "From budget",
  manual: "Entered here",
  assumption: "Assumption",
  sample: "Sample",
  missing: "Missing",
};

/** Small tag saying where a figure came from — the data hierarchy made visible. */
export function SourceTag({ source, title }: { source: FigureSource; title?: string }) {
  return (
    <span className={`fire-src fire-src--${source}`} title={title}>
      {SOURCE_LABEL[source]}
    </span>
  );
}

type FieldProps = {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  /** "pct": value is a decimal shown as a percentage. */
  kind?: "money" | "pct" | "age" | "number";
  hint?: ReactNode;
  id?: string;
};

/** Slider with an exact-entry box. Percent fields store decimals (0.035) and show 3.5. */
export function RangeField({ label, value, onChange, min, max, step, kind = "number", hint, id }: FieldProps) {
  const isPct = kind === "pct";
  const shown = isPct ? Number((value * 100).toFixed(4)) : value;
  const sMin = isPct ? min * 100 : min;
  const sMax = isPct ? max * 100 : max;
  const sStep = isPct ? step * 100 : step;
  const commit = (v: number) => onChange(isPct ? v / 100 : v);
  const inputId = id ?? `fire-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <div className="fire-field">
      <div className="fire-field-top">
        <label htmlFor={inputId}>{label}</label>
        <span className="fire-field-box">
          {kind === "money" ? <span aria-hidden="true">$</span> : null}
          <DecimalInput
            id={inputId}
            value={shown}
            min={sMin}
            max={sMax}
            step={kind === "money" ? 1 : undefined}
            onChange={commit}
            aria-label={label}
          />
          {isPct ? <span aria-hidden="true">%</span> : kind === "age" ? <span aria-hidden="true">yrs</span> : null}
        </span>
      </div>
      <input
        type="range"
        className="fire-range"
        min={sMin}
        max={sMax}
        step={sStep}
        value={Math.min(sMax, Math.max(sMin, shown))}
        onChange={(e) => commit(Number(e.target.value))}
        aria-label={`${label} slider`}
      />
      {hint ? <div className="fire-field-hint">{hint}</div> : null}
    </div>
  );
}

export type ChartMarker = { index: number; label: string; color?: string };

/** Vertical reference lines (e.g. "Retire 50", "CPF LIFE 65") drawn at category indexes. */
export function markerPlugin(markers: ChartMarker[]): Plugin {
  return {
    id: "fireMarkers",
    afterDatasetsDraw(chart: Chart) {
      const x = chart.scales.x;
      const area = chart.chartArea;
      if (!x || !area) return;
      const ctx = chart.ctx;
      ctx.save();
      ctx.font = "600 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
      for (const m of markers) {
        if (m.index < 0) continue;
        const px = x.getPixelForValue(m.index);
        if (!Number.isFinite(px) || px < area.left - 1 || px > area.right + 1) continue;
        ctx.strokeStyle = m.color ?? FIRE_COLORS.ink;
        ctx.globalAlpha = 0.55;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(px, area.top + 14);
        ctx.lineTo(px, area.bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.fillStyle = m.color ?? FIRE_COLORS.ink;
        const w = ctx.measureText(m.label).width;
        const tx = Math.min(Math.max(px - w / 2, area.left), area.right - w);
        ctx.fillText(m.label, tx, area.top + 9);
      }
      ctx.restore();
    },
  };
}

/** Index of the first label at or after an age (labels are ages). */
export function indexForAge(ages: number[], age: number): number {
  return ages.findIndex((a) => a >= age - 1e-9);
}

/** Shared money axis and tooltip for FIRE charts. */
export function moneyChartOptions(opts: {
  stacked?: boolean;
  legend?: boolean;
  xTitle?: string;
  tooltipTitle?: (label: string) => string;
}): ChartOptions<"bar"> & ChartOptions<"line"> {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: opts.legend ?? true, position: "bottom", align: "start" },
      tooltip: {
        callbacks: {
          title: (items) => (opts.tooltipTitle ? opts.tooltipTitle(String(items[0]?.label ?? "")) : String(items[0]?.label ?? "")),
          label: (c) => `${c.dataset.label ?? ""}: ${moneyFull(Number(c.raw))}`,
        },
      },
    },
    scales: {
      x: {
        stacked: opts.stacked,
        grid: { display: false },
        title: opts.xTitle ? { display: true, text: opts.xTitle, color: FIRE_COLORS.muted } : undefined,
        ticks: { maxRotation: 0, autoSkipPadding: 12 },
      },
      y: {
        stacked: opts.stacked,
        // Money axes start at zero so the size of a change isn't exaggerated.
        beginAtZero: true,
        grid: { color: FIRE_COLORS.grid },
        border: { display: false },
        ticks: { callback: (v) => money(Number(v)) },
      },
    },
  } as ChartOptions<"bar"> & ChartOptions<"line">;
}

/** Meter from 0 to `max` with labelled ticks — FIRE progress and retirement sums. */
export function TargetMeter({
  value,
  max,
  ticks,
  label,
  valueLabel,
}: {
  value: number;
  max: number;
  ticks: { at: number; label: string; sub?: string }[];
  label: string;
  valueLabel?: string;
}) {
  const safeMax = max > 0 ? max : 1;
  const fill = Math.min(100, (Math.max(0, value) / safeMax) * 100);
  const placed = placeLabels(ticks.map((t) => Math.min(100, (t.at / safeMax) * 100)));
  const twoRows = placed.some((p) => p.row === 1);
  return (
    <div className={`fire-meter ${twoRows ? "two-rows" : ""}`} role="img" aria-label={label}>
      <div className="fire-meter-track">
        <i style={{ width: `${fill}%` }} />
        {ticks.map((t, i) => (
          <span
            key={t.label}
            className={`fire-meter-tick ${value >= t.at ? "hit" : ""}`}
            style={{ left: `${placed[i]!.left}%` }}
            aria-hidden="true"
          />
        ))}
      </div>
      <div className="fire-meter-labels" aria-hidden="true">
        {ticks.map((t, i) => {
          const { left, row } = placed[i]!;
          return (
            <span
              key={t.label}
              className={`fire-meter-label ${left > 85 ? "end" : left < 12 ? "start" : ""} ${row === 1 ? "low" : ""}`}
              style={{ left: `${left}%` }}
            >
              <b>{t.label}</b>
              {t.sub ? <small>{t.sub}</small> : null}
            </span>
          );
        })}
      </div>
      {valueLabel ? <span className="sr-only">{valueLabel}</span> : null}
    </div>
  );
}

/** Labels closer than `gap` percent to the previous one on their row drop to a second row. */
export function placeLabels(lefts: number[], gap = 16): { left: number; row: 0 | 1 }[] {
  const order = lefts.map((left, i) => ({ left, i })).sort((a, b) => a.left - b.left);
  const lastOnRow = [-Infinity, -Infinity];
  const out: { left: number; row: 0 | 1 }[] = lefts.map((left) => ({ left, row: 0 }));
  for (const { left, i } of order) {
    const row: 0 | 1 = left - lastOnRow[0]! >= gap ? 0 : left - lastOnRow[1]! >= gap ? 1 : 0;
    lastOnRow[row] = left;
    out[i] = { left, row };
  }
  return out;
}

/** A short explainer under a section ("How this works"), collapsed by default. */
export function Explainer({ title = "How this is calculated", children }: { title?: string; children: ReactNode }) {
  return (
    <details className="fire-explainer">
      <summary>{title}</summary>
      <div className="fire-explainer-body">{children}</div>
    </details>
  );
}
