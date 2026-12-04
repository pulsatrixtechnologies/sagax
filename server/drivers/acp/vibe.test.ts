// Mistral Vibe as a named engine (#5700, D-20261115-055): the catalogue rows it
// must have, the install line Settings shows, and the ACP handshake it was
// qualified on (vibe-acp 3.1.4 answers initialize with no mode flag). The
// scripted fake ACP CLI stands in for the vendor binary; no Mistral account and
// no paid turn is needed here.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDirs, instanceConfigs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { HARNESS_TOOL_NAME } from "../../../shared/harness-matrix.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { VIBE_LOGIN_NOTE, VibeAgentDriver, vibeSignedIn } from "./vibe.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("Mistral Vibe engine (#5700)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-vibe-engine-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  it("is in the catalogue under its own name, so it is a choice and not a name to type blind", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "vibeAgent")).toBe(true);
    expect(instanceConfigs({}).vibe?.driver).toBe("vibeAgent");
    expect(HARNESS_TOOL_NAME.vibeAgent).toBe("Mistral Vibe");
    expect(VibeAgentDriver.metadata).toMatchObject({ displayName: "Mistral Vibe", access: "custom" });
    // Its model list is the CLI's own: nothing is shipped, Refresh asks the agent.
    expect(VibeAgentDriver.models.options).toEqual([]);
  });

  it("shows the install command it was qualified on, and leaves the sign-in to the CLI", () => {
    const install = VibeAgentDriver.install;
    expect(install?.command?.darwin).toBe("curl -LsSf https://mistral.ai/vibe/install.sh | bash");
    expect(install?.command?.win32).toBe("uv tool install --python 3.14 mistral-vibe");
    expect(install?.signInCommand).toBe("vibe");
    expect(install?.docsUrl).toBe("https://docs.mistral.ai/vibe/code/overview");
    // Mistral ships a binary, a PyPI package and a script, never an npm package.
    expect(install?.needsNode).toBeUndefined();
  });

  it("speaks ACP on stdio with no mode flag, as vibe-acp 3.1.4 answers", async () => {
    const dump = join(scratch, "launch.json");
    instance = await VibeAgentDriver.create({
      instanceId: "vibe-engine-test", displayName: "Mistral Vibe", enabled: true,
      environment: { MISTRAL_API_KEY: "vibe-fixture-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({ threadId: "vibe-chat", text: "hi" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(recorder.events.every((event) => event.provider === "vibeAgent")).toBe(true);

    const launch = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string | undefined> };
    // `vibe-acp --help` lists -h, -v and --setup only: there is no `acp` subcommand to pass.
    expect(launch.argv).toEqual([]);
    expect(launch.env.MISTRAL_API_KEY).toBe("vibe-fixture-key");
  });

  it("recognizes the exported key and the selected Vibe home's dotenv key", () => {
    const home = join(scratch, ".vibe");
    mkdirSync(home);
    const file = join(home, ".env");
    expect(vibeSignedIn({ HOME: scratch, VIBE_HOME: home })).toBe(false);
    writeFileSync(file, "# MISTRAL_API_KEY=ignored\nOTHER_KEY=fixture\nMISTRAL_API_KEY='  '\n");
    expect(vibeSignedIn({ VIBE_HOME: home })).toBe(false);
    writeFileSync(file, 'export MISTRAL_API_KEY="fixture-key" # set by CLI\n');
    expect(vibeSignedIn({ VIBE_HOME: home })).toBe(true);
    expect(vibeSignedIn({ VIBE_HOME: join(scratch, "separate") })).toBe(false);
    expect(vibeSignedIn({ VIBE_HOME: join(scratch, "separate"), MISTRAL_API_KEY: "fixture-key" })).toBe(true);
  });

  it("an organization turn starts vibe-acp without the server's MISTRAL_API_KEY; a solo turn keeps it", async () => {
    vi.stubEnv("MISTRAL_API_KEY", "workspace-mistral-key");
    try {
      const dump = join(scratch, "org-turn.json");
      instance = await VibeAgentDriver.create({
        instanceId: "vibe-engine-access", displayName: "Mistral Vibe", enabled: true,
        environment: { FAKE_ACP_DUMP: dump }, config: { cli: FAKE_CLI, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const engineHome = join(scratch, "member");
      const member = await instance.adapter.sendTurn({ threadId: "vibe-org-chat", text: "hi", access: { via: "speaker-key", identity: "speaker-key:p1:member", engineHome, environment: { MISTRAL_API_KEY: "member-key" } } });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === member.turnId);
      expect(JSON.parse(readFileSync(dump, "utf8")).env).toMatchObject({ MISTRAL_API_KEY: "member-key", VIBE_HOME: engineHome });
      expect(existsSync(engineHome)).toBe(true);
      const refused = await instance.adapter.sendTurn({ threadId: "vibe-org-refused", text: "hi", access: { via: "speaker-key", identity: "speaker-key:p1:missing", engineHome } });
      expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === refused.turnId)).toMatchObject({ ok: false, stopReason: "auth_required" });
      expect(recorder.events).toContainEqual(expect.objectContaining({ turnId: refused.turnId, type: "runtime.error", setup: true, message: VIBE_LOGIN_NOTE }));
      // a solo server has no access: its owner's own key, as before
      const solo = await instance.adapter.sendTurn({ threadId: "vibe-solo-chat", text: "hi" });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === solo.turnId);
      expect((JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> }).env.MISTRAL_API_KEY).toBe("workspace-mistral-key");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reports the installed CLI as signed out until its home has a key", async () => {
    instance = await VibeAgentDriver.create({
      instanceId: "vibe-engine-snapshot", displayName: "Mistral Vibe", enabled: true,
      environment: { VIBE_HOME: scratch, MISTRAL_API_KEY: "" }, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: false });
    writeFileSync(join(scratch, ".env"), "MISTRAL_API_KEY=fixture-key\n");
    expect(await instance.snapshot()).toMatchObject({ state: "available", authenticated: true });
  });
});
