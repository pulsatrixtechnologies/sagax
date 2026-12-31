// @vitest-environment happy-dom
// The desktop keeps no in-flight reply text: a reply appears once it is
// finished. So the finished message is what has to move a following
// transcript to its bottom.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot, InstanceInfo, Message } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test" } as InstanceInfo] },
    dispatch: vi.fn(),
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { ChatView } = await import("./ChatView");

const question: Message = { id: "q", role: "user", kind: "text", text: "Summarise the report", at: 1 };
const answer = { id: "a", role: "bot", kind: "text", text: "Here is the summary.", at: 2, parentId: "q", turnTerminal: true } satisfies Message;
const bot = (busy: boolean, messages: Message[]): Bot => ({
  id: "bot", threadId: "thread", name: "Pepper", title: "", description: "", color: "green",
  notifications: true, unread: false, busy, activity: busy ? "working" : "idle", messages, activeLeafId: messages.at(-1)?.id,
  modelSelection: { instanceId: "test", model: "m" },
});

it("scrolls a following transcript to the bottom when the finished reply arrives", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (props: Bot) => flushSync(() => root.render(createElement(ChatView, { bot: props })));
  try {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    render(bot(true, [question]));
    const pane = host.querySelector<HTMLDivElement>("[data-transcript-viewport]")!;
    Object.defineProperties(pane, {
      clientHeight: { value: 600 },
      scrollHeight: { get: () => pane.textContent?.includes(answer.text) ? 2_400 : 1_200 },
    });
    pane.scrollTop = 600;
    const scroll = vi.spyOn(pane, "scrollTo");

    render(bot(false, [question, answer]));
    expect(pane.textContent).toContain(answer.text);
    expect(scroll.mock.calls).toEqual([[{ top: 2_400 }]]);
  } finally {
    root.unmount();
    host.remove();
    vi.unstubAllGlobals();
  }
});
