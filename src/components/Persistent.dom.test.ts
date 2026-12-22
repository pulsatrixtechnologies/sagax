// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { EffortRow } from "./ModelPicker.tsx-parts/EffortControls";
import { TeamSettingsDialog } from "./TeamSettingsDialog";

const state = vi.hoisted(() => ({
  bots: [] as Bot[],
  instances: [{
    instanceId: "codex", enabled: true, driverKind: "codex", displayName: "Codex",
    snapshot: { state: "available" },
    capabilities: { effortLevels: ["high", "persistent"] },
    models: { default: "one", options: [{ id: "one", label: "One", effortLevels: ["high", "persistent"] }, { id: "two", label: "Two", defaultEffort: "high" }] },
  }],
}));
vi.mock("@/state/store-selector", () => ({ useStoreFields: () => state, useStoreDispatch: () => vi.fn() }));
vi.mock("./ModelPicker", async () => ({ ModelPicker: () => null, ...(await import("@/lib/effort-label")) }));
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), api: async () => null }));

it.each(["one", "two"])("shows only supported efforts in the picker and team dialog for %s", async (model) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  const bot = { id: "ada", name: "Ada", section: "Editing", modelSelection: { instanceId: "codex", model, effort: "persistent" } } as Bot;
  state.bots = [bot];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(Fragment, null, createElement(EffortRow, { bot, compact: true }), createElement(TeamSettingsDialog, { team: "Editing", onClose: vi.fn() }))));
    act(() => document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
    const selects = Array.from(document.querySelectorAll("select")).filter(el => el.querySelector('option[value="high"]'));
    expect(selects).toHaveLength(2);
    const compact = host.querySelector("select")!;
    expect(compact.value).toBe(model === "one" ? "persistent" : "");
    if (model === "two") expect(compact.selectedOptions[0]?.textContent).toContain("High");
    for (const select of selects) {
      const option = select.querySelector<HTMLOptionElement>('option[value="persistent"]');
      if (model === "one") {
        expect(option?.textContent).toBe("Persistent");
        expect(option?.disabled).toBe(false);
      } else expect(option).toBeNull();
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
