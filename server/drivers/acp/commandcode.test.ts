// Command Code as a named engine (#5700, D-20261115-055): the catalogue rows it
// must have, the install path the app can run itself (it ships on npm), and the
// ACP handshake it was qualified on (command-code 1.93.5 answers behind
// `cmd acp`). The scripted fake ACP CLI stands in for the vendor binary; no
// Command Code account and no paid turn is needed here.
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDirs, instanceConfigs, PROVIDER_CREDENTIAL_ENV } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { serverInstallFor } from "../../engines/engine-install.ts";
import { HARNESS_TOOL_NAME } from "../../../shared/harness-matrix.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { COMMAND_CODE_LOGIN_NOTE, CommandCodeAgentDriver, commandCodeCli, commandCodeSignedIn } from "./commandcode.ts";
import { KiroAgentDriver } from "./kiro.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("Command Code engine (#5700)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-commandcode-engine-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  it("is in the catalogue under its own name, so it is a choice and not a name to type blind", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "commandCodeAgent")).toBe(true);
    expect(instanceConfigs({}).commandCode?.driver).toBe("commandCodeAgent");
    expect(HARNESS_TOOL_NAME.commandCodeAgent).toBe("Command Code");
    expect(CommandCodeAgentDriver.metadata).toMatchObject({ displayName: "Command Code", access: "custom" });
    // Its model list is the CLI's own: nothing is shipped, Refresh asks the agent.
    expect(CommandCodeAgentDriver.models.options).toEqual([]);
  });

  it("installs from npm by the app itself, the way Cline and Copilot do", () => {
    const install = CommandCodeAgentDriver.install;
    expect(install?.command?.darwin).toBe("npm install -g command-code");
    expect(install?.command?.win32).toBe("npm install -g command-code");
    expect(install?.needsNode).toBe(true);
    expect(install?.signInCommand).toBe("command-code login");
    expect(install?.docsUrl).toBe("https://commandcode.ai/docs/acp");
    // An engine outside engines.lock.json that installs from npm still gets the
    // app's own install path, so a person never has to open a terminal for it.
    expect(serverInstallFor(install, true)).toEqual({ package: "command-code" });
    expect(serverInstallFor(install, false)).toBeNull();
  });

  it("never runs Windows' own cmd.exe for the engine: there the package's other name is the program (#10692)", () => {
    expect(commandCodeCli("win32")).toBe("command-code");
    expect(commandCodeCli("darwin")).toBe("cmd");
    expect(commandCodeCli("linux")).toBe("cmd");
    expect(CommandCodeAgentDriver.decodeConfig({})).toMatchObject({ cli: commandCodeCli() });
    // the words a person reads name a command that opens the engine on every platform
    expect(COMMAND_CODE_LOGIN_NOTE).toContain("`command-code login`");
  });

  it.each([false, true])("keeps the persona out of task text (split %s)", async (split) => {
    const dump = join(scratch, "request.json");
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-context", displayName: "Command Code", enabled: true,
      environment: { FAKE_ACP_DUMP: dump, FAKE_ACP_DUMP_PROMPT: "1" },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const system = "Always organize the library.";
    const text = "What time is it?";
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "context-chat", system, text,
      ...(split ? { systemStable: system, systemVolatile: "" } : {}),
    });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    const blocks = JSON.parse(readFileSync(dump + ".prompt.json", "utf8"));
    expect(blocks).toEqual([
      { type: "text", text },
      { type: "resource", resource: expect.objectContaining({ text: system }) },
    ]);
  });

  it("starts Command Code's ACP server with `acp`, as command-code 1.93.5 answers", async () => {
    const dump = join(scratch, "launch.json");
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-engine-test", displayName: "Command Code", enabled: true,
      environment: { COMMAND_CODE_API_KEY: "commandcode-fixture-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({ threadId: "commandcode-chat", text: "hi" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(recorder.events.every((event) => event.provider === "commandCodeAgent")).toBe(true);

    const launch = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string | undefined> };
    expect(launch.argv).toEqual(["acp"]);
    // the name the CLI reads (its COMMAND_CODE_API_KEY_ENV_VAR), not models.dev's CMD_API_KEY
    expect(launch.env.COMMAND_CODE_API_KEY).toBe("commandcode-fixture-key");
  });

  it("is available with a working CLI, and reads its sign-in from the CLI itself", async () => {
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-engine-snapshot", displayName: "Command Code", enabled: true,
      environment: {}, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: true });
  });

  it("shows a signed-out CLI as signed out, never as ready (review of #5773, point 6)", async () => {
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-engine-signed-out", displayName: "Command Code", enabled: true,
      environment: { FAKE_ACP_AUTH: "0" }, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: false });
  });

  it("asks `cmd status --json`, as command-code 1.93.5 answers it", async () => {
    const calls: string[][] = [];
    // recorded on 2026-11-30 with an empty HOME: signed out exits 1, signed in exits 0
    const answer = (code: number, stdout: string) => ((cli: string, args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
      calls.push([cli, ...args]);
      cb(code ? Object.assign(new Error(`exit ${code}`), { code }) : null, stdout);
    }) as never;
    expect(await commandCodeSignedIn({}, "cmd", answer(1, '{"authenticated":false,"version":"1.93.5"}\n'))).toBe(false);
    expect(calls[0]).toEqual(["cmd", "status", "--json"]);
    expect(await commandCodeSignedIn({}, "", answer(0, '{"authenticated":true,"version":"1.93.5"}\n'))).toBe(true);
    expect(calls[1]![0], "an unset CLI path is the vendor's binary").toBe(commandCodeCli());
    // an answer that says no is no, whatever the exit code
    expect(await commandCodeSignedIn({}, "cmd", answer(0, '{"authenticated":false}'))).toBe(false);
    // a key the CLI reads is a sign-in already, with no process to start
    expect(await commandCodeSignedIn({ COMMAND_CODE_API_KEY: "commandcode-fixture-key" }, "cmd", answer(1, ""))).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("keeps COMMAND_CODE_API_KEY to Command Code: another engine never inherits it (review of #5773, point 1)", async () => {
    expect(PROVIDER_CREDENTIAL_ENV).toContain("COMMAND_CODE_API_KEY");
    vi.stubEnv("COMMAND_CODE_API_KEY", "commandcode-operator-key");
    try {
      const dump = join(scratch, "other-engine.json");
      instance = await KiroAgentDriver.create({
        instanceId: "commandcode-key-other-engine", displayName: "Kiro CLI", enabled: true,
        environment: { FAKE_ACP_DUMP: dump }, config: { cli: FAKE_CLI, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const { turnId } = await instance.adapter.sendTurn({ threadId: "commandcode-key-chat", text: "hi" });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
      const launch = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> };
      expect(launch.env.COMMAND_CODE_API_KEY).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses the approved payer key and an isolated CLI home on organization turns", async () => {
    const dump = join(scratch, "launch-org.json");
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-engine-org", displayName: "Command Code", enabled: true,
      environment: { COMMAND_CODE_API_KEY: "instance-key", HOME: join(scratch, "service"), XDG_DATA_HOME: join(scratch, "service-data"), FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const memberHome = join(scratch, "member");
    const member = await instance.adapter.sendTurn({
      threadId: "member-chat", text: "hi",
      access: { via: "speaker-key", identity: "speaker-key:member", engineHome: memberHome, environment: { COMMAND_CODE_API_KEY: "member-key" } },
    });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === member.turnId)).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: memberHome, XDG_DATA_HOME: join(memberHome, "data"), COMMAND_CODE_API_KEY: "member-key" });

    const noKey = { via: "speaker-key" as const, identity: "speaker-key:missing", engineHome: memberHome };
    const refused = await instance.adapter.sendTurn({ threadId: "refused-chat", text: "hi", access: noKey });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === refused.turnId)).toMatchObject({ ok: false, stopReason: "auth_required" });
    expect(recorder.events).toContainEqual(expect.objectContaining({ turnId: refused.turnId, type: "runtime.error", setup: true, message: COMMAND_CODE_LOGIN_NOTE }));
    await expect(instance.generateMemoryText!("summarize", { access: noKey })).rejects.toThrow(COMMAND_CODE_LOGIN_NOTE);

    const orgHome = join(scratch, "org");
    const org = await instance.adapter.sendTurn({ threadId: "org-chat", text: "hi", access: { via: "org-key", identity: "org-key", engineHome: orgHome } });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === org.turnId)).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: orgHome, COMMAND_CODE_API_KEY: "instance-key" });
  });
});
