// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { QuickAction, QuickMenu, QuickView } from "./protocol";
import { QuickBar } from "./QuickPanel";
import { QuickBarHost, useQuickMenu } from "./useQuickBar";
import { interfaceLayoutChoice } from "@/lib/interface-layout";

const store = vi.hoisted(() => ({ bots: [] as unknown[], dispatch: vi.fn() }));
vi.mock("@/state/store-selector", () => ({
  useStoreGetter: () => () => store,
  useStoreDispatch: () => store.dispatch,
  useStoreSelector: (select: (state: typeof store) => unknown) => select(store),
  useStreamSelector: () => undefined,
}));
vi.mock("@/lib/viewer", () => ({ viewerActorId: () => "ada" }));
vi.mock("./useQuickVoice", () => ({ useQuickVoice: () => ({ voice: undefined, handle: () => {} }) }));
vi.mock("../floating-bots/theme", () => ({ applyFloatingTheme: () => {}, useAppTheme: () => undefined }));
// The menu's avatars are drawn on a canvas, which this page does not have.
vi.mock("@/lib/app-icon-apply", () => ({ stagedArt: async () => null }));

it("hands the menu bar item each own bot as Name · Role, with its unread state, and only the texts the menu shows", () => {
  const bot = (id: string, name: string, title?: string, unread = false) =>
    ({ id, name, title, unread, ownerUserId: "ada", threadId: id + "-home", messages: [], tasks: [], color: "green" }) as unknown as Bot;
  store.bots = [bot("wren", "Wren", "Chief of staff"), bot("finch", "Finch", "Research, Writing", true), bot("robin", "Robin"),
    bot("lark", "Lark", "   "), { ...bot("crow", "Crow", "Scout"), ownerUserId: "grace" }];
  window.ogb = { quickBar: { subscribe: () => () => {}, snapshot() {} } } as unknown as Window["ogb"];
  let menu: QuickMenu | undefined;
  function Probe() { menu = useQuickMenu(); return null; }
  const root = createRoot(document.createElement("div"));
  try {
    flushSync(() => root.render(createElement(Probe)));
    expect(menu?.bots).toEqual([
      { id: "wren", name: "Wren", label: "Wren · Chief of staff", unread: false, busy: false, waiting: false, icon: undefined },
      { id: "finch", name: "Finch", label: "Finch · Research, Writing", unread: true, busy: false, waiting: false, icon: undefined },
      { id: "robin", name: "Robin", label: "Robin", unread: false, busy: false, waiting: false, icon: undefined },
      { id: "lark", name: "Lark", label: "Lark", unread: false, busy: false, waiting: false, icon: undefined },
    ]);
    expect(menu?.labels).toEqual({ unavailable: "Option Space unavailable", bar: "Quick bar",
      app: "Open Sagax", point: "Point at the screen", usage: "Usage", settings: "Settings", quit: "Quit Sagax" });
  } finally {
    flushSync(() => root.unmount());
    delete window.ogb;
  }
});

it("tells the main process which private conversation a pick goes to, and shows the bar what is held for it", () => {
  const bot = (id: string) => ({ id, name: id, ownerUserId: "ada", threadId: id + "-home", messages: [], tasks: [], color: "green" }) as unknown as Bot;
  store.bots = [bot("wren"), bot("finch")];
  let receive!: (action: QuickAction) => void;
  const snapshot = vi.fn<(view: QuickView | null) => void>();
  window.ogb = { quickBar: { subscribe(cb: typeof receive) { receive = cb; return () => {}; }, snapshot } } as unknown as Window["ogb"];
  const root = createRoot(document.createElement("div"));
  const act = (action: QuickAction) => flushSync(() => receive(action));
  const last = () => snapshot.mock.calls.at(-1)![0]!;
  try {
    flushSync(() => root.render(createElement(QuickBarHost, { showThreads: true })));
    act({ kind: "start", botId: "wren" });
    const target = { kind: "privateBot", account: location.origin, viewer: "ada", botId: "wren", threadId: "wren-home", revision: 1 };
    expect(last().target).toEqual(target);
    expect(last().picks).toBeUndefined();
    act({ kind: "picked", target, pick: { kind: "element", app: "Sheets", title: "Open tickets", text: "" } });
    expect(last().picks).toEqual([{ id: expect.any(String), app: "Sheets", label: "Open tickets", quoted: false }]);
    expect(last().target).toEqual(target);
    act({ kind: "pickEnd", reason: "timeout" });
    expect(last().pickNote).toBe("timeout");
    // Another bot, then back: the conversation is the same one but a pick started before no longer fits it.
    act({ kind: "choose", botId: "finch" });
    expect(last().target).toEqual({ ...target, botId: "finch", threadId: "finch-home", revision: 2 });
    expect(last().picks).toBeUndefined();
    act({ kind: "choose", botId: "wren" });
    expect(last().target).toEqual({ ...target, revision: 3 });
  } finally {
    flushSync(() => root.unmount());
    delete window.ogb;
  }
});

it("creates once on first send and routes a recent conversation by thread, scoped to the viewer", () => {
  const tasks = Array.from({ length: 7 }, (_, i) => ({ threadId: "t" + i, title: i === 3 ? "" : "Chat " + i, createdAt: i + 1 }));
  const bot = { id: "wren", name: "Wren", ownerUserId: "ada", threadId: "t6", messages: [], tasks, color: "green" };
  store.bots = [bot, { ...bot, id: "other", ownerUserId: "other" }];
  store.dispatch.mockClear();
  const snapshot = vi.fn<(data: QuickView | null) => void>();
  let receive!: (action: QuickAction) => void;
  window.ogb = { quickBar: { subscribe(cb: typeof receive) { receive = cb; return () => {}; }, snapshot } } as unknown as Window["ogb"];
  const root = createRoot(document.createElement("div"));
  const act = (action: QuickAction) => flushSync(() => receive(action));
  const send = { kind: "send", botId: "wren", text: "Notes" } as const;
  const host = document.createElement("div");
  document.body.append(host);
  const panel = createRoot(host);
  const input: NonNullable<Window["quickPanel"]>["input"] = action => {
    if (action.kind === "send") receive(action);
  };
  const draw = () => flushSync(() => panel.render(createElement(QuickBar, { input, view: snapshot.mock.calls.at(-1)![0]! })));
  interfaceLayoutChoice.set("claude");
  try {
    flushSync(() => root.render(createElement(QuickBarHost, { showThreads: true })));
    act({ kind: "start" });
    expect(snapshot.mock.calls.at(-1)![0]?.entry?.recent.map(c => c.threadId)).toEqual(["t6", "t5", "t4", "t3", "t2"]);
    act(send);
    act(send);
    expect(store.dispatch).toHaveBeenCalledTimes(1);
    const create = store.dispatch.mock.calls[0]![0];
    expect(create.type).toBe("newTask");
    flushSync(() => create.onThreadCreated({ ...bot, threadId: "fresh" }));
    expect(store.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "send", threadId: "fresh", text: "Notes" }));
    expect(snapshot.mock.calls.at(-1)![0]?.entry?.current).toBe("New conversation");
    act({ kind: "choose", botId: "wren", threadId: "t3" });
    act(send);
    expect(store.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "send", threadId: "t3" }));
    act({ kind: "choose", botId: "wren" });
    draw();
    const field = host.querySelector("input")!;
    for (const draft of ["First", "  Edited retry  "]) {
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, draft);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      flushSync(() => {
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      draw();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.querySelector('[role="status"]')?.textContent).toBe("Creating…");
      const attempt = store.dispatch.mock.calls.at(-1)![0];
      expect(attempt.type).toBe("newTask");
      flushSync(() => attempt.onError("offline"));
      draw();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("conversation");
      expect(field.value).toBe(draft);
      expect(document.activeElement).toBe(field);
    }
  } finally {
    panel.unmount();
    host.remove();
    flushSync(() => root.unmount());
    interfaceLayoutChoice.set("sagax");
    delete window.ogb;
  }
});

it("marks active work and approvals only for visible conversations", () => {
  window.ogb = { quickBar: {} } as unknown as Window["ogb"];
  const bot = { name: "Wren", ownerUserId: "ada", color: "green" };
  store.bots = [
    { ...bot, id: "a", tasks: [{ busy: true }, { activity: "waiting-on-you", hidden: true }] },
    { ...bot, id: "b", tasks: [{ busy: true, archivedAt: 1 }, { activity: "waiting-on-you" }] },
    { ...bot, id: "c", busy: true },
    // A closed conversation whose flag was never cleared asks for nothing.
    { ...bot, id: "d", tasks: [{ closedBy: "ada", activity: "waiting-on-you" }, { closedBy: "ada", activity: "working" }] },
    // Picked back up, it is busy again and counts.
    { ...bot, id: "e", tasks: [{ closedBy: "ada", busy: true, activity: "waiting-on-you" }] },
  ];
  const root = createRoot(document.createElement("div"));
  const capture = vi.fn();
  function Menu() {
    capture(useQuickMenu()?.bots);
    return null;
  }
  try {
    flushSync(() => root.render(createElement(Menu)));
    expect(capture).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: "a", busy: true, waiting: false }),
      expect.objectContaining({ id: "b", busy: false, waiting: true }),
      expect.objectContaining({ id: "c", busy: true, waiting: false }),
      expect.objectContaining({ id: "d", busy: false, waiting: false }),
      expect.objectContaining({ id: "e", busy: true, waiting: true }),
    ]);
  } finally {
    flushSync(() => root.unmount());
    delete window.ogb;
  }
});

it("tells the menu where the Quick bar's key only opens the bar", () => {
  window.ogb = { quickBar: { subscribe: () => () => {}, snapshot() {} } } as unknown as Window["ogb"];
  let menu: QuickMenu | undefined;
  function Probe() { menu = useQuickMenu(); return null; }
  const root = createRoot(document.createElement("div"));
  try {
    flushSync(() => root.render(createElement(Probe)));
    expect(menu?.quickEntry).toBeUndefined();
    flushSync(() => interfaceLayoutChoice.set("claude"));
    expect(menu?.quickEntry).toBe(true);
    flushSync(() => interfaceLayoutChoice.set("grok"));
    expect(menu?.quickEntry).toBeUndefined();
  } finally {
    flushSync(() => root.unmount());
    interfaceLayoutChoice.set("sagax");
    delete window.ogb;
  }
});

it("publishes a Dot only for that layout, including when its icon is hidden", () => {
  const old = interfaceLayoutChoice.get();
  const root = createRoot(document.createElement("div"));
  const key = "sagax.dotMenu.ada";
  store.bots = ["a", "b"].map(id => ({ id, name: id, ownerUserId: "ada", color: "green" }));
  window.ogb = { quickBar: {} } as unknown as Window["ogb"];
  let menu: QuickMenu | undefined;
  function Menu() { menu = useQuickMenu(); return null; }
  try {
    localStorage.setItem(key, "+b");
    for (const layout of ["sagax", "grok", "claude", "dots"] as const) {
      flushSync(() => {
        interfaceLayoutChoice.set(layout);
        root.render(createElement(Menu));
      });
      expect(menu?.dot).toEqual(layout === "dots" ? { botId: "b", visible: true, chord: "meta+." } : undefined);
    }
    localStorage.setItem(key, "-b");
    flushSync(() => window.dispatchEvent(new StorageEvent("storage", { key })));
    expect(menu?.dot).toEqual({ botId: "b", visible: false, chord: "meta+." });
  } finally {
    root.unmount();
    localStorage.removeItem(key);
    interfaceLayoutChoice.set(old);
    delete window.ogb;
  }
});
