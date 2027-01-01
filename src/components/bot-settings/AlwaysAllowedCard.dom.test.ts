// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { BotEditorStore, initialState, type Bot } from "@/state/store";
import { AlwaysAllowedCard } from "./AccessSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("moves and hides the description and key independently without changing revocation", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const patch = vi.fn();
  const bot = { id: "demo", alwaysAllow: ["ask_bot:peer", "ArtifactData"] } as Bot;
  const value = { state: { ...initialState, bots: [bot, { id: "peer", name: "Ada" } as Bot] }, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshModels: vi.fn(), refreshInstances: vi.fn() };
  try {
    for (const layout of ["sagax", "claude", "dots", "grok"] as const) {
      interfaceLayoutChoice.set(layout);
      const saved = defaultUiLayout();
      const apply = (order: string[], hidden: string[]) => act(async () => {
        setUiLayout({ ...saved, zones: { ...saved.zones, permissionRow: { order, hidden } } });
        root.render(createElement(BotEditorStore, { value, children: createElement(AlwaysAllowedCard, { bot, patch }) }));
      });
      await apply(["key", "description"], []);
      const ids = () => Array.from(host.querySelectorAll("[data-ui-movable]"), node => node.getAttribute("data-ui-movable"));
      expect(ids()).toEqual(["key", "description", "key", "description"]);
      expect(host.textContent).toContain("Ada");
      await apply(["description"], ["key"]);
      expect(host.querySelector("[data-ui-movable=key] details")).toBeNull();
      await apply(["key"], ["description"]);
      expect(host.textContent).not.toContain("Ada");
      expect(host.querySelector("code")?.textContent).toBe("ask_bot:peer");
      expect(patch).not.toHaveBeenCalled();
      host.querySelector<HTMLButtonElement>("[data-bot-always-allowed] button[aria-label*='Ada']")!.click();
      expect(patch).toHaveBeenCalledWith({ alwaysAllow: ["ArtifactData"] });
      patch.mockClear();
    }
  } finally {
    await act(async () => root.unmount());
    interfaceLayoutChoice.set("sagax");
    resetUiLayoutStoreForTests();
  }
});
