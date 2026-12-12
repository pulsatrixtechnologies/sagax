import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { expect, it, vi } from "vitest";

import { spawnChild } from "../process/spawn-helper.ts";
import { spawnPcHook } from "./lifecycle-hook-exec.ts";

vi.mock("../process/spawn-helper.ts", () => ({ spawnChild: vi.fn() }));

it("keeps the hook output and exit code when it closes stdin before reading", async () => {
  const stdout = new PassThrough();
  const stdin = new Writable({
    write(_chunk, _encoding, callback) {
      callback(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    },
  });
  const child = Object.assign(new EventEmitter(), { stdin, stdout });
  vi.mocked(spawnChild).mockReturnValueOnce(child as unknown as ReturnType<typeof spawnChild>);
  const result = spawnPcHook({ command: "echo done", stdin: "input", timeoutMs: 5000, files: {} }, process.cwd());
  // Let the write error surface independently of the child's close event.
  await new Promise<void>((resolve) => setImmediate(resolve));
  stdout.end("done");
  child.emit("close", 0);
  expect(stdin.errored).toMatchObject({ code: "EPIPE" });
  expect(await result).toEqual({ stdout: "done", code: 0 });
});
