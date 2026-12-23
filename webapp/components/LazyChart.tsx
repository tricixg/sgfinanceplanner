"use client";

import dynamic from "next/dynamic";
import type { Chart as ChartComponent } from "react-chartjs-2";

/**
 * react-chartjs-2's `<Chart>`, with Chart.js (about 60 KB compressed) and our chart setup
 * loaded after the page's first render instead of before it (PERF-01). The page's data
 * requests start sooner; the chart draws once both have arrived. The caller's container
 * keeps its size, so nothing moves when the chart appears.
 */
export const LazyChart = dynamic(
  async () => {
    const [{ Chart }] = await Promise.all([import("react-chartjs-2"), import("./chart-setup")]);
    return Chart;
  },
  { ssr: false, loading: () => null }
) as unknown as typeof ChartComponent;
