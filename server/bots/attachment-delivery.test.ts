import { expect, it, vi } from "vitest";
import { createAttachmentDelivery, projectAttachmentDelivery, retryAttachmentDelivery } from "./attachment-delivery.ts";

it("updates one receipt and a retry copies the same file without reusing another person's grant", async () => {
  const turn = { attachedFiles: 0 };
  const append = vi.fn(() => ({ id: "report-message" }));
  const patch = vi.fn();
  let reads = 0;
  const run = createAttachmentDelivery({
    name: "reports/summary.txt",
    threadId: "report-thread", principal: "reader", turn, max: 1,
    append, patch, active: () => true, discard: vi.fn(),
    words: (state) => `${state.status} ${state.name}`,
    save: async ({ onStart, onBytes }) => {
      onStart();
      onBytes(64, 100);
      if (++reads === 1) throw new Error("A read was interrupted");
      return { bytes: 100, attachment: { kind: "file", path: "stored-report.txt", name: "summary.txt", mime: "text/plain" } };
    },
  });

  await expect(run()).rejects.toThrow("interrupted");
  expect(turn.attachedFiles).toBe(0);
  expect(append).toHaveBeenCalledExactlyOnceWith({
    text: "copying summary.txt", attachmentDelivery: { name: "summary.txt", status: "copying", process: expect.any(String) },
  });
  expect(patch).toHaveBeenCalledWith("report-message", expect.objectContaining({
    attachmentDelivery: { status: "copying", name: "summary.txt", percent: 60, process: expect.any(String) },
  }));
  expect(patch).toHaveBeenLastCalledWith("report-message", expect.objectContaining({
    attachmentDelivery: { status: "failed", name: "summary.txt", canRetry: true, process: expect.any(String) },
  }));
  await expect(retryAttachmentDelivery("report-thread", "report-message", "other-reader")).resolves.toBe(false);
  const [retried, duplicate] = await Promise.all([
    retryAttachmentDelivery("report-thread", "report-message", "reader"),
    retryAttachmentDelivery("report-thread", "report-message", "reader"),
  ]);
  expect([retried, duplicate]).toEqual([true, false]);
  expect(reads).toBe(2);
  expect(turn.attachedFiles).toBe(1);
  expect(append).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenLastCalledWith("report-message", {
    text: "ready summary.txt", attachmentDelivery: { status: "ready", name: "summary.txt" },
    attachments: [expect.objectContaining({ name: "summary.txt" })],
  });
});

it("cleans up a completed copy if its turn ends before it can be published", async () => {
  let active = true;
  const patch = vi.fn();
  const discard = vi.fn();
  const run = createAttachmentDelivery({
    name: "summary.txt", threadId: "closed-thread", principal: "reader", turn: {}, max: 1,
    append: () => ({ id: "closed-message" }), patch, active: () => active, discard,
    words: (state) => state.status,
    save: async ({ onStart }) => {
      onStart();
      active = false;
      return { bytes: 2, attachment: { kind: "file", path: "undelivered.txt", name: "summary.txt", mime: "text/plain" } };
    },
  });
  await expect(run()).resolves.toEqual({ status: "ended" });
  expect(discard).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenCalledExactlyOnceWith("closed-message", {
    text: "failed", attachmentDelivery: { status: "failed", name: "summary.txt" },
  });
  await expect(retryAttachmentDelivery("closed-thread", "closed-message", "reader")).resolves.toBe(false);
});

it("reports an interrupted delivery after restart without exposing the process marker", () => {
  const view = projectAttachmentDelivery({
    id: "interrupted-message", at: 1, kind: "text", role: "bot", text: "Attaching summary.txt",
    attachmentDelivery: { status: "copying", name: "summary.txt", process: "earlier-process" },
  });
  expect(view.text).toBe("Could not attach summary.txt");
  expect(view.attachmentDelivery).toEqual({ status: "failed", name: "summary.txt" });
});
