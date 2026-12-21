// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type Bot } from "@/state/store";
import { BotThreadList } from "./Sidebar";

it("keeps explicit folder choices across remounts and reveals a newly selected thread", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const bot: Bot = {
    id: "grove", name: "Grove", threadId: "pear", messages: [],
    title: "", description: "", notifications: true, color: "green", unread: false,
    modelSelection: { instanceId: "demo", model: "sample" },
    projects: [{ id: "fruit", name: "Fruit" }, { id: "herbs", name: "Herbs" }],
    tasks: [{ threadId: "pear", title: "Pear", projectId: "fruit", createdAt: 12 },
      { threadId: "mint", title: "Mint", projectId: "herbs", createdAt: 14 }],
  };
  const value = { state: { ...initialState, bots: [bot] }, dispatch: vi.fn() };
  const draw = (key: string, threadId = "pear", tasks = bot.tasks) => act(async () => {
    root.render(createElement(BotEditorStore, { value: value as never, children:
      createElement(BotThreadList, { key, bot: { ...bot, threadId, tasks }, selected: true }) }));
  });
  const folder = (id: string) => host.querySelector<HTMLButtonElement>(`[data-sidebar-folder-label="${id}"]`)!;
  const expanded = (id: string) => folder(id).getAttribute("aria-expanded");
  try {
    await draw("first");
    expect([expanded("fruit"), expanded("herbs")]).toEqual(["true", "false"]);
    await act(async () => folder("fruit").click());
    // A partial refresh may omit the current task before restoring it.
    await draw("first", "pear", []);
    await draw("first");
    expect(expanded("fruit")).toBe("false");
    await act(async () => folder("herbs").click());
    await draw("second");
    expect([expanded("fruit"), expanded("herbs")]).toEqual(["false", "true"]);
    await draw("second", "mint");
    await draw("second");
    expect(expanded("fruit")).toBe("true");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
