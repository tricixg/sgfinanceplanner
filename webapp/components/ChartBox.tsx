"use client";

import { Chart } from "react-chartjs-2";
import type { ChartData, ChartOptions, Plugin } from "chart.js";
import "./chart-setup";

type BoxChartType = "bar" | "line" | "doughnut" | "pie";

type Props = {
  type: BoxChartType;
  data: ChartData;
  /** Options typed for the specific chart kind (e.g. `ChartOptions<"bar">`) or untyped. */
  options?:
    | ChartOptions
    | ChartOptions<"bar">
    | ChartOptions<"line">
    | ChartOptions<"doughnut">
    | ChartOptions<"pie">;
  tall?: boolean;
  height?: number;
  /** Inline Chart.js plugins for this chart only (e.g. reference lines). */
  plugins?: Plugin[];
  /** Accessible description; adds role="img" to the container. */
  ariaLabel?: string;
};

export function ChartBox({ type, data, options, tall, height, plugins, ariaLabel }: Props) {
  const style = height ? { height } : undefined;
  const className = tall ? "chartbox tall" : "chartbox";

  return (
    <div className={className} style={style} role={ariaLabel ? "img" : undefined} aria-label={ariaLabel}>
      <Chart type={type} data={data} options={options as ChartOptions} plugins={plugins} />
    </div>
  );
}
