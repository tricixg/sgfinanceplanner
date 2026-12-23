"use client";

import type { ChartData, ChartOptions, Plugin } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import type { EarningsPoint } from "@/lib/content/earnings";
import { fmt2 } from "@/lib/finance/helpers";
import { fmtSalaryMonth } from "@/lib/oncall/format";

/** --moss, --gold, --card and --ink; canvas can't read CSS variables. */
const MOSS = "#2f5d3a";
const GOLD = "#c08a2e";
const CARD = "#fffdf6";
const INK = "#11201a";

const pointTotal = (p: EarningsPoint) => Math.round((p.jobs + p.commission) * 100) / 100;

export function ContentEarningsChart({ points, by }: { points: EarningsPoint[]; by: "month" | "year" }) {
  const label = (key: string) => (by === "month" ? fmtSalaryMonth(key) : key);
  const bar = { stack: "earned", maxBarThickness: 24, minBarLength: 2 };
  // Null, not 0: minBarLength would draw a sliver where nothing was earned.
  const values = (pick: (p: EarningsPoint) => number) => points.map((p) => pick(p) || null) as number[];
  const data: ChartData<"bar"> = {
    labels: points.map((p) => (by === "month" ? fmtSalaryMonth(p.key).split(" ")[0]! : p.key)),
    datasets: [
      { ...bar, label: "Brand jobs", data: values((p) => p.jobs), backgroundColor: MOSS },
      {
        ...bar,
        label: "Shopee commission",
        data: values((p) => p.commission),
        backgroundColor: GOLD,
        // A gap in the card colour keeps the two parts apart.
        borderColor: CARD,
        borderWidth: (c) => (points[c.dataIndex]?.jobs ? { bottom: 2 } : 0),
        borderSkipped: false,
      },
    ],
  };

  // Names the best period on its bar; the axis, tooltip and table carry the rest.
  const best = points.reduce((b, p, i) => (pointTotal(p) > pointTotal(points[b]!) ? i : b), 0);
  const bestLabel: Plugin = {
    id: "bestLabel",
    afterDatasetsDraw(chart) {
      const tops = chart.data.datasets
        .map((_, d) => chart.getDatasetMeta(d).data[best])
        .filter((el, d) => el && chart.data.datasets[d]!.data[best] !== null);
      if (!tops.length) return;
      const { ctx } = chart;
      ctx.save();
      ctx.fillStyle = INK;
      ctx.font = `600 12px ${getComputedStyle(chart.canvas).fontFamily}`;
      ctx.textAlign = "center";
      ctx.fillText(
        `$${Math.round(pointTotal(points[best]!)).toLocaleString("en-SG")}`,
        tops[0]!.x,
        Math.min(...tops.map((el) => el!.y)) - 6,
      );
      ctx.restore();
    },
  };

  const options: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "top", align: "end" },
      tooltip: {
        callbacks: {
          title: (items) => label(points[items[0]!.dataIndex]!.key),
          label: (item) => ` ${item.dataset.label}: ${fmt2(Number(item.raw ?? 0))}`,
          footer: (items) => `Total: ${fmt2(pointTotal(points[items[0]!.dataIndex]!))}`,
        },
      },
    },
    scales: {
      x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 8 } },
      y: {
        stacked: true,
        beginAtZero: true,
        // Room for the label on the tallest bar.
        grace: "12%",
        ticks: { maxTicksLimit: 5, callback: (v) => `$${Number(v).toLocaleString("en-SG")}` },
      },
    },
  };

  return (
    <>
      <ChartBox
        type="bar"
        data={data}
        options={options}
        plugins={[bestLabel]}
        height={270}
        ariaLabel={`Earnings by ${by}, split into brand jobs and Shopee commission. Open Show the numbers for every value.`}
      />
      <details className="content-numbers">
        <summary>Show the numbers</summary>
        <div className="table-scroll oncall-table-wrap">
          <table className="oncall-table">
            <thead>
              <tr>
                <th className="left">{by === "month" ? "Month" : "Year"}</th>
                <th className="num">Brand jobs</th>
                <th className="num">Commission</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key}>
                  <td className="left">{label(p.key)}</td>
                  <td className="num">{fmt2(p.jobs)}</td>
                  <td className="num">{fmt2(p.commission)}</td>
                  <td className="num">
                    <b>{fmt2(pointTotal(p))}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
