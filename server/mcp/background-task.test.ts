import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { deliverInChat, taskResult } from "./background-task.ts";

it("resumes the same chat after the active turn and never opens another for a deleted chat", () => {
  vi.useFakeTimers();
  try {
    const resume = vi.fn(async () => {});
    const chat = { exists: () => true, busy: vi.fn().mockReturnValueOnce(true).mockReturnValue(false), resume };
    deliverInChat("nimbus", "notes", "ready", chat);
    expect(resume).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(resume).toHaveBeenCalledExactlyOnceWith("nimbus", "notes", "ready");
    deliverInChat("nimbus", "removed", "ready", { ...chat, exists: () => false });
    expect(resume).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it("does not retrieve a cancelled task or a result for a mismatched task", async () => {
  const request = vi.fn(async () => ({ taskId: "other", status: "completed" }));
  expect(await taskResult({ taskId: "report", status: "cancelled" }, request)).toContain("cancelled");
  expect(request).not.toHaveBeenCalled();
  await expect(taskResult({ taskId: "report", status: "working", pollInterval: 1 }, request)).rejects.toThrow("Invalid task response");
  expect(request).toHaveBeenCalledExactlyOnceWith("tasks/get", { taskId: "report" });
});

vi.mock("../messages/message-file-limit.ts", () => ({ MESSAGE_FILE_MAX_BYTES: 2 }));

it("keeps only valid files within the decoded byte limit for a completed task", async () => {
  const folder = mkdtempSync(join(tmpdir(), "mcp-task-"));
  try {
    const content = ["YWI=", "YWJj", "YWJjZA==", "!!!!"].map(data => ({ type: "file", name: "note.txt", data }));
    const text = await taskResult({ taskId: "report", status: "completed" }, async () => ({ content }), folder);
    const dir = join(folder, "mcp-results");
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const path = join(dir, files[0]);
    expect(text).toContain(path);
    expect(readFileSync(path, "utf8")).toBe("ab");
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
