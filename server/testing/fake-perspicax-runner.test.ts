// The fake's git endpoint pipes the request body to `git upload-pack`. When
// git leaves before it has read all of it, the write fails with a broken
// pipe. The fake answers with what git wrote: the pipe error must never escape
// as an uncaught exception, which fails a whole test run with no failing test
// (#7921).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "./cleanup.ts";
import { FakePerspicax } from "./fake-perspicax-runner.ts";

const open: FakePerspicax[] = [];
const dirs: string[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
  while (dirs.length) await removeTempDir(dirs.pop()!);
});

describe("fake Perspicax runner git endpoint", () => {
  it("answers when git exits before it has read the request body", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fake-px-runner-"));
    dirs.push(dir);
    // Not a repository: git exits at once, without reading its input.
    const fake = new FakePerspicax({ token: "run-token", bareRepo: join(dir, "not-a-repository"), bootstrap: () => ({}) });
    open.push(fake);
    await fake.start();

    const uncaught: unknown[] = [];
    const record = (error: unknown) => { uncaught.push(error); };
    process.on("uncaughtException", record);
    try {
      // Larger than a pipe buffer, so the write cannot finish before git is gone.
      const body = Buffer.alloc(4 * 1024 * 1024, 0x30);
      const res = await fetch(`${fake.gitUrl}/git-upload-pack`, { method: "POST", headers: { authorization: "Bearer run-token" }, body });
      expect(res.status).toBe(200);
      expect((await res.arrayBuffer()).byteLength).toBe(0);
      // The pipe error, when it escapes, is emitted on a later tick than the answer.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", record);
    }
  });
});
