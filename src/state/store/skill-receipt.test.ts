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
