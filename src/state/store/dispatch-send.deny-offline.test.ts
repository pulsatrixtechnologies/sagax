// @vitest-environment happy-dom
// #10169 defect 3: declining a purchase or call needs the same service as
// accepting it, so it cannot be declined while the service is unavailable.
// Expected: saying no always works or says why it cannot.
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), api }));

import { dispatchSendEffects } from "./dispatch-send";
import type { DispatchEnv } from "./dispatch-types";

beforeEach(() => { api.mockReset(); });

it("deny settles the card at the click, then gives it back and says why when the service is down", async () => {
  // The service is down (API would fail), but deny should still settle locally
  api.mockRejectedValue(new Error("Service unavailable"));
  const rawDispatch = vi.fn();
  const showError = vi.fn();
  const env = {
    rawDispatch,
    stateRef: { current: { bots: [] } },
    waitForExecutionSettings: async () => {},
    showError,
    executionBotsBeforeAction: [],
  } as unknown as DispatchEnv;

  dispatchSendEffects({
    type: "decideRequest",
    threadId: "demo-thread",
    requestId: "demo-approval",
    behavior: "deny",
    settle: { answered: "deny" },
    resumes: true,
  }, env);

  // deny should dispatch cardSettled locally immediately
  await expect.poll(() => rawDispatch.mock.calls[0]?.[0]).toEqual({
    type: "cardSettled",
    threadId: "demo-thread",
    requestId: "demo-approval",
    patch: { answered: "deny" },
  });

  // the server never took it: the bot still waits, so the card comes back
  await expect.poll(() => showError).toHaveBeenCalled();
  expect(rawDispatch).toHaveBeenCalledWith({ type: "decideFailed", threadId: "demo-thread", requestId: "demo-approval", settle: { answered: undefined }, resumes: true });
});

it("deny stays settled when the card was already answered elsewhere", async () => {
  api.mockRejectedValue(Object.assign(new Error("already answered"), { status: 409 }));
  const rawDispatch = vi.fn();
  const showError = vi.fn();
  const env = { rawDispatch, stateRef: { current: { bots: [] } }, waitForExecutionSettings: async () => {}, showError, executionBotsBeforeAction: [] } as unknown as DispatchEnv;
  const onError = vi.fn();
  dispatchSendEffects({ type: "decideRequest", threadId: "demo-thread", requestId: "demo-approval", behavior: "deny", settle: { answered: "deny" }, onError }, env);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(showError).not.toHaveBeenCalled();
  expect(rawDispatch).toHaveBeenCalledTimes(1);
  // the card that said no is told, as settled: the same email under another sender takes answers again
  expect(onError).toHaveBeenCalledExactlyOnceWith("already answered", true);
});

it("allow still requires the API and reports failure when it is down", async () => {
  // The service is down
  api.mockRejectedValue(new Error("Service unavailable"));
  const rawDispatch = vi.fn();
  const showError = vi.fn();
  const env = {
    rawDispatch,
    stateRef: { current: { bots: [] } },
    waitForExecutionSettings: async () => {},
    showError,
    executionBotsBeforeAction: [],
  } as unknown as DispatchEnv;

  dispatchSendEffects({
    type: "decideRequest",
    threadId: "demo-thread",
    requestId: "demo-approval",
    behavior: "allow",
    settle: { answered: "allow" },
    resumes: true,
  }, env);

  // allow should call the API
  await expect.poll(() => api).toHaveBeenCalled();
  expect(api).toHaveBeenCalledExactlyOnceWith("/api/threads/demo-thread/respond", expect.objectContaining({
    method: "POST",
    body: expect.stringContaining('"behavior":"allow"'),
  }));

  // and report the failure
  await expect.poll(() => showError).toHaveBeenCalled();
});