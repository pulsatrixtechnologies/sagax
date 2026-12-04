import { expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), api }));

import { dispatchSendEffects } from "./dispatch-send";
import type { DispatchEnv } from "./dispatch-types";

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
  expect(api).toHaveBeenCalledExactlyOnceWith("/api/bots/bot-nimbus", expect.objectContaining({ method: "PATCH" }));
});
