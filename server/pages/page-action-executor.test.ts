import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageActionExecutor } from "./page-action-executor.ts";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "page-actions-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const row = "service/tickets/12";
const input = (requestId: string) => ({ requestId, key: requestId, digest: requestId, row });
const one = input("one");
const two = input("two");

describe("page action execution", () => {
  it("reserves before sending and returns the saved result after a lost response", async () => {
    const executor = new PageActionExecutor(dir);
    let done!: () => void;
    const opened = new Promise<void>((resolve) => { done = resolve; });
    const send = vi.fn(async () => {
      await opened;
      return { requestId: one.requestId, state: "accepted" as const, current: "new" };
    });
    const first = executor.run(one, send);
    expect(await executor.run(one, send)).toMatchObject({ state: "pending" });
    done();
    expect(await first).toMatchObject({ state: "accepted" });
    expect(await new PageActionExecutor(dir).run(one, send)).toMatchObject({ state: "accepted", current: "new" });
    expect(await executor.run({ ...one, digest: "different" }, send)).toMatchObject({ state: "refused" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("never starts a second write for a reservation interrupted by a restart", async () => {
    const executor = new PageActionExecutor(dir);
    let done!: () => void;
    const gate = new Promise<void>((resolve) => { done = resolve; });
    const send = vi.fn(async () => {
      await gate;
      return { requestId: one.requestId, state: "accepted" as const };
    });
    const started = executor.run(one, send);
    expect(await new PageActionExecutor(dir).run(one, send)).toMatchObject({ state: "unknown", reason: "response_lost" });
    done();
    await started;
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("serializes different requests against one record and surfaces an intervening product edit", async () => {
    const executor = new PageActionExecutor(dir);
    let current = "original";
    const expectOriginal = (requestId: string) => {
      if (current !== "original") return { requestId, state: "conflict" as const, current };
      current = "written";
      return { requestId, state: "accepted" as const, current };
    };
    const first = executor.run(one, async () => {
      const result = expectOriginal(one.requestId);
      current = "changed directly in the product";
      return result;
    });
    const second = executor.run(two, async () => expectOriginal(two.requestId));
    await expect(first).resolves.toMatchObject({ state: "accepted" });
    await expect(second).resolves.toMatchObject({ state: "conflict", current: "changed directly in the product" });
  });
});
