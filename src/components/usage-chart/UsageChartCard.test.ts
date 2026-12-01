import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { areaPaths, spacedLabels, UsageChartCard, type ChartDay, type ChartSeries } from "./UsageChartCard";

const days = (count: number): ChartDay[] => Array.from({ length: count }, (_, index) => ({ key: `d${index}`, label: `Day ${index + 1}` }));
const one = (values: number[], id = "cost"): ChartSeries => ({ id, label: id, share: 1, values, color: "var(--usage-s1)" });

describe("the usage chart's area shape (#5987)", () => {
  it("labels about five days, evenly spaced, the first and the last always", () => {
    expect(spacedLabels([])).toEqual([]);
    expect(spacedLabels(days(1)).map((label) => label.index)).toEqual([0]);
    expect(spacedLabels(days(3)).map((label) => label.index)).toEqual([0, 1, 2]);
    expect(spacedLabels(days(30)).map((label) => label.index)).toEqual([0, 7, 15, 22, 29]);
    expect(spacedLabels(days(30))[4]).toEqual({ index: 29, label: "Day 30" });
  });

  it("draws a line over a closed band per series, a day at the middle of its slot, the series stacked", () => {
    const [cost] = areaPaths([one([0, 5, 10])], 3, 10);
    expect(cost!.line).toBe("M0.5,100.00L1.5,50.00L2.5,0.00");
    expect(cost!.area).toBe("M0.5,100.00L1.5,50.00L2.5,0.00L2.5,100.00L1.5,100.00L0.5,100.00Z");
    const [, second] = areaPaths([one([2, 2], "a"), one([3, 8], "b")], 2, 10);
    // the second series sits on the first: its top is the sum, its bottom the first's top
    expect(second!.line).toBe("M0.5,50.00L1.5,0.00");
    expect(second!.area).toBe("M0.5,50.00L1.5,0.00L1.5,80.00L0.5,80.00Z");
    expect(areaPaths([one([])], 0, 1)).toEqual([]);
  });

  it("keeps the grid, the axis, a focusable target per day and the tooltip's data; bars stay the default", () => {
    const props = { rangeLabel: "Range", days: days(4), series: [one([1, 2, 0, 4])], formatValue: (value: number) => `$${value}`, chartLabel: "Cost per day", legend: "none" as const };
    const area = renderToStaticMarkup(createElement(UsageChartCard, { ...props, shape: "area" }));
    expect(area).toContain('data-usage-chart-area=""');
    expect(area.match(/data-usage-chart-day="/g)).toHaveLength(4);
    expect(area).toContain('aria-label="Day 4, $4"');
    expect(area).toContain('role="img" aria-label="Cost per day"');
    expect(area.match(/bg-hairline/g)).toHaveLength(5);
    expect(area).not.toContain("rounded-t-[4px]");
    expect(area).not.toContain("data-usage-chart-point");
    const bars = renderToStaticMarkup(createElement(UsageChartCard, props));
    expect(bars).not.toContain("data-usage-chart-area");
    expect(bars).toContain("rounded-t-[4px]");
    expect(bars).not.toContain("data-usage-chart-days");
  });

  it("draws a point when the area chart has a single day (#6016)", () => {
    const [path] = areaPaths([one([8])], 1, 10);
    expect(path!.line).toBe("M0.5,20.00");
    expect(path!.area).toBe("M0.5,20.00L0.5,100.00Z");
    const html = renderToStaticMarkup(createElement(UsageChartCard, {
      rangeLabel: "One day",
      days: days(1),
      series: [one([8])],
      formatValue: (value: number) => `$${value}`,
      chartLabel: "Cost",
      legend: "none",
      shape: "area",
    }));
    expect(html).toContain('data-usage-chart-area=""');
    expect(html).toContain('data-usage-chart-point=""');
    expect(html).toContain('aria-label="Day 1, $8"');
  });
});
