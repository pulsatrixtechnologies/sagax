// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { api } from "@/state/store";
import { AppConnections } from "./AppConnections";

vi.mock("@/state/store", () => ({ api: vi.fn(), useStoreOptional: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("clears the masked password even on failure and removes the connection", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const request = vi.mocked(api);
  request.mockResolvedValueOnce({ connected: false });
  await act(async () => root.render(createElement(AppConnections, { back: () => {} })));
  const click = async (id: string) => act(async () => host.querySelector<HTMLButtonElement>(`[data-ui-movable="${id}"] button`)!.click());
  expect(host.textContent).toContain("later version");
  await click("icloud");
  expect(host.textContent).toContain("later version");
  const password = () => host.querySelector<HTMLInputElement>('input[type="password"]')!;
  host.querySelector<HTMLInputElement>('input[type="email"]')!.value = "ada@example.test";
  password().value = "dummy-value";
  request.mockRejectedValueOnce(new Error("dummy-value"));
  await click("connect");
  expect(password().value).toBe("");
  expect(host.innerHTML).not.toContain("dummy-value");
  password().value = "dummy-value";
  request.mockResolvedValueOnce({ connected: true, appleId: "ada@example.test" });
  await click("connect");
  expect(host.textContent).toContain("ada@example.test");
  expect(password()).toBeNull();
  expect(host.textContent).toContain("later version");
  request.mockResolvedValueOnce({ connected: false });
  await click("disconnect");
  expect(host.textContent).not.toContain("ada@example.test");
  await act(async () => root.unmount());
  host.remove();
});

it("uses saved card order and visibility in each layout", async () => {
  const { setUiLayout, defaultUiLayout, resetUiLayoutStoreForTests } = await import("@/lib/ui-layout/preference");
  const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
  const host = document.createElement("div");
  const root = createRoot(host);
  const team = { id: "t", name: "Studio" };
  vi.mocked(api).mockImplementation(async path => path.endsWith("telegram-groups") ? { groups: [] } : { connected: false });
  try {
    for (const layout of ["sagax", "claude", "dots", "grok"] as const) {
      interfaceLayoutChoice.set(layout);
      const saved = defaultUiLayout();
      saved.zones.appConnections = { order: ["telegram", "icloud"], hidden: [] };
      await act(async () => {
        setUiLayout(saved);
        root.render(createElement(AppConnections, { team, back: () => {}, key: layout }));
      });
      const cards = () => Array.from(host.querySelectorAll("[data-ui-movable]"), node => node.getAttribute("data-ui-movable"));
      expect(cards()).toEqual(["telegram", "icloud"]);
      await act(async () => setUiLayout({ ...saved, zones: { ...saved.zones, appConnections: { order: ["icloud"], hidden: ["telegram"] } } }));
      expect(cards()).toEqual(["icloud"]);
    }
  } finally {
    await act(async () => root.unmount());
    interfaceLayoutChoice.set("sagax");
    resetUiLayoutStoreForTests();
  }
});
