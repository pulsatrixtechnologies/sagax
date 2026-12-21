// Devin as a named engine (#5792, the rest of D-20261115-055): the catalogue
// rows it must have, the install path the app can run itself (it ships on npm),
// the ACP handshake it was qualified on (devin 3000.15.14 answers behind
// `devin acp` and flags `cognition.ai/midTurnPrompts`), its sign-in probe on
// `devin auth status`, and the steer as a second session/prompt. The scripted
// fake ACP CLI stands in for the vendor binary; no Devin account and no paid
// turn is needed here.
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
import { vendorOfDriver } from "../../../shared/model-provider.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { DevinAgentDriver, devinSignedIn, MID_TURN_PROMPTS } from "./devin.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("Devin engine (#5792)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-devin-engine-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  it("opens a fresh session instead of loading after bearer rotation", async () => {
    const rpc = join(scratch, "methods.jsonl");
    instance = await DevinAgentDriver.create({
      instanceId: "rotation", displayName: "Devin", enabled: true,
      environment: { FAKE_ACP_RPC_APPEND_FILE: rpc }, config: { cli: FAKE_CLI, fullAuto: true },
    });
    recorder = recordEvents(instance.adapter);
    for (const [index, token] of ["first", "second"].entries()) {
      const { turnId } = await instance.adapter.sendTurn({
        threadId: "rotation", text: "hi", keepWarm: false, resumeCursor: index ? "fake-acp-session" : undefined,
        integrations: { agents: { command: process.execPath, args: [FAKE_CLI], env: { SAGAX_COMMS_TOKEN: token } } },
      });
      expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId)).toMatchObject({ ok: true });
    }
    const methods = readFileSync(rpc, "utf8").trim().split("\n").map(line => JSON.parse(line).method);
    const second = methods.slice(methods.indexOf("session/prompt") + 1);
    expect(second).toContain("session/new");
    expect(second).not.toContain("session/load");
  });

  it("is in the catalogue under its own name, so it is a choice and not a name to type blind", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "devinAgent")).toBe(true);
    expect(instanceConfigs({}).devin?.driver).toBe("devinAgent");
    expect(HARNESS_TOOL_NAME.devinAgent).toBe("Devin");
    // Its sign-in is Devin's own: a provider of its own, never another engine's vendor.
    expect(vendorOfDriver("devinAgent")).toBe("devin");
    expect(DevinAgentDriver.metadata).toMatchObject({ displayName: "Devin", access: "custom" });
    // Its model list is the CLI's own: nothing is shipped, Refresh asks the agent.
    expect(DevinAgentDriver.models.options).toEqual([]);
  });

  it("installs from npm by the app itself, the way Command Code does", () => {
    const install = DevinAgentDriver.install;
    expect(install?.command?.darwin).toBe("npm install -g devin");
    expect(install?.command?.linux).toBe("npm install -g devin");
    expect(install?.command?.win32).toBe("npm install -g devin");
    expect(install?.needsNode).toBe(true);
    expect(install?.signInCommand).toBe("devin auth login");
    expect(install?.docsUrl).toBe("https://docs.devin.ai/cli");
    // An engine outside engines.lock.json that installs from npm still gets the
    // app's own install path, so a person never has to open a terminal for it.
    expect(serverInstallFor(install, true)).toEqual({ package: "devin" });
    expect(serverInstallFor(install, false)).toBeNull();
  });

  it("starts Devin's ACP server with `acp`, as devin 3000.15.14 answers", async () => {
    const dump = join(scratch, "launch.json");
    instance = await DevinAgentDriver.create({
      instanceId: "devin-engine-test", displayName: "Devin", enabled: true,
      environment: { FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({ threadId: "devin-chat", text: "hi" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(recorder.events.every((event) => event.provider === "devinAgent")).toBe(true);

    const launch = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string | undefined> };
    expect(launch.argv).toEqual(["acp"]);
  });

  it("is available with a working CLI, and reads its sign-in from the CLI itself", async () => {
    instance = await DevinAgentDriver.create({
      instanceId: "devin-engine-snapshot", displayName: "Devin", enabled: true,
      environment: {}, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: true });
  });

  it("shows a signed-out CLI as signed out, never as ready", async () => {
    // `devin auth status` exits 0 even signed out; the text is the answer.
    instance = await DevinAgentDriver.create({
      instanceId: "devin-engine-signed-out", displayName: "Devin", enabled: true,
      environment: { FAKE_ACP_STATUS_TEXT: "Not logged in." }, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: false });
  });

  it("asks `devin auth status` and reads \"Not logged in.\" as signed out, exit 0 or not", async () => {
    const calls: string[][] = [];
    // recorded on 2026-11-30 with an empty HOME: signed out exits 0 and prints
    // "Not logged in."; the exit code alone is not the answer.
    const answer = (code: number, stdout: string) => ((cli: string, args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
      calls.push([cli, ...args]);
      cb(code ? Object.assign(new Error(`exit ${code}`), { code }) : null, stdout);
    }) as never;
    expect(await devinSignedIn({}, "", answer(0, "Not logged in.\n"))).toBe(false);
    expect(calls[0]).toEqual(["devin", "auth", "status"]);
    expect(await devinSignedIn({}, "devin", answer(0, "Logged in as someone@example.test\n"))).toBe(true);
    expect(calls[1]![0], "an unset CLI path is the vendor's binary").toBe("devin");
    // a probe that fails, times out or exits non-zero is not signed in
    expect(await devinSignedIn({}, "devin", answer(1, ""))).toBe(false);
    // the CLI's login is the only sign-in: a key the CLI does not read for
    // `devin acp` never shows a signed-out CLI as signed in.
    expect(await devinSignedIn({ WINDSURF_API_KEY: "devin-fixture-key" }, "devin", answer(0, "Not logged in.\n"))).toBe(false);
    expect(calls).toHaveLength(4);
  });

  it("strips WINDSURF_API_KEY from every engine but Devin's own: a host key never reaches another engine's child env, and Devin's sign-in answer never comes from a key", async () => {
    expect(PROVIDER_CREDENTIAL_ENV).toContain("WINDSURF_API_KEY");
    vi.stubEnv("WINDSURF_API_KEY", "host-windsurf-key");
    try {
      // Devin itself: WINDSURF_API_KEY is its own credential (like Kiro's), so
      // the sign-in check in the instance's own home may keep it, and the
      // scoped turn into the payer's home drops it for the payer's key.
      const dump = join(scratch, "devin-host-key.json");
      instance = await DevinAgentDriver.create({
        instanceId: "devin-host-key", displayName: "Devin", enabled: true,
        environment: { HOME: join(scratch, "service"), XDG_DATA_HOME: join(scratch, "service-data"), FAKE_ACP_DUMP: dump },
        config: { cli: FAKE_CLI, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const memberHome = join(scratch, "member");
      const { turnId } = await instance.adapter.sendTurn({
        threadId: "devin-host-key-chat", text: "hi",
        access: { via: "speaker-key", identity: "speaker-key:member", engineHome: memberHome },
      });
      // The key-gate refusal happens before any spawn: the turn is refused
      // with the login note and the CLI never starts for it.
      expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: false, stopReason: "auth_required" });
      const { DEVIN_LOGIN_NOTE } = await import("./devin.ts");
      expect(recorder.events).toContainEqual(expect.objectContaining({ turnId, type: "runtime.error", setup: true, message: DEVIN_LOGIN_NOTE }));
      // The sign-in check is a real CLI run in the instance's own home, the
      // home the refused scoped turn did not reach into.
      expect(existsSync(dump), "the sign-in check ran the CLI").toBe(true);
      const refusedLaunch = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> };
      expect(refusedLaunch.env.HOME, "the sign-in check runs in the instance's home").toBe(join(scratch, "service"));
      await instance.dispose();
      const probeDump = join(scratch, "devin-host-key-probe.json");
      instance = await DevinAgentDriver.create({
        instanceId: "devin-host-key-probe", displayName: "Devin", enabled: true,
        environment: { HOME: join(scratch, "service"), FAKE_ACP_STATUS_TEXT: "Not logged in.", FAKE_ACP_DUMP: probeDump },
        config: { cli: FAKE_CLI, fullAuto: false },
      });
      expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: false });
      // The sign-in answer is the CLI's, not the key's: the signed-out CLI
      // stays signed out even with a key on it (the probe test above).
      const probeLaunch = JSON.parse(readFileSync(probeDump, "utf8")) as { env: Record<string, string | undefined> };
      expect(probeLaunch.env.HOME, "the sign-in probe runs in the home it was given").toBe(join(scratch, "service"));

      // another engine's child env: stripped like every other provider key.
      const otherDump = join(scratch, "other-engine.json");
      const { KiroAgentDriver } = await import("./kiro.ts");
      instance = await KiroAgentDriver.create({
        instanceId: "devin-key-other-engine", displayName: "Kiro CLI", enabled: true,
        environment: { FAKE_ACP_DUMP: otherDump }, config: { cli: FAKE_CLI, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const other = await instance.adapter.sendTurn({ threadId: "devin-key-chat", text: "hi" });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === other.turnId);
      const otherLaunch = JSON.parse(readFileSync(otherDump, "utf8")) as { env: Record<string, string | undefined> };
      expect(otherLaunch.env.WINDSURF_API_KEY).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("runs a scoped turn in the payer's isolated home, on the payer's key or the instance key", async () => {
    const dump = join(scratch, "launch-org.json");
    instance = await DevinAgentDriver.create({
      instanceId: "devin-engine-org", displayName: "Devin", enabled: true,
      environment: { HOME: join(scratch, "service"), XDG_DATA_HOME: join(scratch, "service-data"), WINDSURF_API_KEY: "instance-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const memberHome = join(scratch, "member");
    const member = await instance.adapter.sendTurn({
      threadId: "member-chat", text: "hi",
      access: { via: "speaker-key", identity: "speaker-key:member", engineHome: memberHome },
    });
    // No key refuses the turn: a scoped turn must bring an authorized key
    // (acpAuthenticationReady), so the login note is the answer.
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === member.turnId)).toMatchObject({ ok: false, stopReason: "auth_required" });
    const { DEVIN_LOGIN_NOTE } = await import("./devin.ts");
    expect(recorder.events).toContainEqual(expect.objectContaining({ turnId: member.turnId, type: "runtime.error", setup: true, message: DEVIN_LOGIN_NOTE }));
    // The sign-in check is a real CLI run: its dump carries the home it
    // probed (the instance's own), and the next turn's dump replaces it.
    expect(existsSync(dump), "the sign-in check ran the CLI").toBe(true);
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: join(scratch, "service") });

    // The payer's key, when the server holds one for them, rides the turn and
    // the CLI runs in the payer's home.
    const withKey = await instance.adapter.sendTurn({
      threadId: "member-key-chat", text: "hi",
      access: { via: "speaker-key", identity: "speaker-key:member", engineHome: join(scratch, "member-key"), environment: { WINDSURF_API_KEY: "member-key" } },
    });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === withKey.turnId)).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: join(scratch, "member-key"), XDG_DATA_HOME: join(scratch, "member-key", "data") });

    // An organization turn runs on the instance's own key, the way the other
    // named engines take an organization key (M-20261128-333).
    const orgHome = join(scratch, "org");
    const org = await instance.adapter.sendTurn({ threadId: "org-chat", text: "hi", access: { via: "org-key", identity: "org-key", engineHome: orgHome } });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === org.turnId)).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: orgHome, XDG_DATA_HOME: join(orgHome, "data"), WINDSURF_API_KEY: "instance-key" });
  });

  it("isolates the CLI login on Windows: a scoped turn gets the payer's %APPDATA%, not the host's", async () => {
    const dump = join(scratch, "launch-appdata.json");
    const hostAppData = join(scratch, "host-appdata");
    instance = await DevinAgentDriver.create({
      instanceId: "devin-engine-appdata", displayName: "Devin", enabled: true,
      environment: { HOME: join(scratch, "service"), APPDATA: hostAppData, WINDSURF_API_KEY: "instance-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const memberKey = join(scratch, "member");
    const member = await instance.adapter.sendTurn({
      threadId: "appdata-chat", text: "hi",
      access: { via: "speaker-key", identity: "speaker-key:member", engineHome: memberKey, environment: { WINDSURF_API_KEY: "member-key" } },
    });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === member.turnId)).toMatchObject({ ok: true });
    // The host's %APPDATA% is not on the turn: the payer's is.
    expect(JSON.parse(readFileSync(dump, "utf8")).env.APPDATA).not.toBe(hostAppData);
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: memberKey, APPDATA: join(memberKey, "AppData", "Roaming") });

    const orgHome = join(scratch, "org");
    const org = await instance.adapter.sendTurn({ threadId: "appdata-org", text: "hi", access: { via: "org-key", identity: "org-key", engineHome: orgHome } });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === org.turnId)).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ HOME: orgHome, APPDATA: join(orgHome, "AppData", "Roaming") });
  });
});

describe("Devin steering (#5792)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-devin-steer-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  const fixtureEnv = (extra: Record<string, string> = {}) => ({
    HOME: scratch,
    FAKE_ACP_MODE: "echo-gated",
    FAKE_ACP_DUMP: join(scratch, "request"),
    FAKE_ACP_DUMP_PROMPT: "1",
    // Devin's own initialize flag, which the driver reads before it steers.
    FAKE_ACP_INITIALIZE_REPLAY: join(scratch, "initialize.json"),
    FAKE_ACP_RPC_APPEND_FILE: join(scratch, "rpc.jsonl"),
    // the fake's own marker that a session/prompt really reached it
    FAKE_ACP_STARTED_FILE: join(scratch, "started"),
    ...extra,
  });
  const writeInitialize = (midTurnPrompts: boolean, image = true) => writeFileSync(join(scratch, "initialize.json"), JSON.stringify({
    protocolVersion: 1,
    agentCapabilities: { loadSession: true, promptCapabilities: { image, embeddedContext: true }, _meta: { "cognition.ai/midTurnPrompts": midTurnPrompts } },
  }));

  const gate = () => join(scratch, "finish.gate");
  const threadId = "devin-steer-thread";

  const start = async () => {
    instance = await DevinAgentDriver.create({
      instanceId: "steer-devin",
      displayName: "Devin",
      enabled: true,
      environment: fixtureEnv({ FAKE_ACP_GATE_FILE: gate() }),
      config: { cli: FAKE_CLI, fullAuto: true },
    } as never) as ProviderInstance;
    recorder = recordEvents(instance.adapter);
    writeInitialize(true);
    return instance;
  };

  const sentPrompts = () => existsSync(join(scratch, "rpc.jsonl"))
    ? readFileSync(join(scratch, "rpc.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).method as string)
      .filter((method) => method === "session/prompt")
    : [];

  /** Waits until the fake's marker says the first session/prompt reached it. */
  const untilStarted = async () => {
    const started = join(scratch, "started");
    for (let i = 0; i < 200 && !existsSync(started); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(existsSync(started), "the first session/prompt reached the CLI").toBe(true);
  };

  /** Waits until the CLI's rpc log carries count session/prompt lines: the
   * append lands when the CLI reads the request, after the steer resolved. */
  const untilPrompts = async (count: number) => {
    for (let i = 0; i < 200 && sentPrompts().length < count; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(sentPrompts()).toHaveLength(count);
  };

  it("says it can steer, because its initialize flags midTurnPrompts", async () => {
    await start();
    expect(instance!.adapter.capabilities.queueing).toBe(true);
    expect(instance!.adapter.steer).toBeTypeOf("function");
  });

  it("joins a message to the running turn as a second session/prompt, and waits for it before the turn ends", async () => {
    await start();
    const { turnId } = await instance!.adapter.sendTurn({ threadId, text: "Build the report.", cwd: scratch, approvalMode: "full" });
    await untilStarted();
    expect(await instance!.adapter.steer!(threadId, "  Use pytest, not unittest.  ")).toBe("steered");
    await untilPrompts(2);
    expect(sentPrompts()).toEqual(["session/prompt", "session/prompt"]);

    writeFileSync(gate(), "finish");
    expect(await recorder!.until((event) => event.turnId === turnId && event.type === "turn.completed")).toMatchObject({ ok: true });
    const replies = recorder!.events
      .flatMap((event) => event.turnId === turnId && event.type === "item.completed" && event.itemType === "assistant_text" ? [String(event.text)] : []);
    // the steer joined the turn: its text is in what the echo answers.
    expect(replies.join("\n")).toContain("Use pytest, not unittest.");
  });

  it("delivers text and an image together once during the same turn", async () => {
    await start();
    const { turnId } = await instance!.adapter.sendTurn({ threadId, text: "Build the report.", cwd: scratch, approvalMode: "full" });
    await untilStarted();
    const picture = { path: join(scratch, "chart.png"), mime: "image/png" as const, bytes: 5 };
    expect(await instance!.adapter.steer!(threadId, "Missing file.", { images: [picture] })).toBe("refused");
    writeFileSync(picture.path, "chart");
    expect(await instance!.adapter.steer!(threadId, "Use this chart.", { images: [picture] })).toBe("steered");
    await untilPrompts(2);
    writeFileSync(gate(), "finish");
    expect(await recorder!.until((event) => event.turnId === turnId && event.type === "turn.completed")).toMatchObject({ ok: true });
    expect(recorder!.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
    expect(instance!.adapter.capabilities.steerImages).toBe(true);
    expect(sentPrompts()).toEqual(["session/prompt", "session/prompt"]);
    expect(JSON.parse(readFileSync(join(scratch, "request.prompt.json"), "utf8"))).toEqual([
      { type: "text", text: "Use this chart." },
      { type: "image", mimeType: picture.mime, data: Buffer.from("chart").toString("base64") },
    ]);
  });

  it("keeps the entire correction unsent when the runtime lacks image input", async () => {
    await start();
    writeInitialize(true, false);
    const { turnId } = await instance!.adapter.sendTurn({ threadId, text: "Build the report.", cwd: scratch, approvalMode: "full" });
    await untilStarted();
    const picture = { path: join(scratch, "chart.png"), mime: "image/png" as const, bytes: 5 };
    writeFileSync(picture.path, "chart");
    expect(await instance!.adapter.steer!(threadId, "Use this chart.", { images: [picture] })).toBe("refused");
    writeFileSync(gate(), "finish");
    await recorder!.until((event) => event.turnId === turnId && event.type === "turn.completed");
    expect(sentPrompts()).toEqual(["session/prompt"]);
  });

  it("refuses a steer when the agent does not flag midTurnPrompts, without sending it", async () => {
    await start();
    writeInitialize(false);
    const { turnId } = await instance!.adapter.sendTurn({ threadId, text: "Build the report.", cwd: scratch, approvalMode: "full" });
    await untilStarted();
    expect(await instance!.adapter.steer!(threadId, "too late to matter")).toBe("refused");
    expect(sentPrompts()).toEqual(["session/prompt"]);
    writeFileSync(gate(), "finish");
    expect(await recorder!.until((event) => event.turnId === turnId && event.type === "turn.completed")).toMatchObject({ ok: true });
  });

  it("reads the capability name from the driver, the one Devin's initialize carries", () => {
    expect(MID_TURN_PROMPTS).toBe("cognition.ai/midTurnPrompts");
  });
});