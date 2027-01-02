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
import { UiCustomizeChrome, UiCustomizeProvider, useUiCustomize } from "./ui-customize";
import { key, press } from "./ui-customize/customize-driver.fixture";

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
  const children = h(UiCustomizeProvider, null, content, h(UiCustomizeChrome));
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

it("keeps the Mac toggle where it stands while customizing, and still moves and hides it", async () => {
  await mount(true);
  const place = () => document.querySelector<HTMLElement>('.window-no-drag > [data-ui-movable="collapse"]')?.parentElement;
  const before = place()!;
  const at = before.style.marginLeft;
  act(() => document.getElementById("customize")!.click());
  expect(place()).toBe(before);
  expect(before.style.marginLeft).toBe(at);
  key("collapse", "ArrowRight");
  expect(place()!.style.marginLeft).not.toBe(at);
  press("collapse", "eye");
  expect(place()).toBeUndefined();
  expect(document.querySelector('[data-ui-movable="search"]')).toBeTruthy();
});
