// @vitest-environment happy-dom
// The custom CLI path saves on Enter. An input method's confirming Enter
// (isComposing, or keyCode 229 after compositionend) is the candidate, not
// a save: probing then would register a half-typed path.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import type { InstanceInfo } from "@/state/store";
import { EngineRow } from "./EnginesSettings";

// Leave both requests pending: the assertion is that the probe was or was
// not sent, and a resolved probe would set state after the key handler.
const api = vi.hoisted(() => vi.fn((path: string) => new Promise<void>(() => {
  void path;
})));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api,
  useStore: () => ({ state: { bots: [], instances: [] }, refreshInstances: vi.fn(), refreshModels: vi.fn() }),
}));

const instance = {
  instanceId: "nimbus", driverKind: "claudeAgent", displayName: "Nimbus", cliDefault: "nimbus",
  snapshot: { state: "available", authenticated: true }, models: { default: "example-model", options: [] },
} satisfies InstanceInfo;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.mockClear();
  api.mockImplementation((path: string) => new Promise<void>(() => {
    void path;
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function probes(): unknown[][] {
  return api.mock.calls.filter(([path]) => path === "/api/cli-test");
}

async function openPath(): Promise<HTMLInputElement> {
  act(() => root.render(createElement(EngineRow, { instance, part: "details", connectors: false })));
  await act(async () => {
    const edit = [...host.querySelectorAll("button")].find((button) => button.textContent === t("engines.setCli"));
    expect(edit).toBeDefined();
    edit!.click();
  });
  const field = host.querySelector<HTMLInputElement>(`input[aria-label="${t("engines.customAria", { name: "Nimbus" })}"]`);
  expect(field).not.toBeNull();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field!, "/opt/bin/nimbus");
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return field!;
}

function pressEnter(field: HTMLInputElement, composition: { isComposing?: boolean; keyCode?: number }): void {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  Object.defineProperties(event, Object.getOwnPropertyDescriptors(composition));
  act(() => { field.dispatchEvent(event); });
}

it("leaves a composing Enter alone and probes the path on a plain Enter", async () => {
  const field = await openPath();
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    pressEnter(field, composition);
    expect(probes()).toEqual([]);
  }
  pressEnter(field, {});
  expect(probes()).toHaveLength(1);
});
