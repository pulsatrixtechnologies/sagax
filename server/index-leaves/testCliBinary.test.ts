import { expect, it } from "vitest";
import { createTestCliBinary } from "./testCliBinary.ts";

it.each([
  [{ code: "ENOENT" }, "cli-not-installed-recheck"],
  [{ code: "EPERM" }, "cli-not-executable-recheck"],
  [{ killed: true }, "cli-version-timeout"],
  [{ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true }, "cli-test-output-limit"],
  [{ code: 19 }, "cli-test-exit-error"],
] as const)("keeps a fallback and a code for a failed manual probe %j", async (failure, code) => {
  const probe = createTestCliBinary(() => ({
    execCli: (_cli: string, _args: string[], _options: unknown, reply: (error: Error) => void) =>
      reply(Object.assign(new Error("fixture"), failure)),
    cliProbeEnvironment: () => ({}),
    describeSpawnFailure: () => ({ message: "fixture" }),
    stderrOf: () => "fixture",
  }));
  expect(await probe("orchard")).toMatchObject({
    ok: false, message: expect.any(String), messageCode: { code, params: { cli: "orchard" } },
  });
});
