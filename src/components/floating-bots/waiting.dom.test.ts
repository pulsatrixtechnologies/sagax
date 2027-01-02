// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Message } from "@/state/store";
import type { TrayApproval } from "./tray";
import { newFloatingSession } from "./brain";
import { handleFloatingEvent, type FloatingHandleDeps } from "./floating-handle";
import { threadsToAsk, useWaitingApprovals, waitingOf } from "./waiting";

const ask = (id: string, at: number, title: string, more: object = {}) => ({ id, at, role: "bot", kind: "options", card: { title, subtitle: "", options: ["Allow", "Deny"], requestId: id, tool: "mail", ...more } }) as unknown as Message;
const bot = (patch: Partial<Bot>) => ({ id: "ada", threadId: "home", messages: [], tasks: [], ...patch }) as unknown as Bot;
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("waitingOf", () => {
  const row = (at: number, card: object = {}): TrayApproval => ({ threadId: "t", requestId: `r${at}`, tool: "mail", detail: "", message: { at, card } });

  it("counts every open request and says the newest in words", () => {
    expect(waitingOf([])).toBeNull();
    expect(waitingOf([row(5, { title: "Send an email" }), row(2, { title: "Edit a file" })])).toEqual({ count: 2, latest: "Send an email", at: 5 });
    expect(waitingOf([row(1, { title: "raw", plain: { title: "Book a meeting" } })])?.latest).toBe("Book a meeting");
    expect(waitingOf([row(1)])?.latest).toBe("mail");
    expect(waitingOf([row(1, { title: "x".repeat(200) })])!.latest).toHaveLength(60);
  });
});

describe("the requests of a floated bot, with the card closed", () => {
  let root: Root;
  let seen: Record<string, TrayApproval[]>;
  let pages: Record<string, Message[]>;
  const fetched = vi.fn();
  const Probe = ({ bots }: { bots: Bot[] }) => {
    seen = useWaitingApprovals(bots);
    return null;
  };
  const draw = (bots: Bot[]) => act(async () => root.render(createElement(Probe, { bots })));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    pages = {};
    fetched.mockClear();
    vi.stubGlobal("fetch", async (url: string) => {
      const thread = /threads\/([^/]+)\/messages/.exec(String(url))?.[1] ?? "";
      fetched(thread);
      return new Response(JSON.stringify({ messages: pages[thread] ?? [] }), { headers: { "content-type": "application/json" } });
    });
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("follows the conversation on screen from the store, with no request", async () => {
    await draw([bot({ messages: [ask("m1", 1, "Send an email")] })]);
    expect(seen.ada).toHaveLength(1);
    await draw([bot({ messages: [ask("m1", 1, "Send an email"), ask("m2", 2, "Edit a file")] })]);
    expect(waitingOf(seen.ada!)).toMatchObject({ count: 2, latest: "Edit a file" });
    await draw([bot({ messages: [ask("m1", 1, "Send an email", { answered: "Allow" }), ask("m2", 2, "Edit a file")] })]);
    expect(seen.ada).toHaveLength(1);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("reads another conversation that waits, again while it waits, and drops it once it does not", async () => {
    pages.side = [ask("s1", 3, "Create an event")];
    const waiting = bot({ tasks: [{ threadId: "side", activity: "waiting-on-you", updatedAt: 1 }] as Bot["tasks"] });
    await draw([waiting]);
    await settle(10);
    expect(seen.ada).toHaveLength(1);
    pages.side = [ask("s1", 3, "Create an event"), ask("s2", 4, "Send an email")];
    await settle(4000);
    expect(waitingOf(seen.ada!)).toMatchObject({ count: 2, latest: "Send an email" });
    await draw([bot({ tasks: [{ threadId: "side", activity: "idle", updatedAt: 2 }] as Bot["tasks"] })]);
    expect(seen.ada).toEqual([]);
    const calls = fetched.mock.calls.length;
    await settle(20_000);
    expect(fetched).toHaveBeenCalledTimes(calls);
  });

  it("reads four of them at a time at most, each in its turn, and a changed one first (#11704)", async () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    for (const id of ids) pages[id] = [ask(`m-${id}`, 1, `Ask ${id}`)];
    const tasks = (changed: Record<string, number> = {}) => bot({ tasks: ids.map((threadId) => ({ threadId, activity: "waiting-on-you", updatedAt: changed[threadId] ?? 1 })) as Bot["tasks"] });
    const read = () => fetched.mock.calls.splice(0).map(([thread]) => thread);
    await draw([tasks()]);
    await settle(10);
    expect(read()).toEqual(["a", "b", "c", "d"]);
    await settle(4000);
    expect(read()).toEqual(["e", "f", "a", "b"]);
    // none is left out of the count
    expect(seen.ada).toHaveLength(6);
    await draw([tasks({ b: 2 })]);
    await settle(10);
    expect(read()[0]).toBe("b");
    expect(seen.ada).toHaveLength(6);
  });

  it("asks for the conversation on screen only when the store holds none of it", () => {
    expect(threadsToAsk(bot({ activity: "waiting-on-you" }))).toEqual(["home"]);
    expect(threadsToAsk(bot({ activity: "waiting-on-you", messages: [ask("m1", 1, "x")] }))).toEqual([]);
    expect(threadsToAsk(bot({}))).toEqual([]);
  });
});

describe("Activity in the mascot's menu", () => {
  const press = (trayFor: string | null) => {
    const setTrayFor = vi.fn();
    const patch = vi.fn();
    handleFloatingEvent("ada", { type: "menu", id: "activity" }, {
      stateRef: { current: { bots: [bot({})] } }, sessionsRef: { current: { ada: newFloatingSession() } }, showThreadsRef: { current: false }, patch, trayFor, setTrayFor,
    } as unknown as FloatingHandleDeps);
    return { next: setTrayFor.mock.calls[0]![0](trayFor), patch };
  };

  it("opens the card in the chat's place, and closes it when it is open", () => {
    const opened = press(null);
    expect(opened.next).toBe("ada");
    expect(opened.patch).toHaveBeenCalledWith("ada", { open: false });
    expect(press("ada").next).toBeNull();
  });
});
