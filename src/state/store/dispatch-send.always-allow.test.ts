import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), api }));

import { dispatchSendEffects } from "./dispatch-send";
import type { DispatchEnv } from "./dispatch-types";

beforeEach(() => { api.mockReset(); });

it("a failed durable Always allow save leaves the request open and reports the error on the card", async () => {
  api.mockRejectedValue(new Error("Approval rule storage is unavailable."));
  const rawDispatch = vi.fn();
  const env = {
    rawDispatch,
    stateRef: { current: { bots: [] } },
    waitForExecutionSettings: async () => {},
    showError: vi.fn(),
    executionBotsBeforeAction: [],
  } as unknown as DispatchEnv;

  dispatchSendEffects({
    type: "decideRequest",
    threadId: "demo-thread",
    requestId: "demo-approval",
    behavior: "allow",
    alwaysAllow: { botId: "bot-nimbus", key: "mcp:nimbus__create_entries" },
    settle: { answered: "allow", alwaysAllowed: "mcp:nimbus__create_entries" },
    resumes: true,
  }, env);

  await expect.poll(() => rawDispatch.mock.calls[0]?.[0]).toEqual({
    type: "decideFailed",
    threadId: "demo-thread",
    requestId: "demo-approval",
    settle: { answered: undefined, alwaysAllowed: undefined, ruleSaveError: "Approval rule storage is unavailable." },
    resumes: true,
  });
  expect(api).toHaveBeenCalledExactlyOnceWith("/api/bots/bot-nimbus/always-allow", expect.objectContaining({ method: "POST" }));
});

it.each([true, false])("appends a grant before answering (task: %s)", async (task) => {
  const bot = { id: "bot-nimbus", alwaysAllow: ["library:read", "library:search"], tasks: task ? [{ threadId: "demo-thread" }] : [] };
  const key = "library:export";
  api.mockResolvedValue({});
  dispatchSendEffects({
    type: "decideRequest", threadId: "demo-thread", requestId: "demo-approval", behavior: "allow", alwaysAllow: { botId: bot.id, key },
  }, {
    stateRef: { current: { bots: [bot] } }, waitForExecutionSettings: async () => {}, showError: vi.fn(), executionBotsBeforeAction: [],
  } as unknown as DispatchEnv);

  await expect.poll(() => api.mock.calls.length).toBe(2);
  expect(api.mock.calls[0]).toEqual(task
    ? ["/api/bots/bot-nimbus/always-allow", { method: "POST", body: JSON.stringify({ threadId: "demo-thread", allowKey: key }) }]
    : ["/api/bots/bot-nimbus", { method: "PATCH", body: JSON.stringify({ alwaysAllow: { add: key } }) }]);
  expect(api.mock.calls[1]).toEqual(["/api/threads/demo-thread/respond", {
    method: "POST", body: JSON.stringify({ requestId: "demo-approval", behavior: "allow" }),
  }]);
});

it("folds the server's batch receipt even when the live patch is delayed", async () => {
  const skillReceipt = { answered: "allow", skillRequest: { batch: [
    { name: "alpha", outcome: "installed" }, { name: "beta", outcome: "failed" },
  ] } };
  api.mockResolvedValue({ ok: true, skillReceipt });
  const rawDispatch = vi.fn();
  const ids = { threadId: "thread", requestId: "request" };
  dispatchSendEffects({ type: "decideRequest", ...ids, behavior: "allow", shown: 702 }, {
    rawDispatch, stateRef: { current: { bots: [] } }, waitForExecutionSettings: async () => {},
    showError: vi.fn(), executionBotsBeforeAction: [],
  } as unknown as DispatchEnv);
  await expect.poll(() => rawDispatch.mock.calls[0]?.[0]).toEqual({ type: "cardSettled", ...ids, patch: skillReceipt });
  // what the place showed of the card goes with its answer
  expect(JSON.parse(api.mock.calls.at(-1)![1].body)).toEqual({ requestId: "request", behavior: "allow", shown: 702 });
});

it("delivers the server receipt when answering a linked skill card directly", async () => {
  const rawDispatch = vi.fn();
  const skillReceipt = { answered: "deny", skillRequest: { threadId: "task", requestId: "r", batch: [
    { outcome: "refused" }, { outcome: "refused" },
  ] } };
  api.mockResolvedValue({ ok: true, skillReceipt });
  dispatchSendEffects({ type: "answerCard", botId: "bot", threadId: "main", messageId: "copy", answer: "Deny" }, {
    rawDispatch, waitForExecutionSettings: async () => {}, executionBotsBeforeAction: [], showError: vi.fn(),
    cardTarget: () => ({ host: { threadId: "main" }, card: { requestId: "origin:m", skillRequest: {} } }),
  } as unknown as DispatchEnv);
  await expect.poll(() => rawDispatch.mock.calls[0]?.[0]).toEqual({
    type: "cardSettled", threadId: "main", requestId: "origin:m", patch: skillReceipt,
  });
});
