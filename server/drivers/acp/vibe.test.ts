// Mistral Vibe as a named engine (#5700, D-20261115-055): the catalogue rows it
// must have, the install line Settings shows, and the ACP handshake it was
// qualified on (vibe-acp 3.1.4 answers initialize with no mode flag). The
// scripted fake ACP CLI stands in for the vendor binary; no Mistral account and
// no paid turn is needed here.
import { chmodSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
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
import { VIBE_LOGIN_NOTE, VibeAgentDriver, vibeApplyAccess } from "./vibe.ts";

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

  it("never runs a member's turn on the workspace's Mistral key (review of #5773, point 4, M-20261128-333)", () => {
    const workspace = () => ({ MISTRAL_API_KEY: "workspace-mistral-key", KEEP: "yes" } as Record<string, string | undefined>);
    // a member's own key (Perspicax, or pasted for them): theirs, not the workspace's
    let env = workspace();
    vibeApplyAccess(env, { via: "speaker-key", identity: "speaker-key:p1:fp", environment: { MISTRAL_API_KEY: "member-key" } }, undefined);
    expect(env).toEqual({ MISTRAL_API_KEY: "member-key", KEEP: "yes" });
    // no key of their own: none at all, never the workspace's
    env = workspace();
    vibeApplyAccess(env, { via: "speaker-key", identity: "speaker-key:p1:local", localKeyPrincipal: "p1" }, undefined);
    expect(env.MISTRAL_API_KEY).toBeUndefined();
    env = workspace();
    vibeApplyAccess(env, { via: "subscription", identity: "subscription:p1", environment: { MISTRAL_API_KEY: "ignored" } }, undefined);
    expect(env.MISTRAL_API_KEY).toBeUndefined();
    // the organization's key only on a turn the admin let it pay (org-key), from the instance's own environment
    env = workspace();
    vibeApplyAccess(env, { via: "org-key", identity: "org-key" }, { MISTRAL_API_KEY: "org-instance-key" });
    expect(env.MISTRAL_API_KEY).toBe("org-instance-key");
    env = workspace();
    vibeApplyAccess(env, { via: "org-key", identity: "org-key" }, {});
    expect(env.MISTRAL_API_KEY).toBeUndefined();
    // a turn with a home of its own runs Vibe there, never in the server's ~/.vibe
    const home = join(scratch, "member-vibe-home");
    env = workspace();
    vibeApplyAccess(env, { via: "speaker-key", identity: "speaker-key:p1:fp", engineHome: home }, undefined);
    expect(env.VIBE_HOME).toBe(home);
    expect(existsSync(home)).toBe(true);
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
      const member = await instance.adapter.sendTurn({ threadId: "vibe-org-chat", text: "hi", access: { via: "speaker-key", identity: "speaker-key:p1:local", localKeyPrincipal: "p1" } });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === member.turnId);
      expect((JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> }).env.MISTRAL_API_KEY).toBeUndefined();
      // a solo server has no access: its owner's own key, as before
      const solo = await instance.adapter.sendTurn({ threadId: "vibe-solo-chat", text: "hi" });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === solo.turnId);
      expect((JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> }).env.MISTRAL_API_KEY).toBe("workspace-mistral-key");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("says its sign-in in French and English, with no dash (review of #5773, point 5)", () => {
    expect(VIBE_LOGIN_NOTE).toContain("Mistral Vibe n'est pas connecté");
    expect(VIBE_LOGIN_NOTE).toContain("Mistral Vibe is not signed in");
    expect(VIBE_LOGIN_NOTE).not.toMatch(/[\u2013\u2014]/u);
  });

  it("is available with a working CLI, because the login stays the CLI's", async () => {
    instance = await VibeAgentDriver.create({
      instanceId: "vibe-engine-snapshot", displayName: "Mistral Vibe", enabled: true,
      environment: {}, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available" });
  });
});
