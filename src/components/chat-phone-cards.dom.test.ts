// @vitest-environment happy-dom
// #10173, #10174: a conversation's charts, diagrams and cards on a phone.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { inlineDiagramSize } from "@/lib/diagram-view";
import { diagramColors, diagramDrawing, mermaidConfig, namesOwnTheme, narrowDiagramSource, readableFills, spacePieLegend } from "@/lib/diagram-theme";
import { CHART_PALETTE } from "@/lib/chart-palette";
import { cwAgreementTone, cwStatusTone, formatCwHours } from "@/lib/cw-widgets";
import { setLocale, loadLocale } from "@/lib/i18n";
import { skinChartColors, skinReader } from "@/lib/skin-colors";
import { FIXTURE_AGREEMENTS, fixtureQueryResult } from "../../shared/cw-widgets/fixtures";
import { cwWidgetFromToolCall } from "../../shared/cw-widgets/tool-call";
import { samplePost } from "@/lib/x-post-fixtures";
import type { Message } from "@/state/store";
import { AskCard } from "./AskCard";
import { axisLabels, plotSize } from "./ChartBlock";
import { CwWidgetView } from "./cw/CwWidgetView";
import { OrderTrackingView, OutboundCard } from "./OutboundCard";
import { StepRow } from "./StepRow";
import { XPostList } from "./XPostCards";

const html = (element: ReactElement) => renderToStaticMarkup(element);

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

const LIGHT = { "--color-inset": "#f8f8f8", "--color-ink": "#0d0d0d", "--color-ink-secondary": "#555553", "--color-unread": "#0369cd", "--color-success": "#1a6943", "--color-warning": "#825400", "--color-danger": "#af2834" };

describe("chart and diagram colours (#10173)", () => {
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

describe("a diagram that chooses its own colours (#10173)", () => {
  const forest = `%%{init: {'theme': 'forest'}}%%\nflowchart LR\n  A-->B`;
  const front = "---\nconfig:\n  theme: neutral\n---\nflowchart LR\n  A-->B";

  it("is recognised by its directive or its front matter, not by its words", () => {
    for (const source of [forest, front, `%%{init: {"themeVariables": {"primaryColor": "#fc0"}}}%%\npie\n "a" : 1`]) expect(namesOwnTheme(source), source).toBe(true);
    for (const source of ["flowchart LR\n  A[theme: forest]-->B", `%%{init: {"flowchart": {"curve": "linear"}}}%%\nflowchart LR\n  A-->B`, "---\ntitle: Theme\n---\nflowchart LR\n  A-->B"]) expect(namesOwnTheme(source), source).toBe(false);
  });

  it("gets nothing of the skin: exactly the settings of a page with no skin", () => {
    const colors = diagramColors(skin(LIGHT), "dark");
    const style = { scheme: "dark" as const, fontSize: 14, colors, narrow: false };
    for (const source of [forest, front]) expect(diagramDrawing(source, style)).toEqual({ source, config: mermaidConfig("dark", 14) });
    expect(diagramDrawing("flowchart LR\n  A-->B", style).config.theme).toBe("base");
  });

  it("writes a shape it fills itself in black or white, whichever reads, unless it says", () => {
    expect(readableFills("flowchart LR\n  style A fill:#ffdddd,stroke:#333\n  classDef dark fill:#003366")).toBe("flowchart LR\n  style A fill:#ffdddd,stroke:#333,color:#000\n  classDef dark fill:#003366,color:#fff");
    const said = "flowchart LR\n  style A fill:#fdd,color:#900\n  style B stroke:#333\n  linkStyle 0 stroke:red";
    expect(readableFills(said)).toBe(said);
  });
});

describe("a diagram on a phone (#10173)", () => {
  it("turns a side to side flowchart to read down, and leaves the others", () => {
    expect(narrowDiagramSource("flowchart LR\n  A-->B")).toBe("flowchart TB\n  A-->B");
    expect(narrowDiagramSource("%% note\ngraph RL\n  A-->B")).toBe("%% note\ngraph BT\n  A-->B");
    expect(narrowDiagramSource("flowchart TD\n  A-->B")).toBe("flowchart TD\n  A-->B");
    expect(narrowDiagramSource("sequenceDiagram\n  A->>B: LR")).toBe("sequenceDiagram\n  A->>B: LR");
  });

  it("closes up a sequence, with room for a short message and a padding that keeps its lines apart", () => {
    const { sequence } = mermaidConfig("light", 14, {}, true) as unknown as { sequence: { width: number; actorMargin: number; wrapPadding: number } };
    expect(sequence.width + sequence.actorMargin).toBeGreaterThanOrEqual(110);
    expect(3 * sequence.width + 2 * sequence.actorMargin).toBeLessThanOrEqual(300);
    expect(sequence.wrapPadding).toBeGreaterThan(0);
  });

  it("writes on a shape the source fills in the ink that reads on it", () => {
    const { source } = diagramDrawing("flowchart LR\n  A --> B\n  style A fill:#ffdddd\n  style B fill:#003366\n  classDef own fill:#222,color:#eee", { scheme: "dark", fontSize: 14, colors: { background: "#161616" }, narrow: false });
    expect(source).toContain("style A fill:#ffdddd,color:#000");
    expect(source).toContain("style B fill:#003366,color:#fff");
    expect(source).toContain("classDef own fill:#222,color:#eee");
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

  const purchase = (items: { name: string; quantity?: number; price?: string }[], amount: string) => ({ id: "m", role: "bot", kind: "text", text: "", outbound: {
    kind: "purchase", id: "pay_1", status: "pending", botName: "Atlas", merchant: "Shop", amount, currency: "CAD", items } }) as unknown as Message;
  const line = (item: { quantity?: number; price?: string }, amount: string, currency = "CAD") => {
    const message = purchase([{ name: "Cable", ...item }], amount);
    (message as unknown as { outbound: { currency: string } }).outbound.currency = currency;
    const card = html(createElement(OutboundCard, { message }));
    return [/data-outbound-quantity="true"[^>]*>([^<]*)</.exec(card)?.[1], /data-outbound-line-total="true"[^>]*>([^<]*)</.exec(card)?.[1]];
  };

  it("says a line's price as it was given, whatever the total", () => {
    // delivery and taxes leave room under the total: a line at 10.00 stays at 10.00
    expect(line({ quantity: 2, price: "10.00" }, "24.00")).toEqual(["2 × CA$5.00", "CA$10.00"]);
    expect(line({ quantity: 2, price: "10.00" }, "10.00")).toEqual(["2 × CA$5.00", "CA$10.00"]);
    expect(line({ quantity: 2, price: "10.00" }, "3.00")).toEqual(["2 × CA$5.00", "CA$10.00"]);
    expect(line({ quantity: 1, price: "10.00" }, "24.00")).toEqual([undefined, "CA$10.00"]);
    expect(line({ price: "10.00" }, "24.00")).toEqual([undefined, "CA$10.00"]);
  });

  it("says a unit price only when the line divides exactly", () => {
    expect(line({ quantity: 3, price: "19.99" }, "60.00")).toEqual(["× 3", "CA$19.99"]);
    expect(line({ quantity: 3, price: "0.02" }, "60.00")).toEqual(["× 3", "CA$0.02"]);
    expect(line({ quantity: 3, price: "59.97" }, "60.00")).toEqual(["3 × CA$19.99", "CA$59.97"]);
    expect(line({ quantity: 2 }, "60.00")).toEqual(["× 2", undefined]);
  });

  it("says a unit price only in amounts the currency has", () => {
    const quantity = (currency: string, count: number, price: string) => line({ quantity: count, price }, "9999.00", currency)[0]!.replace(/\u00a0/g, " ");
    // no cents: 100 yen for eight is no price for one
    expect(quantity("JPY", 8, "100.00")).toBe("× 8");
    expect(quantity("JPY", 2, "25.00")).toBe("× 2");
    expect(quantity("JPY", 4, "100.00")).toBe("4 × ¥25");
    expect(quantity("KRW", 16, "1000.00")).toBe("× 16");
    expect(quantity("KRW", 2, "1000.00")).toBe("2 × ₩500");
    expect(quantity("CLP", 4, "1990.00")).toBe("× 4");
    expect(quantity("CLP", 2, "1990.00")).toBe("2 × CLP 995");
    // a line that is itself no whole yen says nothing for one
    expect(quantity("JPY", 5, "2.50")).toBe("× 5");
    expect(quantity("USD", 8, "100.00")).toBe("8 × $12.50");
    expect(quantity("EUR", 3, "100.00")).toBe("× 3");
    // three decimals
    expect(quantity("KWD", 8, "1.000")).toBe("8 × KWD 0.125");
    expect(quantity("KWD", 3, "1.000")).toBe("× 3");
  });

  it("wears the other cards' surface and buttons, and cuts no delivery step", () => {
    const surface = /class="w-full rounded-3xl bg-composer/;
    expect(html(createElement(OutboundCard, { message: purchase([{ name: "Cable", quantity: 2, price: "20.00" }], "20.00") }))).toMatch(surface);
    const steps = html(createElement(OrderTrackingView, { tracking: { step: "out_for_delivery", updatedAt: 0 } }));
    expect(steps).toContain("Out for delivery");
    expect(steps).not.toContain("truncate");
  });

  it("sends X counters that do not fit to a second row, and writes initials in the ink", () => {
    const post = html(createElement(XPostList, { posts: [samplePost("en", { avatarUrl: undefined })] }));
    const row = /data-x-metrics="" class="([^"]*)"/.exec(post)![1]!.split(" ");
    expect(row).toContain("flex-wrap");
    // a counter never gives up its own width, so it wraps instead of running into the next
    const counter = /class="([^"]*group\/m[^"]*)"/.exec(post)![1]!.split(" ");
    expect(counter).toContain("min-w-fit");
    expect(counter).not.toContain("min-w-0");
    expect(/data-x-avatar="" [^>]*class="([^"]*)"/.exec(post)![1]!.split(" ")).toContain("text-[var(--x-ink)]");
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
