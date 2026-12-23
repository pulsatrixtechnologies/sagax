// A settled turn keeps what it changed: the digest is the only place that asks
// for it, so without this wiring no turn could ever be restored.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { restoreTurnFiles } from "../checkpoint-restore.ts";
import { snapshot } from "../checkpoints.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { createScheduleTurnDigest } from "./scheduleTurnDigest.ts";

const cwd = mkdtempSync(join(tmpdir(), "omb-digest-restore-"));
afterAll(() => removeTempDir(cwd));

describe("scheduleTurnDigest", () => {
  it("leaves a settled turn's files restorable", async () => {
    const file = join(cwd, "a.txt");
    writeFileSync(file, "before");
    const hash = await snapshot("digest-bot", cwd, "turn", undefined, { pin: "dispatch-1" });
    const host = {
      turnStartedAt: new Map(),
      turnCheckpoints: new Map([["thread-ada", { botId: "digest-bot", cwd, hash, pin: "dispatch-1" }]]),
      memoryRowsByThread: new Map(),
      turnAccessByThread: new Map(),
      IDENTITY: { kind: "local" },
      store: {
        activePath: () => [{ id: "digest-row" }],
        appendMessage: () => ({ id: "digest-row" }),
        patchMessage: () => {},
        taskByThread: () => undefined,
      },
      runLifecycleEvent: async () => {},
    };
    writeFileSync(file, "after");

    await createScheduleTurnDigest(() => host)({
      botId: "digest-bot", botName: "Ada", threadId: "thread-ada", turnId: "turn-1",
      driverKind: undefined, reply: "Done.", isCurrent: () => true,
    });

    expect((await restoreTurnFiles("digest-bot", "thread-ada", "turn-1"))?.restored).toEqual(["a.txt"]);
    expect(readFileSync(file, "utf8")).toBe("before");
  });
});
