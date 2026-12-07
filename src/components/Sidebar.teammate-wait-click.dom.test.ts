// @vitest-environment happy-dom
// M-20261207-029, M-20261207-030: a bot that waits on a teammate opens
// ITSELF when its row is clicked, as any other row does. From 0.8.190 (#6031)
// a click anywhere on the row of a bot waiting on one teammate opened the
// teammate's conversation instead, and the waiting bot could no longer be
// reached from its row. #6031 asked for the jump on the status only: the
// "Waiting on Milo…" line is now its own button to Milo's conversation, by
// mouse and by keyboard, and a press on it never also opens the row.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: "Synthetic reply.", at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
  ...extra,
} as Bot);

let state: AppState;
let root: Root;
let host: HTMLDivElement;
const actions: Action[] = [];
const sidebar = createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

async function draw() {
  const value = { state, dispatch, ...commands };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: sidebar })); });
}
function dispatch(action: Action) {
  actions.push(action);
  try { state = reducer(state, action); } catch { /* an action the test store does not hold */ }
}
async function click(target: Element) {
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
  await draw();
}
async function key(target: Element, name: string) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  await draw();
}

const row = (id: string) => host.querySelector(`[data-sidebar-bot-row="${id}"][role="button"]`)!;
const status = (id: string) => row(id).querySelector("[data-sidebar-teammate-wait]");
const opened = () => state.selectedId;

// Lina asked Milo for a review and waits on him; Milo's work runs in its own thread.
const linaWaitsOn = (waits: NonNullable<Bot["waitingOnTeammates"]>): Bot => bot("lina", "Lina", { waitingForTeammates: true, waitingOnTeammates: waits });
const milo = bot("milo", "Milo", { tasks: [{ threadId: "t-milo", title: "General", createdAt: 1 }, { threadId: "t-milo-work", title: "Pricing review", createdAt: 2 }] });

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  actions.length = 0;
  try { localStorage.clear(); } catch { /* none */ }
  state = {
    ...initialState, hydrated: true, selectedId: "atlas",
    bots: [bot("atlas", "Atlas"), linaWaitsOn([{ botId: "milo", name: "Milo", work: "Review the pricing page", threadId: "t-milo-work" }]), milo, bot("iris", "Iris")],
    groups: [], sections: ["Ops"],
  } as AppState;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("a bot waiting on a teammate (M-20261207-029)", () => {
  it("opens its own conversation when its row is clicked", async () => {
    await draw();
    expect(row("lina").textContent).toContain("Waiting on Milo: Review the pricing page…");
    await click(row("lina").querySelector("[data-sidebar-row-name]")!);
    expect(opened()).toBe("lina");
  });

  it("opens its own conversation from the keyboard on its row", async () => {
    await draw();
    await key(row("lina"), "Enter");
    expect(opened()).toBe("lina");
  });

  it("opens the awaited teammate's conversation from its status, and only that one", async () => {
    await draw();
    const line = status("lina")!;
    expect(line.tagName).toBe("BUTTON");
    expect(line.getAttribute("aria-label")).toBe("Waiting on Milo: Review the pricing page… · Open Milo");
    await click(line);
    expect(opened()).toBe("milo");
    // on the thread that holds the awaited work
    expect(JSON.stringify(actions)).toContain("t-milo-work");
  });

  it("leaves the row alone when Enter or Space presses the status", async () => {
    await draw();
    await key(status("lina")!, "Enter");
    await key(status("lina")!, " ");
    // the button's own native click does the jump; the row never opened Lina
    expect(opened()).toBe("atlas");
  });

  it("keeps a plain status when several teammates are awaited, and the row still opens its bot", async () => {
    state = { ...state, bots: state.bots.map((entry) => entry.id === "lina" ? linaWaitsOn([{ botId: "milo", name: "Milo" }, { botId: "iris", name: "Iris" }]) : entry) };
    await draw();
    expect(status("lina")).toBeNull();
    expect(row("lina").textContent).toContain("Waiting on Milo, Iris…");
    await click(row("lina").querySelector("[data-sidebar-row-name]")!);
    expect(opened()).toBe("lina");
  });
});
