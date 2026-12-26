import { afterEach, expect, it, vi } from "vitest";
import * as procs from "../../procs.ts";
import * as core from "./core.ts";
import { createOpenCodeDriver } from "./opencode-go.ts";

afterEach(() => vi.restoreAllMocks());

it.each([
  { reason: "failure", error: new Error("exit 1"), output: "1.9.0" },
  { reason: "timeout", error: Object.assign(new Error("timeout"), { killed: true }), output: "" },
  { reason: "empty output", error: null, output: "" },
  { reason: "unreadable output", error: null, output: "version unavailable" },
])("retries OpenCode --version after $reason and caches the successful retry", async ({ reason, error, output }) => {
  const factory = vi.spyOn(core, "createAcpDriver");
  createOpenCodeDriver();
  const { resolveCommand } = factory.mock.calls[0][0];
  const probe = vi.spyOn(procs, "execCli")
    .mockImplementationOnce((_, __, ___, done) => done(error, output))
    .mockImplementation((_, __, ___, done) => done(null, "2.6.0"));
  const turn = async () => {
    const env: Record<string, string> = { HOME: reason };
    await resolveCommand!(env, { cli: "opencode", fullAuto: false }, "demo");
    return JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}").automations;
  };

  expect(await turn()).toBeUndefined();
  expect(probe).toHaveBeenCalledTimes(1);
  expect(await turn()).toBe(false);
  expect(await turn()).toBe(false);
  expect(probe).toHaveBeenCalledTimes(2);
});
