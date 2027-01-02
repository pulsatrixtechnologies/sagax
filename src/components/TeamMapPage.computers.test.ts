// @vitest-environment happy-dom
// The Team map computer button opens the same Add computer modal as Remote
// sessions (AddComputerDialog). The old side panel is gone.
import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPersonalSections, writePersonalSections, EMPTY_PERSONAL_SECTIONS } from "@/lib/personal-sections";
import { initialState } from "@/state/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ session: { kind: "session", id: "s", label: "Phone", scopes: ["client"], expiresAt: 1 } as Record<string, unknown> }));
vi.mock("@/lib/session", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/session")>()), readSessionState: async () => fixture.session }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, bots: [] }, dispatch: vi.fn() }), api: vi.fn(async () => ({ occupancy: {}, collaborations: [], queued: [], running: [] })) };
});
vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => ({ id: "org" }) }));
vi.mock("./remote-session/AddComputerDialog", () => ({ AddComputerDialog: (props: { onClose: () => void }) => createElement("div", { "data-add-computer-dialog": "", role: "dialog" }, createElement("button", { "data-close": "", onClick: props.onClose })) }));
vi.mock("./remote-session/remote-hosts-client", async (importOriginal) => ({ ...(await importOriginal<typeof import("./remote-session/remote-hosts-client")>()), fetchRemoteHosts: async () => ({ available: true, hosts: [] }) }));
vi.mock("./team-map/TeamMapOrgChart", () => ({ TeamMapOrgChart: () => null }));

const { TeamMapPage } = await import("./TeamMapPage");

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } })));
});
afterEach(() => { host.remove(); vi.unstubAllGlobals(); });

async function render() {
  const root = createRoot(host);
  await act(async () => { root.render(createElement(TeamMapPage)); });
  await act(async () => { await Promise.resolve(); });
  return root;
}

describe("Team map computer button", () => {
  it("opens the Add computer modal and renders no side panel", async () => {
    const root = await render();
    const button = host.querySelector<HTMLButtonElement>(`button[aria-label="Computers"]`);
    expect(button).not.toBeNull();
    expect(host.querySelector("[data-add-computer-dialog]")).toBeNull();
    await act(async () => { button!.click(); });
    expect(host.querySelector("[data-add-computer-dialog]")).not.toBeNull();
    expect(host.querySelector("[data-computers-panel]")).toBeNull();
    expect(host.querySelector("aside")).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-close]")!.click(); });
    expect(host.querySelector("[data-add-computer-dialog]")).toBeNull();
    expect(initialState).toBeDefined();
    act(() => root.unmount());
  });

  it("the Add menu Unattended computer entry opens the same modal", async () => {
    const root = await render();
    const entry = host.querySelector<HTMLElement>("[data-team-map-unattended]");
    expect(entry).not.toBeNull();
    await act(async () => { entry!.click(); });
    expect(host.querySelector("[data-add-computer-dialog]")).not.toBeNull();
    act(() => root.unmount());
  });
});

it("lets a member remove all empty personal teams from one customizable menu item", async () => {
  writePersonalSections({ sections: [
    { name: "North", items: [] }, { name: "South", items: [] }, { name: "West", items: ["bot:b1"] },
  ] });
  const root = await render();
  try {
    const selector = '[data-ui-id="work.teamMenu.removeEmpty"] button';
    const entry = host.querySelector<HTMLButtonElement>(selector);
    expect(entry?.textContent).toContain("Remove empty teams");
    await act(async () => { entry!.click(); });
    expect(readPersonalSections()?.sections).toEqual([{ name: "West", items: ["bot:b1"] }]);
    expect(host.querySelector(selector)).toBeNull();
    expect(host.querySelector("[role=status]")?.textContent).toContain("2 teams removed");
  } finally {
    act(() => root.unmount());
    writePersonalSections(EMPTY_PERSONAL_SECTIONS);
  }
});

it("opens Customize on a team command and retains keyboard focus after hiding and restoring it", async () => {
  const { UiCustomizeProvider, UiCustomizeChrome, UiCustomizeContextMenu } = await import("./ui-customize");
  writePersonalSections({ sections: [{ name: "North", items: [] }] });
  const root = createRoot(host);
  const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  try {
    await act(async () => root.render(createElement(UiCustomizeProvider, null,
      createElement(TeamMapPage), createElement(UiCustomizeChrome), createElement(UiCustomizeContextMenu))));
    const menu = find("[data-team-map-add]");
    menu.setAttribute("open", "");
    await act(async () => {
      find('[data-ui-movable="removeEmpty"] button').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
    });
    await act(async () => find("[data-ui-customize-menu-action]").click());
    menu.setAttribute("open", "");
    const hide = find('[data-ui-movable-hide="removeEmpty"]');
    expect(hide.closest("[role=toolbar]")?.getAttribute("aria-label")).toBe(find('[data-ui-movable="removeEmpty"]').textContent);
    hide.focus();
    await act(async () => hide.click());
    await new Promise(resolve => requestAnimationFrame(resolve));
    expect(document.activeElement).not.toBe(document.body);
    const restore = find('[data-ui-customize-restore="removeEmpty"]');
    restore.focus();
    await act(async () => restore.click());
    await new Promise(resolve => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(find("[data-team-map-add] summary"));
  } finally {
    act(() => root.unmount());
    writePersonalSections(EMPTY_PERSONAL_SECTIONS);
  }
});
