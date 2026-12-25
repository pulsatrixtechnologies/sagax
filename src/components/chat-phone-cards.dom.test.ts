// @vitest-environment happy-dom
// #10173, #10174: a conversation's charts, diagrams and cards on a phone.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { inlineDiagramSize } from "@/lib/diagram-view";
import { diagramColors, mermaidConfig, narrowDiagramSource, spacePieLegend } from "@/lib/diagram-theme";
import { CHART_PALETTE } from "@/lib/chart-palette";
import { cwAgreementTone, cwStatusTone, formatCwHours } from "@/lib/cw-widgets";
import { setLocale, loadLocale } from "@/lib/i18n";
import { colorDistance, SERIES_MIN_DISTANCE, skinChartColors, skinReader, type Rgb } from "@/lib/skin-colors";
import { FIXTURE_AGREEMENTS, fixtureQueryResult } from "../../shared/cw-widgets/fixtures";
import { cwWidgetFromToolCall } from "../../shared/cw-widgets/tool-call";
import type { Message } from "@/state/store";
import { AskCard } from "./AskCard";
import { axisLabels, plotSize } from "./ChartBlock";
import { CwWidgetView } from "./cw/CwWidgetView";
import { OrderTrackingView, OutboundCard, pricesAreUnit } from "./OutboundCard";
import { StepRow } from "./StepRow";

const html = (element: ReactElement) => renderToStaticMarkup(element);
const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;

afterEach(() => {
  setLocale("en");
  document.documentElement.removeAttribute("style");
});

function skin(tokens: Record<string, string>) {
  for (const [name, value] of Object.entries(tokens)) document.documentElement.style.setProperty(name, value);
  return document.documentElement;
}

describe("a chart on a phone (#10173)", () => {
  it("draws one unit per pixel under 640 px, so its 11 px words stay 11 px", () => {
    expect(plotSize(296)).toEqual({ width: 296, height: 200 });
    expect(plotSize(600)).toEqual({ width: 600, height: 263 });
    // a wide window keeps the drawing it had
    expect(plotSize(700)).toEqual({ width: 640, height: 280 });
    expect(plotSize(0)).toEqual({ width: 640, height: 280 });
  });

  it("never lets two words of the axis meet", () => {
    const days = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"];
    expect(axisLabels(days, 236, true)).toEqual({ every: 1, rows: 2 });
    expect(axisLabels(["A", "B", "C"], 236, true)).toEqual({ every: 1, rows: 1 });
    const months = Array.from({ length: 12 }, () => "Septembre");
    const { every } = axisLabels(months, 236, true);
    expect((236 / 12) * every).toBeGreaterThan(9 * 6);
    expect(axisLabels(days, 572, false)).toEqual({ every: 1, rows: 1 });
  });
});

describe("chart and diagram colours (#10173)", () => {
  const LIGHT = { "--color-inset": "#f8f8f8", "--color-ink": "#0d0d0d", "--color-ink-secondary": "#555553", "--color-unread": "#0369cd", "--color-success": "#1a6943", "--color-warning": "#825400", "--color-danger": "#af2834" };

  it("starts with the skin's own colour and never draws two series alike", () => {
    const colors = skinChartColors(skinReader(skin(LIGHT)), "light");
    expect(colors[0]).toBe("#0369cd");
    expect(colors).toHaveLength(CHART_PALETTE.light.length);
    for (const [at, color] of colors.slice(0, 5).entries()) for (const other of colors.slice(0, at)) {
      expect(colorDistance(rgb(color), rgb(other))).toBeGreaterThanOrEqual(SERIES_MIN_DISTANCE);
    }
  });

  it("keeps the shared hues where no skin can be read", () => {
    expect(skinChartColors(skinReader(document.documentElement), "dark")).toEqual([...CHART_PALETTE.dark]);
    expect(diagramColors(null, "dark")).toEqual({});
    expect(mermaidConfig("dark", 14).theme).toBe("dark");
  });

  it("draws a diagram from the skin, without the pale shadow that glowed in the dark", () => {
    const light = diagramColors(skin(LIGHT), "light");
    const dark = diagramColors(skin({ ...LIGHT, "--color-inset": "#161616", "--color-ink": "#f2f2f2" }), "dark");
    expect(light).toMatchObject({ background: "#f8f8f8", primaryTextColor: "#0d0d0d", dropShadow: "none", darkMode: false });
    expect(dark).toMatchObject({ background: "#161616", primaryTextColor: "#f2f2f2", dropShadow: "none", darkMode: true });
    expect(dark.primaryColor).not.toBe(light.primaryColor);
    expect(mermaidConfig("dark", 14, dark)).toMatchObject({ theme: "base", securityLevel: "strict", themeVariables: { background: "#161616", fontSize: "14px" } });
  });
});

describe("a diagram on a phone (#10173)", () => {
  it("turns a side to side flowchart to read down, and leaves the others", () => {
    expect(narrowDiagramSource("flowchart LR\n  A-->B")).toBe("flowchart TB\n  A-->B");
    expect(narrowDiagramSource("%% note\ngraph RL\n  A-->B")).toBe("%% note\ngraph BT\n  A-->B");
    expect(narrowDiagramSource("flowchart TD\n  A-->B")).toBe("flowchart TD\n  A-->B");
    expect(narrowDiagramSource("sequenceDiagram\n  A->>B: LR")).toBe("sequenceDiagram\n  A->>B: LR");
  });

  it("gives a pie's larger legend words their own lines, around the same middle", () => {
    const line = (y: number) => `<g class="legend" transform="translate(216,${y})"><text>a</text></g>`;
    expect(spacePieLegend([-44, -22, 0, 22].map(line).join(""))).toBe([-80, -40, 0, 40].map(line).join(""));
    // a long legend never grows past the pie
    const many = spacePieLegend(Array.from({ length: 16 }, (_, at) => line(at * 22 - 176)).join(""));
    expect(many).toContain("translate(216,-215)");
    expect(spacePieLegend("<svg></svg>")).toBe("<svg></svg>");
  });

  it("lets a tall diagram be tall rather than too small to read, but never wider than its column", () => {
    const tall = { width: 270, height: 900 };
    expect(inlineDiagramSize(tall, 272, 500).scale).toBeLessThan(0.6);
    expect(inlineDiagramSize(tall, 272, 500, 11 / 14).scale).toBeCloseTo(11 / 14);
    expect(inlineDiagramSize({ width: 900, height: 200 }, 272, 500, 11 / 14).width).toBeLessThanOrEqual(272);
  });
});

describe("cards on a phone (#10174)", () => {
  it("wraps a card's title to two lines and keeps it whole in its tooltip", () => {
    const card = html(createElement(AskCard, { title: "Allow phone calls for all of your bots", ariaLabel: "x" }));
    expect(card).toMatch(/line-clamp-2[^"]*" title="Allow phone calls for all of your bots"/);
    const settled = html(createElement(StepRow, { label: "Routine scheduled", keepLabel: true, target: "Collect the suppliers' invoices every Friday" }));
    expect(settled).toMatch(/data-step-target="true" class="[^"]*line-clamp-2/);
    // an ordinary step stays one line
    expect(html(createElement(StepRow, { label: "Read", target: "notes.txt" }))).toMatch(/data-step-target="true" class="[^"]*truncate/);
  });

  const purchase = (price: string, amount: string) => ({ id: "m", role: "bot", kind: "text", text: "", outbound: {
    kind: "purchase", id: "pay_1", status: "done", botName: "Atlas", merchant: "Shop", amount, currency: "CAD", items: [{ name: "Cable", quantity: 2, price }] } }) as unknown as Message;

  it("shows what a line costs, its unit price beside the quantity", () => {
    const card = html(createElement(OutboundCard, { message: purchase("10.00", "20.00") }));
    expect(card).toMatch(/data-outbound-quantity="true"[^>]*>2 × CA\$10\.00</);
    expect(card).toMatch(/data-outbound-line-total="true"[^>]*>CA\$20\.00</);
    // a price that is already the line's is never multiplied
    const line = html(createElement(OutboundCard, { message: purchase("20.00", "20.00") }));
    expect(line).toMatch(/data-outbound-quantity="true"[^>]*>× 2</);
    expect(line).toMatch(/data-outbound-line-total="true"[^>]*>CA\$20\.00</);
    expect(pricesAreUnit({ amount: "45.20", items: [{ name: "a", quantity: 2, price: "10.00" }, { name: "b", price: "25.20" }] })).toBe(true);
  });

  it("wears the other cards' surface and buttons, and cuts no delivery step", () => {
    const surface = /class="w-full rounded-3xl bg-composer/;
    expect(html(createElement(OutboundCard, { message: purchase("10.00", "20.00") }))).toMatch(surface);
    const steps = html(createElement(OrderTrackingView, { tracking: { step: "out_for_delivery", updatedAt: 0 } }));
    expect(steps).toContain("Out for delivery");
    expect(steps).not.toContain("truncate");
  });

  it("never draws a contract that is over in the success colour", () => {
    expect(cwAgreementTone("Expired", true)).toBe("bad");
    expect(cwAgreementTone("Active", true)).toBe("bad");
    expect(cwAgreementTone("Active", false)).toBe("ok");
    expect(cwStatusTone("Inactive")).toBe("idle");
    const widget = cwWidgetFromToolCall("cw_psa_query", JSON.stringify({ resource: "finance/agreements" }), fixtureQueryResult(FIXTURE_AGREEMENTS))!;
    const table = html(createElement(CwWidgetView, { widget }));
    expect(table).toMatch(/bg-danger\/15 text-danger">Expired</);
    // a narrow message lays each record out as a block: nothing past the edge
    expect(table).toContain("@max-2xl:block");
    expect(table).not.toContain("min-w-[32rem]");
  });

  it("writes hours in the person's decimals", async () => {
    expect(formatCwHours(1.25)).toBe("1.25 h");
    await loadLocale("fr");
    expect(formatCwHours(1.25)).toBe("1,25 h");
  });
});
