import { expect, it } from "vitest";
import { modelDownload, updateDownload } from "./model-download.ts";

const job = { targetId: "desktop-a", endpointId: "local", operationId: "one" };
const model = "demo-chat";
const catalog = { id: job.endpointId, models: [model] };

it("cannot pull or report cancellation on an unsupported endpoint", () => {
  const state = modelDownload(job, model, "unsupported");
  expect(state.phase).toBe("unsupported");
  expect(updateDownload(state, { ...job, type: "cancelConfirmed" })).toBe(state);
});

it("can stop watching a pull without claiming it was cancelled", () => {
  const active = modelDownload(job, model, "pull");
  expect(active.phase).toBe("transferring");
  const stopped = updateDownload(active, { ...job, type: "stopWatching" });
  expect(stopped.phase).toBe("unobserved");
  expect(updateDownload(stopped, { ...job, type: "cancelConfirmed" })).toBe(stopped);
  expect(updateDownload(stopped, { ...job, type: "completed" }).phase).toBe("verifying");
});

it("requires confirmation for cancellation and ignores a late completion", () => {
  const active = modelDownload(job, model, "cancellable");
  const stopped = updateDownload(active, { ...job, type: "stopWatching" });
  expect(stopped.phase).toBe("unobserved");
  const cancelled = updateDownload(stopped, { ...job, type: "cancelConfirmed" });
  expect(cancelled.phase).toBe("cancelled");
  expect(updateDownload(cancelled, { ...job, type: "completed" })).toBe(cancelled);
});

it("isolates transfers and preserves disk full failures", () => {
  const active = modelDownload(job, model, "pull");
  for (const other of [{ operationId: "old" }, { targetId: "desktop-b" }, { endpointId: "other" }]) {
    expect(updateDownload(active, { ...job, ...other, type: "completed" })).toBe(active);
  }
  const failed = updateDownload(active, { ...job, type: "failed", reason: "diskFull" });
  expect(failed).toMatchObject({ phase: "failed", reason: "diskFull" });
  expect(updateDownload(failed, { ...job, type: "completed" })).toBe(failed);
});

it("waits for a usable chat entry in the selected endpoint's refreshed catalog", () => {
  const active = modelDownload(job, model, "pull");
  const discovered = { ...job, type: "catalog", catalog } as const;
  expect(updateDownload(active, discovered)).toBe(active);
  const checking = updateDownload(active, { ...job, type: "completed" });
  expect(checking.phase).toBe("verifying");
  for (const entry of [
    { ...catalog, id: "other" },
    { ...catalog, models: ["other"] },
    { ...catalog, details: { [model]: { ready: false } } },
    { ...catalog, details: { [model]: { capabilities: ["images.generations"] } } },
  ]) {
    expect(updateDownload(checking, { ...discovered, catalog: entry })).toBe(checking);
  }
  expect(updateDownload(checking, discovered).phase).toBe("ready");
});
