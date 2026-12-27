// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import * as store from "@/state/store";
import { TeamMemoryDialog } from "./TeamMemoryDialog";

it("keeps the full draft above the current team note and retries with the reviewed revision", async () => {
  const entry = { id: "e1", name: "Dispatch", kind: "decision", detail: "North dock", source: { botName: "Scout" }, aliases: [], updatedAt: 1, status: "accepted" };
  const current = { ...entry, detail: "South dock", updatedAt: 2 };
  const detail = "Friday morning.\n".repeat(30) + "Last trip";
  const changes = { kind: "term", name: "Dispatch schedule", detail };
  const api = vi.spyOn(store, "api").mockResolvedValueOnce({ entries: [entry] })
    .mockRejectedValueOnce(new store.ApiError("Changed", 409, { entry: current }))
    .mockResolvedValueOnce({ entries: [{ ...current, ...changes }] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(TeamMemoryDialog, { section: "Ops", label: "Ops", onClose() {} })));
    await vi.waitFor(() => expect(host.textContent).toContain(entry.name));
    const open = () => flushSync(() => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes(entry.name))!.click());
    open();
    flushSync(() => host.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')!.click());
    flushSync(() => document.querySelectorAll<HTMLElement>('[role="option"]')[3]!.click());
    const name = host.querySelector("input")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, changes.name);
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const area = host.querySelector("textarea")!;
    expect(area.value).toBe(entry.detail);
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, detail);
      area.dispatchEvent(new Event("input", { bubbles: true }));
      area.blur();
    });
    expect(api).toHaveBeenCalledTimes(1);
    const save = () => host.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
    save();
    await vi.waitFor(() => expect(host.textContent).toContain(current.detail));
    expect(host.querySelector("textarea")?.value).toBe(detail);
    expect(host.querySelector('[role="alert"]')).toBeTruthy();
    save();
    await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
    expect(api).toHaveBeenCalledTimes(3);
    for (const revision of [1, 2]) {
      const [url, init] = api.mock.calls[revision]!;
      expect(url).toBe("/api/team-memory/e1?section=Ops");
      expect(init?.method).toBe("PATCH");
      expect(JSON.parse(String(init?.body))).toEqual({ ...changes, expectedUpdatedAt: revision });
    }
    open();
    expect(host.querySelector("textarea")?.value).toBe(detail);
    expect(host.querySelector("input")?.value).toBe(changes.name);
    const layout = moveInZone(defaultUiLayout(), "botPage", "note:version", 0);
    flushSync(() => setUiLayout(hideInZone(layout, "botPage", "note:name")));
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("[data-settings-group]")?.getAttribute("data-settings-group")).toBe("team-note-version");
  } finally {
    resetUiLayoutStoreForTests();
    root.unmount();
    host.remove();
    api.mockRestore();
  }
});
