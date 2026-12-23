"use client";

import { useMemo, useState } from "react";
import type { ChartData, ChartOptions } from "chart.js";
import { ChartBox } from "@/components/ChartBox";
import { chartOptionsBase } from "@/components/chart-options";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { addDays, commissionSeries, commissionStatus } from "@/lib/content/commission";
import type { CommissionWeek } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import { fmtOncallRange, fmtSalaryMonth, plural } from "@/lib/oncall/format";

/** Moss, the app's income colour (--moss). */
const MOSS = "#2f5d3a";

const shortDay = new Intl.DateTimeFormat("en-SG", { day: "numeric", month: "short", timeZone: "UTC" });

export function CommissionChart({ weeks, today }: { weeks: CommissionWeek[]; today: string }) {
  const [by, setBy] = useState<"week" | "month">("week");
  const points = useMemo(() => commissionSeries(weeks, by, today, by === "week" ? 30 : 12), [weeks, by, today]);
  if (!points.length) return null;

  const title = (key: string) =>
    by === "week" ? fmtOncallRange(key, addDays(key, 6)) : fmtSalaryMonth(key);
  const data: ChartData<"bar"> = {
    labels: points.map((p) =>
      by === "week" ? shortDay.format(new Date(`${p.key}T00:00:00Z`)) : fmtSalaryMonth(p.key)
    ),
    datasets: [
      {
        label: "Commission",
        // Null, not 0: minBarLength would draw a sliver on empty periods.
        data: points.map((p) => (p.weeks.length ? p.total : null)) as number[],
        backgroundColor: MOSS,
        maxBarThickness: 24,
        // A few cents still shows as a sliver, so it reads as earned and not as a gap.
        minBarLength: 2,
      },
    ],
  };

  const options: ChartOptions<"bar"> = {
    ...chartOptionsBase,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          title: (items) => title(points[items[0]!.dataIndex]!.key),
          label: (item) => ` ${fmt2(points[item.dataIndex]!.total)}`,
          afterLabel: (item) => {
            const list = points[item.dataIndex]!.weeks;
            if (by === "month") return plural(list.length, "week") + " with commission";
            return list[0] && commissionStatus(list[0]) === "pending" ? "Not paid yet" : "Paid";
          },
        },
      },
    },
    scales: {
      x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 14 } },
      y: {
        beginAtZero: true,
        ticks: { maxTicksLimit: 5, callback: (v) => `$${Number(v).toLocaleString("en-SG")}` },
      },
    },
  };

  return (
    <div className="card commission-chart">
      <div className="commission-chart-head">
        <div>
          <h3>Commission by {by}</h3>
          <span className="oncall-hint">
            {by === "week" ? "Weeks run Monday to Sunday." : "A week counts in the month it starts."}
          </span>
        </div>
        <SegmentedControl
          label="Group the chart by"
          value={by}
          onChange={setBy}
          options={[
            { value: "week", label: "Week" },
            { value: "month", label: "Month" },
          ]}
        />
      </div>
      <ChartBox
        type="bar"
        data={data}
        options={options}
        height={240}
        ariaLabel={`Shopee commission by ${by}. The table below lists every week.`}
      />
    </div>
  );
}
