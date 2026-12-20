// @vitest-environment happy-dom
// The light model menu (M-20261216-012, lot L4b; mockup E5 A, chosen
// D-20261216-038): off, the day's mode menu (the `all` and `reasoning`
// rows); on, one level, one column: the four modes, the favorites (five at
// most) and the model in use, "More models" opening the cascade the day's
// menu opens, and the effort as segmented buttons under the last hairline
// (the one effort rule of src/lib/effort-pick.ts). Two clicks from the
// closed chip to a level sent and the menu closed; no levels, no bar; a
// mode that imposes its level draws text, never greyed buttons. The guard
// M-20261130-015: every row comes from `sections` alone, no provider list
// of its own.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { ModelMenuRow, ModelMenuSection } from "@/lib/model-menu";
import type { ModelMode, ModeResolution } from "../../shared/model-mode";
import type { ReasoningRow } from "../../shared/mode-menu";
import { LightModelMenu, type LightModelMenuProps } from "./LightModelMenu";
import { ModelPanel, type ModelPanelProps } from "./ModelPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pick = (label: string) => ({ instanceId: "grok", model: label.toLowerCase(), engineLabel: "Grok", modelLabel: label });
const resolutions = (): Record<ModelMode, ModeResolution> => ({
  auto: { mode: "auto", pick: pick("Grok 4.7") },
  fast: { mode: "fast", pick: pick("Grok 4.7") },
  expert: { mode: "expert", pick: pick("Grok 4.7"), effort: "high" },
  heavy: { mode: "heavy", pick: pick("Grok 4.7") },
});
const mrow = (key: string, extra: Partial<ModelMenuRow> = {}): ModelMenuRow => ({ key, kind: "model", label: key, current: false, ...extra });
const sections = (extra: ModelMenuSection[] = []): ModelMenuSection[] => [
  { key: "favorites", label: "Favorites", rows: [mrow("claude-opus", { label: "Claude Opus 5.5" }), mrow("gpt-astra", { label: "GPT-6 Astra" })] },
  { key: "xai", label: "Grok", rows: [mrow("grok-47", { label: "Grok 4.7", current: true })] },
  ...extra,
];
const effortRow = (extra: Partial<ReasoningRow> = {}): ReasoningRow => ({ shown: true, disabled: false, choices: ["low", "high"], ...extra });

let host: HTMLDivElement;
let root: Root;
const props = (extra: Partial<LightModelMenuProps> = {}): LightModelMenuProps => ({
  light: true, current: "auto", resolutions: resolutions(), onPick: vi.fn(),
  sections: sections(), onPickRow: vi.fn(), onMoreModels: vi.fn(), ...extra,
});
const render = (extra?: Partial<LightModelMenuProps>) => {
  const given = props(extra);
  act(() => root.render(createElement(LightModelMenu, given)));
  return given;
};
const click = (selector: string) => {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`no ${selector}`);
  act(() => node.click());
};

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the light model menu (M-20261216-012)", () => {
  it("off: the day's menu, the `all` and `reasoning` rows and their cascades", () => {
    render({ light: false, custom: { onOpen: vi.fn() }, effort: { row: effortRow(), label: (level) => level ?? "Default", onOpen: vi.fn() } });
    expect(host.querySelector('[data-mode-row="all"]')).toBeTruthy();
    expect(host.querySelector('[data-mode-row="reasoning"]')).toBeTruthy();
    expect(host.querySelector("[data-mode-favorite]")).toBe(null);
    expect(host.querySelector("[data-light-more-models]")).toBe(null);
  });

  it("on: the four modes, no cascade row, favorites then the model in use, then More models", () => {
    render();
    expect(host.querySelector('[data-mode-row="all"]')).toBe(null);
    expect(host.querySelector('[data-mode-row="reasoning"]')).toBe(null);
    expect([...host.querySelectorAll<HTMLElement>("[data-mode-favorite]")].map((node) => node.getAttribute("data-mode-favorite"))).toEqual(["claude-opus", "gpt-astra", "grok-47"]);
    expect(host.querySelector('[data-mode-favorite="claude-opus"]')?.textContent).toContain("Claude Opus 5.5");
    // the model in use joins the favorites when it is not one (off Auto)
    expect(host.querySelector('[data-mode-favorite="grok-47"]')?.getAttribute("aria-checked")).toBe("true");
    const more = host.querySelector<HTMLElement>("[data-light-more-models]")!;
    expect(more.textContent).toContain("All models");
    expect(more.getAttribute("data-mode-row")).toBe("more");
    render({ autoOn: true });
    expect(host.querySelector('[data-mode-favorite="grok-47"]')).toBe(null);
  });

  it("models only (#8701, a layout whose box control chooses a model): no mode over the models, the same rows under", () => {
    render({ modelsOnly: true });
    expect(host.querySelector("[data-mode-row]:not([data-light-more-models])")).toBe(null);
    expect(host.querySelector("[data-mode-separator]")).toBe(null);
    expect([...host.querySelectorAll<HTMLElement>("[data-mode-favorite]")].map((node) => node.getAttribute("data-mode-favorite"))).toEqual(["claude-opus", "gpt-astra", "grok-47"]);
    expect(host.querySelector("[data-light-more-models]")).not.toBe(null);
    // the keyboard lands on the model in use; on Auto (none in use), on the first row
    expect(host.querySelector('[data-mode-favorite="grok-47"]')?.getAttribute("tabindex")).toBe("0");
    render({ modelsOnly: true, autoOn: true });
    expect(host.querySelector('[data-mode-favorite="claude-opus"]')?.getAttribute("tabindex")).toBe("0");
    const given = render({ modelsOnly: true });
    click('[data-mode-favorite="claude-opus"]');
    expect(given.onPickRow).toHaveBeenCalledWith(expect.objectContaining({ key: "claude-opus" }));
    // every other layout: the modes stay first
    render();
    expect(host.querySelector('[data-mode-row="auto"]')).not.toBe(null);
    expect(host.querySelector("[data-mode-separator]")).not.toBe(null);
  });

  it("on: five favorites at most, from the sections alone (M-20261130-015)", () => {
    const seven = Array.from({ length: 7 }, (_, index) => mrow(`fav-${index}`));
    render({ sections: [{ key: "favorites", label: "Favorites", rows: seven }, { key: "xai", label: "Grok", rows: [mrow("grok-47", { label: "Grok 4.7", current: true })] }] });
    expect(host.querySelectorAll("[data-mode-favorite]").length).toBe(6);
    // no favorites in the sections: no favorite rows, and nothing of its own
    render({ sections: [{ key: "top", rows: [{ key: "auto", kind: "auto", label: "Auto", current: false }] }] });
    expect(host.querySelector("[data-mode-favorite]")).toBe(null);
    expect(host.textContent).not.toContain("Grok");
  });

  it("on: More models opens the cascade the day's menu opens", () => {
    const given = render();
    click("[data-light-more-models]");
    expect(given.onMoreModels).toHaveBeenCalledTimes(1);
  });

  it("on: no levels, no bar; an imposed level draws text, never greyed buttons", () => {
    render({ effortBar: { mode: "auto", row: effortRow({ shown: false, choices: [] }), onPick: vi.fn() } });
    expect(host.querySelector("[data-model-light-effort]")).toBe(null);
    render({ effortBar: { mode: "expert", row: effortRow({ disabled: true, value: "high", choices: [] }), onPick: vi.fn() } });
    expect(host.querySelector("[data-model-light-effort-imposed]")).toBeTruthy();
    expect(host.querySelector("[data-model-effort-choice]")).toBe(null);
  });

  it("on: a level click sends it through the one effort rule and closes the menu", () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render({ effortBar: { mode: "auto", modelDefault: "medium", row: effortRow({ choices: ["low", "high"] }), onPick, onClose } });
    click('[data-model-effort-choice="high"]');
    expect(onPick).toHaveBeenCalledWith("high");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the light mode in the panel", () => {
  const panelProps = (extra: Partial<ModelPanelProps> = {}): ModelPanelProps => ({
    sections: sections(), onPick: vi.fn(), favorites: { keys: [], onToggle: vi.fn() },
    mark: () => null, autoOn: true, showSettings: true,
    effort: { title: "Reasoning effort", levels: ["low", "high"], modelDefault: "medium", onPick: vi.fn() },
    modes: { current: "auto", onPick: vi.fn(), light: true, onClose: vi.fn() },
    ...extra,
  });

  it("More models opens the existing cascade beside the menu, anchored on the More models row", () => {
    act(() => root.render(createElement(ModelPanel, panelProps())));
    click("[data-light-more-models]");
    expect(document.querySelector("[data-model-cascade-provider]")).toBeTruthy();
  });

  it("a level click sends it and closes the menu (two clicks from the closed chip)", () => {
    const given = panelProps();
    act(() => root.render(createElement(ModelPanel, given)));
    click('[data-model-effort-choice="high"]');
    expect(given.effort!.onPick).toHaveBeenCalledWith("high");
    expect(given.modes!.onClose).toHaveBeenCalledTimes(1);
  });
});