// Kiro CLI as a named engine (#5700, D-20261115-055): the catalogue rows it must
// have, the install line Settings shows for a CLI with no npm package, and the
// ACP handshake it was qualified on (kiro-cli 3.6.2 answers behind `acp`). The
// scripted fake ACP CLI stands in for the vendor binary; no Kiro account and no
// paid turn is needed here.
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDirs, instanceConfigs, PROVIDER_CREDENTIAL_ENV } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { HARNESS_TOOL_NAME } from "../../../shared/harness-matrix.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { KIRO_LOGIN_NOTE, KiroAgentDriver, kiroSignedIn } from "./kiro.ts";
import { VibeAgentDriver } from "./vibe.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("Kiro CLI engine (#5700)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-kiro-engine-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  it("is in the catalogue under its own name, so it is a choice and not a name to type blind", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "kiroAgent")).toBe(true);
    expect(instanceConfigs({}).kiro?.driver).toBe("kiroAgent");
    expect(HARNESS_TOOL_NAME.kiroAgent).toBe("Kiro CLI");
    expect(KiroAgentDriver.metadata).toMatchObject({ displayName: "Kiro CLI", access: "custom" });
    // Its model list is Kiro's own: nothing is shipped, Refresh asks the agent.
    expect(KiroAgentDriver.models.options).toEqual([]);
  });

  it("shows the vendor installer and the terminal sign-in, the way Droid does", () => {
    const install = KiroAgentDriver.install;
    expect(install?.command?.darwin).toBe("curl -fsSL https://cli.kiro.dev/install | bash");
    expect(install?.command?.linux).toBe("curl -fsSL https://cli.kiro.dev/install | bash");
    expect(install?.signInCommand).toBe("kiro-cli login");
    expect(install?.docsUrl).toBe("https://kiro.dev/docs/getting-started/installation/");
    // Kiro publishes no npm package, so Settings cannot install it itself.
    expect(install?.command?.win32).toBeUndefined();
    expect(install?.needsNode).toBeUndefined();
  });

  it("starts Kiro's ACP server with `acp`, as kiro-cli 3.6.2 answers", async () => {
    const dump = join(scratch, "launch.json");
    instance = await KiroAgentDriver.create({
      instanceId: "kiro-engine-test", displayName: "Kiro CLI", enabled: true,
      environment: { KIRO_API_KEY: "kiro-fixture-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({ threadId: "kiro-chat", text: "hi" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(recorder.events.every((event) => event.provider === "kiroAgent")).toBe(true);

    const launch = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string | undefined> };
    expect(launch.argv).toEqual(["acp"]);
    expect(launch.env.KIRO_API_KEY).toBe("kiro-fixture-key");
  });

  it("is available with a working CLI, and reads its sign-in from the CLI itself", async () => {
    instance = await KiroAgentDriver.create({
      instanceId: "kiro-engine-snapshot", displayName: "Kiro CLI", enabled: true,
      environment: {}, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: true });
  });

  it("shows a signed-out CLI as signed out, never as ready (review of #5773, point 6)", async () => {
    instance = await KiroAgentDriver.create({
      instanceId: "kiro-engine-signed-out", displayName: "Kiro CLI", enabled: true,
      environment: { FAKE_ACP_AUTH: "0" }, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: false });
  });

  it("asks `kiro-cli whoami --format json`, as kiro-cli 3.6.2 answers it", async () => {
    const calls: string[][] = [];
    // recorded on 2026-11-30 with an empty HOME: signed out exits 1, an account or a key exits 0
    const answer = (code: number, stdout: string) => ((cli: string, args: string[], _opts: unknown, cb: (err: Error | null, stdout: string) => void) => {
      calls.push([cli, ...args]);
      cb(code ? Object.assign(new Error(`exit ${code}`), { code }) : null, stdout);
    }) as never;
    expect(await kiroSignedIn({}, "kiro-cli", answer(1, '{"account":null}\n'))).toBe(false);
    expect(calls[0]).toEqual(["kiro-cli", "whoami", "--format", "json"]);
    expect(await kiroSignedIn({}, "", answer(0, '{"accountType":"ApiKey","email":null}\n'))).toBe(true);
    expect(calls[1]![0], "an unset CLI path is the vendor's binary").toBe("kiro-cli");
    // a CLI that cannot answer (missing, timed out) is not signed in
    expect(await kiroSignedIn({}, "kiro-cli", answer(127, ""))).toBe(false);
    // a key the CLI reads is a sign-in already, with no process to start
    expect(await kiroSignedIn({ KIRO_API_KEY: "kiro-fixture-key" }, "kiro-cli", answer(1, ""))).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it("keeps KIRO_API_KEY to Kiro: another engine never inherits it (review of #5773, point 1)", async () => {
    expect(PROVIDER_CREDENTIAL_ENV).toContain("KIRO_API_KEY");
    vi.stubEnv("KIRO_API_KEY", "kiro-operator-key");
    try {
      const dump = join(scratch, "other-engine.json");
      instance = await VibeAgentDriver.create({
        instanceId: "kiro-key-other-engine", displayName: "Mistral Vibe", enabled: true,
        environment: { FAKE_ACP_DUMP: dump }, config: { cli: FAKE_CLI, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const { turnId } = await instance.adapter.sendTurn({ threadId: "kiro-key-chat", text: "hi" });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
      const launch = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> };
      expect(launch.env.KIRO_API_KEY).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says its sign-in in French and English, with no dash (review of #5773, point 5)", () => {
    expect(KIRO_LOGIN_NOTE).toContain("Kiro CLI n'est pas connecté");
    expect(KIRO_LOGIN_NOTE).toContain("Kiro CLI is not signed in");
    expect(KIRO_LOGIN_NOTE).not.toMatch(/[\u2013\u2014]/u);
  });
});
