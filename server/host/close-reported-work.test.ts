import { expect, it, vi } from "vitest";
import type { HandoffView } from "../coordinator.ts";
import { closeReportedWork } from "./close-reported-work.ts";

it.each([
  ["failed", false, 1], ["cancelled", false, 1], ["failed", true, 0], ["completed", false, 0],
] as const)("handles a skipped result delivery (%s, queued work %s)", (status, busy, count) => {
  const setTaskClosedBy = vi.fn();
  const store = {
    taskByThread: () => ({ openedBy: { kind: "work", botId: "planner", name: "Planner" } }),
    bot: () => undefined, setTaskClosedBy,
  } as unknown as Parameters<typeof closeReportedWork>[0];
  const report = closeReportedWork(store, () => busy, () => undefined);
  report({ botId: "artist", threadId: "sketch", status } as HandoffView, { botId: "planner" } as HandoffView);
  expect(setTaskClosedBy).toHaveBeenCalledTimes(count);
});
