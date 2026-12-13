import { expect, it, vi } from "vitest";
import { api } from "./api";
import { dispatchRoutinesEffects } from "./dispatch-routines";
import type { DispatchEnv } from "./dispatch-types";

vi.mock("./api", () => ({ api: vi.fn() }));

it.each([
  ["speaker", "No bot"],
  ["engine", "cannot take"],
  ["turn", "changed or ended"],
])("explains why a room steer stayed queued (%s)", async (blockedBy, reason) => {
  vi.mocked(api).mockResolvedValueOnce({ queued: true, blockedBy });
  const rawDispatch = vi.fn();
  await new Promise<void>((onSettled, showError) => {
    dispatchRoutinesEffects({ type: "steerGroupQueued", groupId: "orchard", queueId: "harvest", onSettled },
      { rawDispatch, showError } as unknown as DispatchEnv);
  });
  expect(rawDispatch).toHaveBeenCalledWith({
    type: "notice", notice: { kind: "note", botName: null, text: expect.stringContaining(reason) },
  });
});
