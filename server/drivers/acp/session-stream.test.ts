import { expect, it, vi } from "vitest";
import { createStreamHandlers } from "./session-stream.ts";
import { confirmedSessionModel } from "./session-model-controls.ts";
import type { AcpSession, AcpSupport } from "./types.ts";

it("retains the idle session's config without reporting a turn or accepting foreign updates", () => {
  const session = { sessionId: "demo", sessionConfigResult: { models: { currentModelId: "old" } } } as AcpSession;
  const emit = vi.fn();
  const { handleNotification } = createStreamHandlers({
    support: { modelVariants: true } as AcpSupport, threadId: "thread", getSession: () => session,
    emit, base: () => ({}), ACP_COMPACTION_COLLAPSE_RATIO: 0.5,
  });
  const notify = (sessionId: string, currentValue: string, isReplay = false) => handleNotification({
    method: "session/update", params: { sessionId, _meta: { isReplay },
      update: { sessionUpdate: "config_option_update", configOptions: [{ id: "model", currentValue }] } },
  });
  notify("demo", "new");
  notify("other", "foreign");
  notify("demo", "replayed", true);
  expect(confirmedSessionModel(session.sessionConfigResult, undefined)).toBe("new");
  expect(session.sessionConfigResult.models.currentModelId).toBe("old");
  expect(emit).not.toHaveBeenCalled();
});
