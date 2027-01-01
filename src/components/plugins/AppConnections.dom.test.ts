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
  expect(host.textContent).toContain("calendars");
  await click("icloud");
  expect(host.textContent).toContain("calendars");
  const password = () => host.querySelector<HTMLInputElement>('input[type="password"]')!;
  host.querySelector<HTMLInputElement>('input[type="email"]')!.value = "ada@example.test";
  password().value = "dummy-value";
  request.mockRejectedValueOnce(new Error("dummy-value"));
  await click("connect");
  expect(password().value).toBe("");
  expect(host.innerHTML).not.toContain("dummy-value");
  password().value = "dummy-value";
  request.mockResolvedValueOnce({ connected: true, appleId: "ada@example.test", connectedAt: 42 })
    .mockResolvedValueOnce({ calendars: [{ id: "a", name: "Studio", allowed: false }, { id: "b", name: "Family", allowed: false }] });
  await click("connect");
  expect(host.textContent).toContain("ada@example.test");
  expect(password()).toBeNull();
  expect(host.textContent).toContain("calendars");
  const switches = host.querySelectorAll<HTMLButtonElement>('[role="switch"]');
  expect(switches).toHaveLength(2);
  request.mockResolvedValueOnce({ id: "a", allowed: true });
  switches[0]!.focus();
  await act(async () => switches[0]!.closest("label")!.click());
  expect(document.activeElement).toBe(switches[0]);
  expect(switches[0]!.closest('[data-ui-movable="calendarList"]')).toBeTruthy();
  expect(request).toHaveBeenLastCalledWith("/api/me/icloud-calendar/credentials", {
    method: "PUT", body: JSON.stringify({ connectedAt: 42, id: "a", allowed: true }),
  });
  expect(Array.from(switches, item => item.getAttribute("aria-checked"))).toEqual(["true", "false"]);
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

it("retries failed calendar discovery and shows an empty result", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  vi.mocked(api).mockResolvedValueOnce({ connected: true, appleId: "ada@example.test", connectedAt: 1 })
    .mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ calendars: [] });
  await act(async () => root.render(createElement(AppConnections, { summary: true, back: () => {} })));
  const retry = host.querySelector<HTMLButtonElement>('[data-ui-movable="calendarStatus"] button');
  expect(retry).toBeTruthy();
  await act(async () => retry!.click());
  expect(host.textContent).toContain("No calendars");
  await act(async () => root.unmount());
});
