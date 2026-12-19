// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import type { QuickAction, QuickView } from "./protocol";
import type { QuickMenu } from "./protocol";
import { QuickBarHost, useQuickMenu } from "./useQuickBar";

const store = vi.hoisted(() => ({ bots: [] as unknown[] }));
vi.mock("@/state/store-selector", () => ({
  useStoreGetter: () => () => store,
  useStoreDispatch: () => () => {},
  useStoreSelector: (select: (state: typeof store) => unknown) => select(store),
  useStreamSelector: () => undefined,
}));
vi.mock("@/lib/viewer", () => ({ viewerActorId: () => "ada" }));
vi.mock("./useQuickVoice", () => ({ useQuickVoice: () => ({ voice: undefined, handle: () => {} }) }));
vi.mock("../floating-bots/theme", () => ({ useAppTheme: () => undefined }));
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
      { id: "wren", name: "Wren", label: "Wren · Chief of staff", unread: false, icon: undefined },
      { id: "finch", name: "Finch", label: "Finch · Research, Writing", unread: true, icon: undefined },
      { id: "robin", name: "Robin", label: "Robin", unread: false, icon: undefined },
      { id: "lark", name: "Lark", label: "Lark", unread: false, icon: undefined },
    ]);
    // No heading line and no usage line in the menu, so no text for them.
    expect(menu?.labels).toEqual({ unavailable: "Option Space unavailable", bar: "Quick bar",
      app: "Open Sagax", settings: "Settings", quit: "Quit Sagax" });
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
