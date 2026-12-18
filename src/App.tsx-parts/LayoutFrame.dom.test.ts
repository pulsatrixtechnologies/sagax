// @vitest-environment happy-dom
// Interface layouts, lot D4a (M-20261217-036, #8348): the frame a layout draws
// around the main column. The `rounds` top (Claude Duet) puts its three round
// buttons over a centred column and opens the person's Primary Bot once at
// launch, Duet's one thread; every other layout, Sagax first, gets the main
// column back untouched, so the default window draws exactly as before.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { hiddenKey } from "@/lib/sidebar-hidden";
import { setLocale } from "@/lib/i18n";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(() => new Promise(() => {})),
}));

const { LayoutFrame } = await import("./LayoutFrame");
const { resetPrimaryBotLaunchForTests } = await import("@/lib/primary-bot-launch");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string, name: string, patch: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], ...patch,
} as Bot);
const team = [bot("atlas", "Atlas"), bot("nova", "Nova", { chiefOfStaff: true })];

let root: Root;
let container: HTMLDivElement;
let dispatched: Action[];

async function draw(state: Partial<AppState> = {}) {
  const value = {
    state: { ...initialState, connected: true, hydrated: true, selectedId: "atlas", bots: team, config: { profile: { name: "Sample Person" } }, ...state } as AppState,
    dispatch: (action: Action) => { dispatched.push(action); },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  const frame = createElement(LayoutFrame, { botId: "atlas", botListOpen: false, onOpenBotList: () => {}, children: createElement("main", { "data-test-main": "" }) });
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: createElement("div", { "data-test-host": "" }, frame) })); });
}
const wear = (id: InterfaceLayoutId) => interfaceLayoutChoice.set(id);
const host = () => container.querySelector("[data-test-host]")!;
const opens = () => dispatched.filter((action) => action.type === "select").map((action) => (action as { id: string }).id);

beforeEach(() => {
  setLocale("en");
  dispatched = [];
  resetPrimaryBotLaunchForTests();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("a layout without the rounds top", () => {
  it("gives the main column back untouched, and opens nothing", async () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => layout !== "duet")) {
      wear(id);
      await draw();
      expect(host().children).toHaveLength(1);
      expect(host().firstElementChild!.hasAttribute("data-test-main")).toBe(true);
      expect(container.querySelector("[data-rounds-header]")).toBeNull();
    }
    expect(dispatched).toEqual([]);
  });
});

describe("the rounds top over a centred column (Claude Duet)", () => {
  it("draws the three rounds over the main column, centred", async () => {
    wear("duet");
    await draw();
    const frame = host().querySelector<HTMLElement>("[data-layout-frame]")!;
    expect(frame).not.toBeNull();
    const rounds = frame.querySelector<HTMLElement>("[data-rounds-header]")!;
    const column = frame.querySelector<HTMLElement>("[data-layout-column]")!;
    // the rounds over the column, at the column's width
    expect(rounds.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rounds.parentElement!.className).toContain("max-w-[760px]");
    expect(column.getAttribute("data-layout-column")).toBe("centered");
    expect(column.className).toContain("max-w-[760px]");
    expect(column.querySelector("[data-test-main]")).not.toBeNull();
  });

  it("opens the Primary Bot's conversation once, at launch", async () => {
    wear("duet");
    await draw();
    expect(opens()).toEqual(["nova"]);
    dispatched = [];
    // the person goes to another bot: the frame never pulls them back
    await draw({ selectedId: "atlas" });
    expect(opens()).toEqual([]);
  });

  it("waits for the snapshot and the person's identity before choosing", async () => {
    wear("duet");
    await draw({ hydrated: undefined });
    await draw({ config: null });
    expect(opens()).toEqual([]);
    await draw();
    expect(opens()).toEqual(["nova"]);
  });

  it("keeps the conversation on screen when it already is the Primary Bot's, or when there is none to open", async () => {
    wear("duet");
    await draw({ selectedId: "nova" });
    expect(opens()).toEqual([]);
    resetPrimaryBotLaunchForTests();
    await draw({ bots: [bot("atlas", "Atlas")] });
    expect(opens()).toEqual([]);
    resetPrimaryBotLaunchForTests();
    // a Primary Bot the person hid from the list stays hidden
    await draw({ sidebarHiddenKeys: new Set([hiddenKey("bot", "nova")]) });
    expect(opens()).toEqual([]);
  });

  it("never opens another person's Primary Bot shared with the viewer", async () => {
    wear("duet");
    await draw({
      bots: [bot("atlas", "Atlas"), bot("nova", "Nova", { chiefOfStaff: true, ownerUserId: "someone-else" } as Partial<Bot>)],
      config: { profile: { name: "Sample Person" }, viewer: { principalId: "me" } } as AppState["config"],
    });
    expect(opens()).toEqual([]);
  });
});
