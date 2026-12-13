// @vitest-environment happy-dom
// port of upstream: a switch into a chat asks for its newest 80 messages
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initialState, openNotificationTarget, StoreProvider, useStore, type Action, type Bot } from "./store";

const profile: Bot = {
  id: "B", name: "B", threadId: "B-old", title: "", description: "", color: "green", unread: false, notifications: true,
  messages: [], modelSelection: { instanceId: "fake", model: "test" },
  tasks: [{ threadId: "B-old", title: "Existing", createdAt: 1 }, { threadId: "B-other", title: "Other", createdAt: 2 }],
};
class OfflineEvents {
  onopen = null;
  onerror = null;
  onmessage = null;
  close() {}
}

const original = { bots: initialState.bots, selectedId: initialState.selectedId };
let root: Root;
let host: HTMLDivElement;
let dispatch: Dispatch<Action>;
let requests: ReturnType<typeof vi.fn<typeof fetch>>;
function Probe() {
  dispatch = useStore().dispatch;
  return null;
}

beforeEach(() => {
  Object.assign(initialState, { bots: [profile], selectedId: "B" });
  requests = vi.fn<typeof fetch>(() => new Promise(() => {}));
  vi.stubGlobal("fetch", requests);
  vi.stubGlobal("EventSource", OfflineEvents);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(StoreProvider, null, createElement(Probe))));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  Object.assign(initialState, original);
  vi.unstubAllGlobals();
});

it("asks for the newest 80 messages when switching to a bot's chat", async () => {
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other" }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other?messages=80", expect.objectContaining({ method: "POST" })));
});

it("still asks for the whole chat when a jump needs it", async () => {
  flushSync(() => dispatch({ type: "switchTask", botId: "B", threadId: "B-other", whole: true }));
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith("/api/bots/B/tasks/B-other", expect.objectContaining({ method: "POST" })));
});

it("fetches a waiting question beyond the newest page when opening the sidebar target", async () => {
  const waitingOn = { threadId: profile.tasks![1]!.threadId, messageId: "early-choice", text: "Which color?" };
  const bot = { ...profile, threadId: waitingOn.threadId, mainThreadId: waitingOn.threadId, waitingOn, hasMore: true };
  // Return a limited page first. A plain switch used to stop here.
  requests.mockImplementation(async url => {
    if (String(url).endsWith("?messages=80")) return Response.json({ bot });
    return new Promise<Response>(() => {});
  });
  const actions: Action[] = [];
  flushSync(() => openNotificationTarget(action => {
    actions.push(action);
    dispatch(action);
  }, { botId: bot.id, threadId: waitingOn.threadId, cardId: waitingOn.messageId }, { bots: [bot], groups: [] }, false, { runDetail: false }));
  expect(actions).toContainEqual({ type: "focusMessage", threadId: bot.threadId, messageId: waitingOn.messageId });
  await vi.waitFor(() => expect(requests).toHaveBeenCalledWith(`/api/bots/${bot.id}/tasks/${bot.threadId}`, expect.objectContaining({ method: "POST" })));
});
