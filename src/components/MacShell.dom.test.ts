// @vitest-environment happy-dom
import { act, createElement as h, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ShellLayout } from "@/App.tsx-parts/ShellLayout";
import type { ShellNavigation } from "@/App.tsx-parts/useShellNavigation";
import { t } from "@/lib/i18n";
import { cacheDesktopCapabilities, initialDesktopCapabilities } from "@/lib/desktop";
import { BotEditorStore, initialState } from "@/state/store";
import { DesktopCapabilitiesProvider } from "./DesktopCapabilities";
import { UiCustomizeProvider, useUiCustomize } from "./ui-customize";

let root: Root;
function Customize() {
  const { begin } = useUiCustomize();
  return h("button", { id: "customize", onClick: () => begin() });
}

async function mount(connected: boolean, everConnected = false, hydrated = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ogb", { platform: "darwin" });
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} removeEventListener() {} });
  cacheDesktopCapabilities(initialDesktopCapabilities());
  const state = { ...initialState, connected, everConnected, hydrated };
  const shell = { state, captionChrome: {}, dispatch: vi.fn(), capabilities: initialDesktopCapabilities(), org: null } as unknown as ShellNavigation;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const content = h(BotEditorStore, { value: shell as never, children: h(Fragment, null, h(Customize), h(ShellLayout, shell)) });
  const children = h(UiCustomizeProvider, { children: content });
  await act(async () => root.render(h(DesktopCapabilitiesProvider, { children })));
}

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each([[false, false], [false, true], [true, true]])("keeps the Mac drag strip without a bot (connected %s, ever connected %s)", async (connected, everConnected) => {
  await mount(connected, everConnected);
  expect(document.querySelector("main [data-window-drag-strip][data-window-drag]")).toBeTruthy();
});

it("never says there is no bot before the bots are in", async () => {
  await mount(true, true, false);
  expect(document.querySelector("main")!.textContent).toContain(t("app.connecting"));
  expect(document.querySelector("main")!.textContent).not.toContain(t("app.empty.title"));
  act(() => root.unmount());
  await mount(true, true);
  expect(document.querySelector("main")!.textContent).toContain(t("app.empty.title"));
});

it("keeps the Mac toggle in the same ordered row as Search while customizing", async () => {
  await mount(true);
  act(() => document.getElementById("customize")!.click());
  const toggle = document.querySelector<HTMLElement>('[data-ui-movable="collapse"]')!;
  const search = document.querySelector('[data-ui-movable="search"]')!;
  expect(toggle.parentElement).toBe(search.parentElement);
  expect(toggle.nextElementSibling).toBe(search);
  act(() => { toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  expect(search.nextElementSibling).toBe(toggle);
  act(() => toggle.querySelector<HTMLButtonElement>("[data-ui-movable-hide]")!.click());
  expect(document.querySelector('[data-ui-movable="collapse"]')).toBeNull();
  expect(search.isConnected).toBe(true);
});
