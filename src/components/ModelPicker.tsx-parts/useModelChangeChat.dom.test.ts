// @vitest-environment happy-dom
// #8701: in the Claude layout, a model chosen in the message box once the
// conversation holds a message opens a new conversation (the one New chat
// opens); before the first message it changes in place. Every other layout,
// the default one included, and every picker outside the box give nothing
// to do after a change: the conversation stays put, as it always did.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { setShowThreads } from "@/lib/thread-preferences";

const dispatch = vi.fn();
vi.mock("@/state/store-selector", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store-selector")>()),
  useStoreDispatch: () => dispatch,
}));

const { useModelChangeChat } = await import("./useModelChangeChat");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (extra: Partial<Bot> = {}): Bot => ({
  id: "nova", threadId: "t-nova", name: "Nova", title: "", description: "", color: "green",
  notifications: false, unread: false, messages: [], modelSelection: { instanceId: "fake", model: "fake" }, ...extra,
} as Bot);
const said = [{ id: "m1", role: "user", content: "hello", createdAt: 1 }] as unknown as Bot["messages"];

let host: HTMLDivElement;
let root: Root;
let after: (() => void) | undefined;
function Probe({ bot: probed, inBox }: { bot: Bot; inBox: boolean }) {
  after = useModelChangeChat(probed, inBox);
  return null;
}
const mount = (probed: Bot, inBox = true) => act(() => root.render(createElement(Probe, { bot: probed, inBox })));

beforeEach(() => {
  dispatch.mockReset();
  after = undefined;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  setShowThreads(false);
});

describe("a model change in the box (composer.modelChange, #8701)", () => {
  it("claude, with threads: a conversation that holds a message opens a new thread; an empty one changes in place", () => {
    interfaceLayoutChoice.set("claude");
    setShowThreads(true);
    mount(bot({ messages: said }));
    after!();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "newTask", botId: "nova" }));
    dispatch.mockReset();
    mount(bot());
    after!();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("claude, one conversation: a topic that holds a message opens a new topic; an empty one is reused", () => {
    interfaceLayoutChoice.set("claude");
    const stream = { threadId: "t-nova", title: "", createdAt: 10, stream: true };
    mount(bot({ messages: said, tasks: [{ ...stream, updatedAt: 20 }] as never }));
    after!();
    expect(dispatch.mock.calls.map(([action]) => action.type)).toContain("createFreshTopic");
    dispatch.mockReset();
    mount(bot({ tasks: [{ ...stream, updatedAt: 10 }] as never }));
    after!();
    expect(dispatch.mock.calls.map(([action]) => action.type)).not.toContain("createFreshTopic");
  });

  it("claude: a picker that is not the box's (a settings row) keeps the conversation", () => {
    interfaceLayoutChoice.set("claude");
    mount(bot({ messages: said }), false);
    expect(after).toBeUndefined();
  });

  it("every other layout, the default one included: the conversation stays put", () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => layout !== "claude")) {
      interfaceLayoutChoice.set(id);
      mount(bot({ messages: said }));
      expect(after, id).toBeUndefined();
    }
  });
});
