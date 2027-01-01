// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { BotEditorStore, initialState, type Bot } from "@/state/store";
import { peerAllowKey } from "../../../server/peers/peer-approval-key";
import { ARTIFACT_DATA_TOOL } from "../../../shared/artifact-data-consent";
import { AlwaysAllowedCard } from "./AccessSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/lib/perspicax-org", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  useOrgPeople: () => new Map(),
}));

it("moves and hides the description and key independently without changing revocation", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const patch = vi.fn();
  const peer = "abcde012-1234-4567-890a-000000000001";
  const grant = peerAllowKey("ask_bot", peer);
  const bot = { id: "demo", alwaysAllow: [grant, ARTIFACT_DATA_TOOL] } as Bot;
  const value = { state: { ...initialState, bots: [bot, { id: peer, name: "Ada\u202e" } as Bot] }, dispatch: vi.fn(), flushBotPatches: vi.fn(), refreshModels: vi.fn(), refreshInstances: vi.fn() };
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
      expect(host.querySelector("bdi")?.textContent).toContain("“\u2068Ada\u2069”");
      expect(host.textContent).not.toContain("\u202e");
      await apply(["description"], ["key"]);
      expect(host.querySelector("[data-ui-movable=key] details")).toBeNull();
      await apply(["key"], ["description"]);
      expect(host.textContent).not.toContain("Ada");
      expect(host.querySelector("code")?.textContent).toBe(grant);
      expect(patch).not.toHaveBeenCalled();
      host.querySelector<HTMLButtonElement>("[data-bot-always-allowed] button[aria-label*='Ada']")!.click();
      expect(patch).toHaveBeenCalledWith({ alwaysAllow: [ARTIFACT_DATA_TOOL] });
      patch.mockClear();
    }
  } finally {
    await act(async () => root.unmount());
    interfaceLayoutChoice.set("sagax");
    resetUiLayoutStoreForTests();
  }
});
