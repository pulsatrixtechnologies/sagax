import { describe, expect, it, vi } from "vitest";

import { cliToLaunch, cliVersionProbe } from "./cli-version-probe.ts";

describe("cliToLaunch", () => {
  it("uses the checked path on Windows and the bare name elsewhere", () => {
    expect(cliToLaunch("claude", "/nvm/bin/claude", "win32")).toBe("/nvm/bin/claude");
    expect(cliToLaunch("claude", "/nvm/bin/claude", "darwin")).toBe("claude");
    expect(cliToLaunch("claude", undefined, "win32")).toBe("claude");
  });
});

describe("cliVersionProbe", () => {
  it("re-probes when PATH changes and does not reuse another copy's version", async () => {
    const runs: Array<{ cli: string; path: string | undefined }> = [];
    const run = vi.fn((cli: string, _args: string[], opts: { env?: NodeJS.ProcessEnv }, cb: (err: Error | null, stdout: string) => void) => {
      runs.push({ cli, path: opts.env?.PATH });
      cb(null, opts.env?.PATH === "/a" ? "2.0.0\n" : "3.0.0\n");
    }) as unknown as typeof import("./procs.ts").execCli;
    const probe = cliVersionProbe("claude", run, "darwin");
    expect(await probe({ PATH: "/a" })).toEqual({ version: "2.0.0" });
    expect(await probe({ PATH: "/b" })).toEqual({ version: "3.0.0" });
    expect(runs).toHaveLength(2);
  });

  it("shares an in-flight probe for the same PATH", async () => {
    let finish!: (stdout: string) => void;
    const run = vi.fn((_cli: string, _args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
      finish = (stdout) => cb(null, stdout);
    }) as unknown as typeof import("./procs.ts").execCli;
    const probe = cliVersionProbe("claude", run, "darwin");
    const first = probe({ PATH: "/shared" });
    const second = probe({ PATH: "/shared" });
    finish("1.2.3\n");
    await expect(first).resolves.toEqual({ version: "1.2.3" });
    await expect(second).resolves.toEqual({ version: "1.2.3" });
    expect(run).toHaveBeenCalledOnce();
  });
});

it("distinguishes empty, denied and unsuccessful version checks", async () => {
  for (const [failure, code] of [[null, "cli-version-empty"], ["EPERM", "cli-version-permission"], [19, "cli-version-no-report"]] as const) {
    const run: typeof import("./procs.ts").execCli = (_cli, _args, _opts, reply) => {
      reply(failure ? Object.assign(new Error("fixture"), { code: failure }) : null, "", "");
    };
    expect(await cliVersionProbe("orchard", run)({ PATH: "" })).toMatchObject({ reasonCode: { code, params: { cli: "orchard" } } });
  }
});
