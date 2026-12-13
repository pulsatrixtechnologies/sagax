// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBotListDrawer } from "./use-bot-list-drawer";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Drawer({ selectedId, botThread, view }: { selectedId: string; botThread?: string; view: string }) {
  const { drawerOpen, setDrawerOpen, noteDrawerAction } = useBotListDrawer({
    selectedId, botThread, view, pluginsOpen: false, settingsOpen: false,
  });
  return createElement("div", { onClickCapture: drawerOpen ? noteDrawerAction : undefined },
    createElement("button", { "data-open": "", onClick: () => setDrawerOpen(true), "aria-expanded": drawerOpen }, "Open bots"),
    createElement("button", { "data-pick": "" }, "Pick a bot"),
    createElement("button", { "data-sidebar-section-header": "" }, "Expand a team"),
  );
}

const draw = (selectedId: string, botThread?: string, view = "chat") =>
  act(async () => root.render(createElement(Drawer, { selectedId, botThread, view })));
const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
const open = () => host.querySelector("[data-open]")?.getAttribute("aria-expanded");

it("keeps the phone drawer open while the initial selection and conversation settle", async () => {
  await draw("");
  await click("[data-open]");
  await draw("atlas", "main");
  expect(open()).toBe("true");
});

it("closes when a conversation picked from the drawer arrives", async () => {
  await draw("atlas", "main");
  await click("[data-open]");
  await click("[data-pick]");
  await draw("nimbus", "main");
  expect(open()).toBe("false");
});

it("keeps the drawer open after expanding a team, then closes on page navigation", async () => {
  await draw("atlas", "main");
  await click("[data-open]");
  await click("[data-sidebar-section-header]");
  await draw("atlas", "restored");
  expect(open()).toBe("true");
  await draw("atlas", "restored", "routines");
  expect(open()).toBe("false");
});

it("releases the composer on opening while preserving button focus", async () => {
  await draw("orchard");
  const field = document.createElement("textarea");
  host.append(field);
  field.focus();
  await click("[data-open]");
  expect(document.activeElement).not.toBe(field);
  const button = host.querySelector<HTMLButtonElement>("[data-open]")!;
  button.focus();
  await click("[data-open]");
  expect(document.activeElement).toBe(button);
});
