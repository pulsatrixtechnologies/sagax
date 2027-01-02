// @vitest-environment happy-dom
// Opening the bot panel must not scroll the page. The panel takes focus while
// its entrance still sits off to the side; a bare focus() scrolls the document
// sideways for a few frames. Closing the panel returns focus the same way.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";

vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => false }));
vi.mock("./bot-settings/useSlackManagement", () => ({ useSlackManagementUrl: () => null }));
vi.mock("./bot-settings/useBotSettingsDerived", () => ({ useBotSettingsDerived: () => ({ botRoutines: [], patch: vi.fn() }) }));
vi.mock("@/state/store", async (importOriginal) => {
  const store = await importOriginal<typeof import("@/state/store")>();
  return { ...store, useStore: () => ({ state: store.initialState, dispatch: vi.fn(), flushBotPatches: vi.fn() }) };
});

import { BotSettingsDialog } from "./BotSettingsDialog";
import { DesktopCapabilitiesProvider } from "./DesktopCapabilities";

const bot = { id: "bot-1", name: "Maily", title: "", description: "Sorts the inbox.", messages: [], tasks: [] } as never as Bot;

describe("bot panel focus", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;
  const original = HTMLElement.prototype.focus;

  afterEach(() => {
    HTMLElement.prototype.focus = original;
    if (root) act(() => root?.unmount());
    container?.remove();
    delete (window as unknown as { ogb?: unknown }).ogb;
  });

  it("focuses the dialog and returns focus without scrolling the page", () => {
    (window as unknown as { ogb?: { platform: string } }).ogb = { platform: "darwin" };
    const seen: { el: HTMLElement; options: unknown }[] = [];
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      seen.push({ el: this, options });
      return original.call(this, options);
    };
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    seen.length = 0;

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root!.render(createElement(DesktopCapabilitiesProvider, null, createElement(BotSettingsDialog, { bot })));
    });
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeTruthy();
    const onDialog = seen.filter((call) => call.el === dialog);
    expect(onDialog.length).toBeGreaterThan(0);
    for (const call of onDialog) expect(call.options).toEqual({ preventScroll: true });

    seen.length = 0;
    act(() => root!.unmount());
    root = undefined;
    const restored = seen.filter((call) => call.el === opener);
    expect(restored.map((call) => call.options)).toContainEqual({ preventScroll: true });
    opener.remove();
  });

  it("gives the focus to the header's gear when it was hidden while the panel was open", () => {
    const gear = document.createElement("button");
    gear.dataset.chatBotPanel = "";
    document.body.append(gear);
    (document.activeElement as HTMLElement | null)?.blur();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root!.render(createElement(DesktopCapabilitiesProvider, null, createElement(BotSettingsDialog, { bot })));
    });
    act(() => root!.unmount());
    root = undefined;
    expect(document.activeElement).toBe(gear);
    gear.remove();
  });
});
