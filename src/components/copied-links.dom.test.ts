// @vitest-environment happy-dom
// Every Copy link a person can press, with a server known: what reaches the
// clipboard names that server (src/lib/thread-refs.ts).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { applyServerDescriptor, resetServerFeatures } from "@/lib/server-features";
import type { Bot, Group, Task } from "@/state/store";

const fixture = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => "copied" as const), state: {} as Record<string, unknown> }));
vi.mock("@/lib/copy-text", () => ({ copyText: fixture.copyText }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/thread-preferences", async (load) => ({
  ...await load<typeof import("@/lib/thread-preferences")>(),
  useThreadsMode: () => "header" as const,
}));
vi.mock("@/state/store", async (load) => {
  const store = await load<typeof import("@/state/store")>();
  const state = () => ({ ...store.initialState, ...fixture.state });
  return {
    ...store,
    api: vi.fn(async () => ({})),
    useStore: () => ({ state: state(), dispatch: vi.fn() }),
    useStoreDispatch: () => vi.fn(),
    useStoreSelector: (select: (value: unknown) => unknown) => select(state()),
  };
});

const { PersonThreadPicker, TaskPicker } = await import("./TaskPicker");
const { SidebarThreadRow } = await import("./SidebarThreadRow");
const { ShareBotButton } = await import("./bot-profile/ShareBotButton");
const { BotActionsMenu } = await import("./bot-settings/BotActionsMenu");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task: Task = { threadId: "budget", title: "Budget", createdAt: 2, updatedAt: 4 } as Task;
const bot = { id: "atlas", name: "Atlas", title: "", description: "", color: "purple", threadId: "budget", tasks: [task], messages: [], modelSelection: { instanceId: "fixture", model: "m" } } as unknown as Bot;
const person = { id: "dm", threadId: "budget", name: "Ada", memberIds: [], humanIds: ["pr_ada", "pr_bob"], peopleDm: true, defaultResponder: { kind: "mentions" }, bulletin: "", createdAt: 1, messages: [], tasks: [task] } as unknown as Group;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  applyServerDescriptor({ environmentId: "server-one" });
  fixture.copyText.mockClear();
  fixture.state = { bots: [bot], groups: [person] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetServerFeatures();
});

const render = (element: ReturnType<typeof createElement>) => act(async () => { root.render(element); });
const click = async (selector: string) => {
  const target = document.body.querySelector<HTMLElement>(selector);
  expect(target, selector).not.toBeNull();
  await act(async () => { target!.click(); });
};
const threadLink = async () => {
  await click('button[aria-label="Actions for Budget"]');
  await click('[data-thread-menu-item="copy-link"]');
};
const copied = () => fixture.copyText.mock.calls.map(([text]) => text);

describe("a copied link names the server", () => {
  it("from a sidebar thread row", async () => {
    await render(createElement(SidebarThreadRow, {
      task, ownerId: "atlas", current: false, folders: [], locale: "en",
      onSelect: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(),
    }));
    await threadLink();
    expect(copied()).toEqual(["sagax://thread/budget?bot=atlas&server=server-one"]);
  });

  it("from a bot's thread picker", async () => {
    await render(createElement(TaskPicker, { bot, initialOpen: true }));
    await threadLink();
    expect(copied()).toEqual(["sagax://thread/budget?bot=atlas&server=server-one"]);
  });

  it("from a person conversation's thread picker", async () => {
    await render(createElement(PersonThreadPicker, { group: person, initialOpen: true }));
    await threadLink();
    expect(copied()).toEqual(["sagax://thread/budget?bot=dm&server=server-one"]);
  });

  it("from the Share dialog", async () => {
    await render(createElement(ShareBotButton, { bot, visibility: false, grants: false, open: true, onOpenChange: vi.fn() }));
    await click("[data-bot-share-copy]");
    expect(copied()).toEqual(["sagax://bot/atlas?server=server-one"]);
  });

  it("from the bot menu", async () => {
    await render(createElement(BotActionsMenu, { bot, anchor: { x: 10, y: 10 }, onAnchor: vi.fn(), onRename: vi.fn() }));
    await click('[data-menu-item="copy-bot-link"]');
    expect(copied()).toEqual(["sagax://bot/atlas?server=server-one"]);
  });
});
