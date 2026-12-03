// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import type { InstanceInfo } from "@/state/store";
import { EngineRow } from "./EnginesSettings";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async () => ({ candidates: [] })),
  useStore: () => ({ state: { bots: [], instances: [] }, refreshInstances: vi.fn() }),
}));

it("keeps the custom CLI path on an 18px line", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const instance = {
    instanceId: "nimbus", driverKind: "claudeAgent", displayName: "Nimbus", cliDefault: "nimbus",
    snapshot: { state: "available", authenticated: true }, models: { default: "example-model", options: [] },
  } satisfies InstanceInfo;
  try {
    act(() => root.render(createElement(EngineRow, { instance, part: "details", connectors: false })));
    await act(async () => {
      const edit = [...host.querySelectorAll("button")].find(button => button.textContent === t("engines.setCli"));
      expect(edit).toBeDefined();
      edit!.click();
    });
    const field = host.querySelector<HTMLInputElement>("input[type=text]");
    expect(field?.classList.contains("text-[12px]/[18px]")).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
