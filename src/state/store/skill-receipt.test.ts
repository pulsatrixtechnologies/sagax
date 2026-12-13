import { expect, it } from "vitest";
import { initialState, type AppState, type Action } from "./model";
import { reducer } from "./reducer";

it.each(["cardSettled", "messagePatched"])("delivers %s from a parallel task to its linked approval only", type => {
  const origin = { threadId: "task", messageId: "m", requestId: "r" };
  const skillRequest = { ...origin, batch: [{ outcome: "installed" }, { outcome: "failed" }] };
  const patch = { answered: "allow", skillRequest };
  const state = { ...initialState, bots: [{ id: "bot", threadId: "main", tasks: [{ threadId: "task" }], messages: [
    { id: "copy", card: { requestId: "origin:m", approvalOrigin: origin } },
    { id: "other", card: { requestId: "r" } },
  ] }] } as unknown as AppState;
  const action = type === "cardSettled" ? { type, ...origin, patch }
    : { type, threadId: "task", message: { id: "m", card: { requestId: "r", ...patch } } };
  const next = reducer(state, action as Action);
  expect(next.bots[0]!.messages[0]!.card).toMatchObject({ ...patch, requestId: "origin:m" });
  expect(next.bots[0]!.messages[1]!.card?.answered).toBeUndefined();
});

// HTTP can finish before an older live frame for the linked approval arrives.
it("keeps the receipt when a delayed waiting patch reaches the copy", () => {
  const approvalOrigin = { threadId: "task", messageId: "m", requestId: "r" };
  const item = (name: string, outcome: "waiting" | "installed" | "failed") =>
    ({ stagedId: name, name, action: "create" as const, gist: name, outcome });
  const skillRequest = {
    ...approvalOrigin, version: 1 as const, botId: "bot", createdAt: 1, warnings: [],
    ...item("alpha", "waiting"), batch: [item("alpha", "waiting"), item("beta", "waiting")],
  };
  const card = { requestId: "origin:m", approvalOrigin, skillRequest, title: "Review", subtitle: "Two skills", options: ["Allow", "Deny"] };
  const message = { id: "copy", card, at: 1, role: "bot" as const, kind: "options" as const };
  const state = { ...initialState, bots: [{ id: "bot", threadId: "main", messages: [message] }] } as unknown as AppState;
  const patch = { answered: "allow" as const, title: "Done", skillRequest: {
    ...skillRequest, batch: [item("alpha", "installed"), item("beta", "failed")],
  } };
  const settled = reducer(state, { type: "cardSettled", threadId: "main", requestId: card.requestId, patch });
  const next = reducer(settled, { type: "messagePatched", threadId: "main", message });
  expect(next.bots[0]!.messages[0]!.card).toMatchObject({ ...patch, approvalOrigin, requestId: card.requestId });
});
