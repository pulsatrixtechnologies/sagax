// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { activeLocale, setLocale, t } from "@/lib/i18n";
import { settingsLeaveAllowed } from "@/lib/settings-leave-guard";
import { TelemetrySettings } from "./TelemetrySettings";

const confirm = vi.hoisted(() => vi.fn(async () => false));
vi.mock("../ConfirmProvider", async (original) => ({
  ...await original<typeof import("../ConfirmProvider")>(),
  useConfirm: () => confirm,
}));
vi.mock("@/lib/telemetry", () => ({
  saveTelemetry: async () => { throw new TypeError("Failed to fetch"); },
  testTelemetry: async () => { throw new Error("Action refusée"); },
  loadTelemetry: async () => ({ enabled: false, endpoint: null, serviceName: null, headerNames: [] }),
}));

it("asks before leaving an unsaved service name even without a collector address", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(TelemetrySettings)));
    expect(await settingsLeaveAllowed()).toBe(true);
    const field = host.querySelector<HTMLInputElement>('[data-settings-row="telemetry.serviceName"] input')!;
    const change = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    change("Studio");
    expect(await settingsLeaveAllowed()).toBe(false);
    expect(field.value).toBe("Studio");
    confirm.mockResolvedValueOnce(true);
    expect(await settingsLeaveAllowed()).toBe(true);
    change("");
    expect(await settingsLeaveAllowed()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
    change("Studio");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(await settingsLeaveAllowed()).toBe(true);
});

it("explains network failures in French while keeping a readable rejection and the draft", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const previous = activeLocale();
  setLocale("fr");
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(TelemetrySettings)));
    const field = host.querySelector<HTMLInputElement>('[data-settings-row="telemetry.endpoint"] input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "https://example.invalid");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const [label, message] of [[t("telemetry.test"), "Action refusée"], [t("telemetry.save"), t("error.plain.unreachable")]]) {
      await act(async () => { [...host.querySelectorAll("button")].find((button) => button.textContent === label)!.click(); });
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
      expect(field.value).toBe("https://example.invalid");
    }
  } finally {
    act(() => root.unmount());
    setLocale(previous);
    vi.unstubAllGlobals();
  }
});
