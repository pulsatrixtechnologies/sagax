import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR, ensureDirs } from "../config.ts";
import { TurnNotStartedError, type ProviderInstance } from "../contracts.ts";
import { SPAWNED_PROXIES } from "../proxy-paths.ts";
import { SKILL_FOLDER_LIMITS } from "../skills/skill-folder.ts";
import { recordEvents, type EventRecorder } from "../testing/events.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import * as procs from "../procs.ts";
import * as envPath from "../env-path.ts";
import type { AcpStdioMount } from "./acp/acp-stdio-mount.ts";
import * as managedRuntime from "./antigravity-runtime.ts";
import {
  ANTIGRAVITY_AUTH_PREFIX,
  antigravitySessionSetup,
  AntigravityAcpClient,
  AntigravityAuthController,
  antigravityProfileAuthenticated,
  antigravityProfileDirectory,
  authorizationUrlFromLine,
  catalogFromAntigravityConfigOptions,
  isValidAntigravityInitializeResult,
  parseAntigravityAuthorizationUrl,
  prepareAntigravityProfile,
  probeAntigravityModels,
  validateAntigravityCallbackUrl,
  validateAntigravityRuntime,
} from "./antigravity-acp.ts";
import {
  ANTIGRAVITY_RELEASE_VERSION,
  resolveAntigravityReleaseAsset,
  type AntigravityReleaseAsset,
} from "./antigravity-release.ts";
import { installAntigravityRuntime, resolveAntigravityRuntime } from "./antigravity-runtime.ts";
import * as antigravityTemp from "./antigravity-temp.ts";
import { VERIFICATION_TEMP_KEY, antigravityTempDir, sweepAntigravityTemp } from "./antigravity-temp.ts";
import {
  ANTIGRAVITY_WAIT_NOTE,
  AntigravityDriver,
  STATIC_ANTIGRAVITY_MODELS,
  antigravityPermissionMode,
} from "./antigravity.ts";

const FAKE_ACP = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-acp-cli.ts");
const scratch: string[] = [];

function fakeRuntime(startupDelayMs = 0): { directory: string; executable: string; harness: string } {
  const directory = mkdtempSync(join(tmpdir(), "omb-antigravity-acp-"));
  scratch.push(directory);
  const executable = join(directory, "fake-antigravity.ts");
  const harness = join(directory, process.platform === "win32" ? "localharness_external.exe" : "localharness_external");
  copyFileSync(FAKE_ACP, executable);
  if (startupDelayMs) {
    writeFileSync(executable, `#!/usr/bin/env node\nsetTimeout(() => import(${JSON.stringify(pathToFileURL(FAKE_ACP).href)}), ${startupDelayMs});\n`);
  }
  copyFileSync(FAKE_ACP, harness);
  if (process.platform !== "win32") {
    chmodSync(executable, 0o755);
    chmodSync(harness, 0o755);
  }
  return { directory, executable, harness };
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete process.env.FAKE_ACP_AUTH_METHOD;
  delete process.env.FAKE_ACP_MODELS;
  delete process.env.FAKE_ACP_MODES;
  delete process.env.FAKE_ACP_DUMP;
  delete process.env.FAKE_ACP_PAD_QUESTION_OPTION;
  while (scratch.length) await removeTempDir(scratch.pop()!);
});

describe("official Antigravity catalog", () => {
  it("uses current Gemini 3.8 variants as the offline fallback", () => {
    expect(STATIC_ANTIGRAVITY_MODELS).toEqual({
      default: "gemini-3.8-flash-high",
      options: [
        { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" },
        { id: "gemini-3.8-flash-medium", label: "Gemini 3.8 Flash (Medium)" },
        { id: "gemini-3.8-flash-low", label: "Gemini 3.8 Flash (Low)" },
      ],
    });
  });

  it("reads the authenticated account catalog from ACP config options", () => {
    const options = [{
      id: "model",
      type: "select",
      currentValue: "account-low",
      options: [
        { value: "account-high", name: "Account High" },
        { group: "More", options: [{ value: "account-low", name: "Account Low" }] },
      ],
    }];
    expect(catalogFromAntigravityConfigOptions(options, "missing")).toEqual({
      default: "account-low",
      options: [
        { id: "account-high", label: "Account High" },
        { id: "account-low", label: "Account Low" },
      ],
    });
  });
});

describe("Antigravity sign-in lifecycle", () => {
  it("preserves failed setup errors until retry or external recovery, without reviving stale errors", async () => {
    if (!resolveAntigravityReleaseAsset()) return;
    const fake = fakeRuntime();
    const custom = join(fake.directory, "not-installed");
    const install = vi.spyOn(managedRuntime, "installAntigravityRuntime")
      .mockRejectedValueOnce(new Error("Antigravity initialization timed out: fixture failure"));
    const instance = await AntigravityDriver.create({
      instanceId: "failed-antigravity-install",
      displayName: "Antigravity fixture", enabled: true,
      config: { cli: custom, fullAuto: false },
      environment: {},
    });
    try {
      await expect(instance.installRuntime!()).rejects.toThrow("fixture failure");
      expect(await instance.snapshot()).toEqual({ state: "unavailable", reason: "Antigravity initialization timed out: fixture failure" });
      // Independent refreshes (including reopening the card) keep the cause.
      expect((await instance.snapshot()).reason).toContain("fixture failure");
      // A manual/shared install can recover without this instance retrying.
      copyFileSync(fake.executable, custom);
      if (process.platform !== "win32") chmodSync(custom, 0o755);
      expect((await instance.snapshot()).state).toBe("available");
      unlinkSync(custom);
      const unavailable = await instance.snapshot();
      expect(unavailable.state).toBe("unavailable");
      expect(unavailable.reason).not.toContain("fixture failure");
      install.mockRejectedValueOnce(new Error("Antigravity initialization timed out: fixture failure"));
      await expect(instance.installRuntime!()).rejects.toThrow("fixture failure");
      install.mockResolvedValueOnce({ executablePath: fake.executable, harnessPath: fake.harness, source: "managed", version: "1.1.1" });
      await instance.installRuntime!();
      expect((await instance.snapshot()).reason).not.toContain("fixture failure");
    } finally {
      await instance.dispose();
    }
  });

  it("uses the same discovered PATH for readiness and Google sign-in", async () => {
    const fake = fakeRuntime();
    const executable = join(fake.directory, process.platform === "win32" ? "agy_acp_server.exe" : "agy_acp_server.par");
    copyFileSync(fake.executable, executable);
    if (process.platform !== "win32") chmodSync(executable, 0o755);
    vi.stubEnv("PATH", "");
    vi.spyOn(envPath, "augmentedPath").mockReturnValue(fake.directory);
    const authenticate = vi.spyOn(AntigravityAuthController.prototype, "start").mockResolvedValue({
      phase: "succeeded", flowId: null, authorizationUrl: null, expiresAt: null,
    });
    const instance = await AntigravityDriver.create({
      instanceId: "path-only-antigravity",
      displayName: "Antigravity fixture",
      enabled: true,
      config: { cli: "agy_acp_server" + (process.platform === "win32" ? ".exe" : ".par"), fullAuto: false },
      environment: { PATH: "" },
    });
    try {
      expect((await instance.snapshot()).state).toBe("available");
      await expect(instance.startAuthentication!()).resolves.toMatchObject({ phase: "succeeded" });
      expect(authenticate).toHaveBeenCalledWith(
        expect.objectContaining({ executablePath: executable }),
        expect.objectContaining({ environment: expect.objectContaining({ PATH: fake.directory }) }),
      );
    } finally {
      await instance.dispose();
    }
  });

  // Google's server announces the link on stderr, never stdout — a fake that
  // prints to stdout passes against code that cannot sign in at all.
  it.each(["cancel", "provider failure"])("contains %s after handing the browser a sign-in URL", async (ending) => {
    const fake = fakeRuntime();
    const url = "https://accounts.google.com/o/oauth2/v2/auth?response_type=code&state=fixture&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2F";
    writeFileSync(fake.executable, `#!/usr/bin/env node
import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.method === 'authenticate') {
    console.error(${JSON.stringify(ANTIGRAVITY_AUTH_PREFIX + url)});
    ${ending === "provider failure" ? `setTimeout(() => console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -1, message: 'Sign-in expired' } })), 100);` : ""}
  } else console.log(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {} }));
});
`);
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const profile = await prepareAntigravityProfile({ instanceId: "auth-lifecycle", runtime, baseDir: fake.directory });
    const controller = new AntigravityAuthController();
    try {
      const flow = await controller.start(runtime, profile);
      expect(flow.phase).toBe("waiting");
      if (ending === "cancel") controller.cancel();
      // Let rejected pending RPCs settle: Vitest must see no unhandled rejection.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect(controller.complete(flow.flowId!, "http://127.0.0.1:54321/?code=test&state=fixture"))
        .rejects.toThrow(/no longer active/u);
    } finally {
      controller.cancel();
    }
  });
});

describe("stopping the runtime before touching its files", () => {
  it.skipIf(process.platform === "win32")("waits through forced shutdown when the verified runtime ignores EOF and TERM", async () => {
    const fake = fakeRuntime();
    // Stays up after its input ends, so close() must go on to force it.
    writeFileSync(fake.executable, `#!/usr/bin/env node\nprocess.on('SIGTERM', () => {});\nsetInterval(() => {}, 1 << 30);\nawait import(${JSON.stringify(pathToFileURL(FAKE_ACP).href)});\n`);
    const runtime = await resolveAntigravityRuntime(fake.executable);
    vi.stubEnv("FAKE_ACP_AGENT_NAME", "Google Antigravity");
    vi.stubEnv("FAKE_ACP_AGENT_VERSION", "1.1.1");
    vi.stubEnv("FAKE_ACP_AUTH_METHOD", "oauth-personal");
    const spawned = vi.spyOn(procs, "spawnCli");
    try {
      await expect(validateAntigravityRuntime(runtime, "agy_acp_server_1.1.1")).resolves.toBeUndefined();
      expect(spawned.mock.results[0]!.value.signalCode).toBe("SIGKILL");
    } finally {
      await Promise.all(spawned.mock.results.map(({ value }) => procs.killCliTree(value, 0)));
    }
  }, 20_000);

  it("ends the runtime's input and lets it exit by itself before any forced stop", async () => {
    // On Windows a forced stop skips the runtime's own cleanup of the
    // 0.34-1.26 GB it unpacked. An exit of its own removes them.
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const profile = await prepareAntigravityProfile({ instanceId: "graceful-close", runtime, baseDir: fake.directory });
    const client = new AntigravityAcpClient(runtime, profile, fake.directory);
    await client.initialize();
    const kill = vi.spyOn(procs, "killCliTree");
    client.close();
    expect(client.child.stdin?.writableEnded).toBe(true);
    expect(kill).not.toHaveBeenCalled();
    expect(await client.closeAndWait()).toBe(true);
    // Exit code 0 and no signal: not SIGTERM (POSIX) and not taskkill's 1.
    expect(client.child.exitCode).toBe(0);
    expect(client.child.signalCode).toBeNull();
  });

  it("validates a real fake runtime and waits for its process to close before returning", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    vi.stubEnv("FAKE_ACP_AGENT_NAME", "Google Antigravity");
    vi.stubEnv("FAKE_ACP_AGENT_VERSION", "1.1.1");
    vi.stubEnv("FAKE_ACP_AUTH_METHOD", "oauth-personal");
    let sawClose = false;
    const spawn = procs.spawnCli;
    const spawned = vi.spyOn(procs, "spawnCli").mockImplementation((...args) => {
      const child = spawn(...args);
      child.once("close", () => { sawClose = true; });
      return child;
    });
    await validateAntigravityRuntime(runtime, "agy_acp_server_1.1.1");
    expect(spawned).toHaveBeenCalledTimes(1);
    expect(sawClose).toBe(true);
    const child = spawned.mock.results[0]!.value;
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  });

  it("closeAndWait resolves only once the process is gone, so a rename on Windows cannot hit a running executable", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const profile = await prepareAntigravityProfile({ instanceId: "close-and-wait", runtime, baseDir: fake.directory });
    const client = new AntigravityAcpClient(runtime, profile, fake.directory);
    await client.initialize();
    expect(client.child.exitCode).toBeNull();
    expect(await client.closeAndWait()).toBe(true);
    expect(client.child.exitCode !== null || client.child.signalCode !== null).toBe(true);
    // idempotent, and immediate the second time
    expect(await client.closeAndWait(100)).toBe(true);
  });
});

describe("official Antigravity runtime", () => {
  it("pins Google's release metadata for this supported host", () => {
    const asset = resolveAntigravityReleaseAsset();
    if (!asset) return;
    expect(ANTIGRAVITY_RELEASE_VERSION).toBe("agy_acp_server_1.1.1");
    expect(asset.version).toBe(ANTIGRAVITY_RELEASE_VERSION);
    expect(asset.url).toMatch(/^https:\/\/dl\.google\.com\/agy-extensions\/releases\//u);
    expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(asset.archiveBytes).toBeGreaterThan(100_000_000);
  });

  /**
   * Verifies that isValidAntigravityInitializeResult correctly validates initialization
   * responses from official Google Antigravity releases and rejects invalid responses.
   *
   * @returns {void}
   */
  function testValidatesAcpInitializeResults() {
    const basePayload = {
      protocolVersion: 1,
      agentInfo: { name: "antigravity-acp", version: "1.1.1" },
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { resume: true },
        auth: { logout: true },
      },
      authMethods: [{ id: "oauth-personal" }],
    };

    // Standard semver version from official agent.json manifest
    expect(isValidAntigravityInitializeResult(basePayload, "agy_acp_server_1.1.1")).toBe(true);
    expect(isValidAntigravityInitializeResult(basePayload, "1.1.1")).toBe(true);

    // With binary release tag as version
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentInfo: { name: "antigravity-acp", version: "agy_acp_server_1.1.1" },
    }, "agy_acp_server_1.1.1")).toBe(true);

    // With official display name from manifest
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentInfo: { name: "Google Antigravity", version: "1.1.1" },
    }, "agy_acp_server_1.1.1")).toBe(true);

    // Rejects mismatched protocol version
    expect(isValidAntigravityInitializeResult({ ...basePayload, protocolVersion: 2 }, "1.1.1")).toBe(false);

    // Rejects unexpected agent name
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentInfo: { name: "rogue-agent", version: "1.1.1" },
    }, "1.1.1")).toBe(false);

    // Rejects mismatched version
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentInfo: { name: "antigravity-acp", version: "2.0.0" },
    }, "1.1.1")).toBe(false);

    // Rejects missing required capabilities
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentCapabilities: { loadSession: false, sessionCapabilities: { resume: true }, auth: { logout: true } },
    }, "1.1.1")).toBe(false);

    // Rejects missing oauth-personal auth method
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      authMethods: [{ id: "api-key" }],
    }, "1.1.1")).toBe(false);

    // Rejects non-string versions
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentInfo: { name: "antigravity-acp", version: 1 },
    }, "1.1.1")).toBe(false);
    expect(isValidAntigravityInitializeResult({
      ...basePayload,
      agentInfo: { name: "antigravity-acp", version: null },
    }, "1.1.1")).toBe(false);

    // Handles null / undefined gracefully
    expect(isValidAntigravityInitializeResult(null, "1.1.1")).toBe(false);
    expect(isValidAntigravityInitializeResult(undefined, "1.1.1")).toBe(false);
  }

  it("validates ACP initialize results from official Antigravity releases", testValidatesAcpInitializeResults);

  // Captured from the SHA-256-pinned Google 1.1.1 macOS arm64 binary in an
  // isolated, unauthenticated profile. Optional operations are objects, not true.
  const officialInitialize = {
    protocolVersion: 1,
    agentInfo: { name: "antigravity-acp", title: "Google Antigravity", version: "agy_acp_server_1.1.1" },
    agentCapabilities: {
      loadSession: true,
      sessionCapabilities: { list: {}, resume: {} },
      auth: { logout: {} },
    },
    authMethods: [{ id: "oauth-personal", name: "Log in with Google" }],
  };

  it("accepts the official runtime's object-shaped capabilities", () => {
    expect(isValidAntigravityInitializeResult(officialInitialize, ANTIGRAVITY_RELEASE_VERSION)).toBe(true);
  });

  it.each([undefined, null, false, [], "true", 1])("rejects malformed operation capabilities: %j", (value) => {
    for (const capabilities of [
      { ...officialInitialize.agentCapabilities, sessionCapabilities: { resume: value } },
      { ...officialInitialize.agentCapabilities, auth: { logout: value } },
    ]) {
      expect(isValidAntigravityInitializeResult({ ...officialInitialize, agentCapabilities: capabilities }, ANTIGRAVITY_RELEASE_VERSION)).toBe(false);
    }
  });

  it("requires the official executable and harness as a pair", async () => {
    const fake = fakeRuntime();
    await expect(resolveAntigravityRuntime(fake.executable)).resolves.toMatchObject({
      executablePath: fake.executable,
      harnessPath: fake.harness,
      source: "override",
    });
    rmSync(fake.harness, { force: true });
    await expect(resolveAntigravityRuntime(fake.executable)).rejects.toMatchObject({
      message: expect.stringMatching(/localharness_external/u),
      status: 409,
    });
  });

  it.each([
    "agy.cmd",
    "C:\\Users\\Someone\\AppData\\Roaming\\npm\\agy.cmd",
    "C:\\Tools\\agy.exe",
    "C:\\Tools\\agy.bat",
    "C:\\Tools\\agy.ps1",
    "/opt/homebrew/bin/agy",
    "/Users/someone/.local/bin/agy",
  ])("migrates the saved legacy CLI path %s to the official runtime", async (legacyPath) => {
    const fake = fakeRuntime();
    const officialExecutable = join(fake.directory, process.platform === "win32" ? "agy_acp_server.exe" : "agy_acp_server.par");
    copyFileSync(fake.executable, officialExecutable);
    if (process.platform !== "win32") chmodSync(officialExecutable, 0o755);
    const runtime = await resolveAntigravityRuntime(legacyPath, { PATH: fake.directory }, fake.directory);
    expect(runtime).toMatchObject({ executablePath: officialExecutable, source: "path" });
  });

  it("explains the official setup when a legacy CLI has no replacement installed", async () => {
    if (!resolveAntigravityReleaseAsset()) return;
    const fake = fakeRuntime();
    await expect(resolveAntigravityRuntime("/old/bin/agy", { PATH: "" }, fake.directory))
      .rejects.toThrow(/Install official Antigravity, then Sign in with Google/);
  });

  it("preserves a valid explicitly selected official runtime even if named agy", async () => {
    const fake = fakeRuntime();
    const custom = join(fake.directory, "agy");
    copyFileSync(fake.executable, custom);
    if (process.platform !== "win32") chmodSync(custom, 0o755);
    await expect(resolveAntigravityRuntime(custom, { PATH: "" }, fake.directory))
      .resolves.toMatchObject({ executablePath: custom, source: "override" });
  });

  it("does not silently replace an unrecognized custom executable", async () => {
    const fake = fakeRuntime();
    await expect(resolveAntigravityRuntime(join(fake.directory, "custom-acp"), { PATH: "" }, fake.directory))
      .rejects.toThrow(/custom Antigravity ACP executable/);
  });

  it("atomically prepares one complete profile for concurrent callers", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const profileDirectory = join(fake.directory, "profile");
    await Promise.all(Array.from({ length: 8 }, () => prepareAntigravityProfile({
      instanceId: "shared",
      runtime,
      baseEnv: {},
      profileDirectory,
    })));
    const acpDirectory = join(profileDirectory, "antigravity-acp");
    expect(JSON.parse(readFileSync(join(acpDirectory, "settings.json"), "utf8"))).toEqual({
      auth: { type: "oauth-personal" },
    });
    expect(readdirSync(acpDirectory).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("keeps the existing Google sign-in when the runtime version changes", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const input = { instanceId: "persistent", runtime, baseEnv: {}, baseDir: fake.directory };
    const before = await prepareAntigravityProfile(input);
    writeFileSync(before.tokenPath, '{"fixture":"existing-login"}', { mode: 0o600 });
    const after = await prepareAntigravityProfile({ ...input, runtime: { ...runtime, version: "new-version" } });
    expect(after.tokenPath).toBe(before.tokenPath);
    expect(readFileSync(after.tokenPath, "utf8")).toBe('{"fixture":"existing-login"}');
    expect(await antigravityProfileAuthenticated(after)).toBe(true);
  });

  it("discovers account models when the packaged runtime takes over five seconds to start", async () => {
    const fake = fakeRuntime(5_500);
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const profile = await prepareAntigravityProfile({
      instanceId: "slow-start", runtime, baseDir: fake.directory,
      baseEnv: { PATH: process.env.PATH, FAKE_ACP_AUTH_METHOD: "oauth-personal", FAKE_ACP_MODELS: "account-model" },
    });
    await expect(probeAntigravityModels({ runtime, profile, fallbackDefault: "account-model" }))
      .resolves.toMatchObject({ options: [{ id: "account-model" }] });
  }, 20_000);

  it("rejects a download redirected to insecure HTTP", async () => {
    const baseDir = mkdtempSync(join(tmpdir(), "omb-antigravity-insecure-"));
    scratch.push(baseDir);
    const asset: AntigravityReleaseAsset = {
      version: "insecure-test",
      url: "https://dl.google.com/test-antigravity.zip",
      sha256: "00".repeat(32),
      archiveBytes: 1,
      executable: { name: "agy_acp_server.par", bytes: 1 },
      harness: { name: "localharness_external", bytes: 1 },
    };
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), { headers: { "content-length": "1" } });
    Object.defineProperty(response, "url", { value: "http://dl.google.com/test-antigravity.zip" });
    await expect(installAntigravityRuntime({
      baseDir,
      asset,
      fetchImpl: async () => response,
    })).rejects.toThrow(/redirected outside/u);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("coalesces, verifies, extracts, and reuses a pinned download without touching another install", async () => {
    const baseDir = mkdtempSync(join(tmpdir(), "omb-antigravity-install-"));
    scratch.push(baseDir);
    const versions = join(baseDir, "tools", "antigravity-acp", `${process.platform}-${process.arch}`, "versions");
    const otherStaging = join(versions, ".install-other-active", "runtime");
    mkdirSync(otherStaging, { recursive: true });
    const otherFile = join(otherStaging, "agy_acp_server.exe");
    writeFileSync(otherFile, "another app process is still installing");
    const archive = Buffer.from(
      "UEsDBBQAAAAIAMaAI13ihkXDEwAAABEAAAASAAAAYWd5X2FjcF9zZXJ2ZXIucGFyU1bUT8rM0y/O4EqtyCxRMOACAFBLAwQUAAAACADGgCNd4oZFwxMAAAARAAAAFQAAAGxvY2FsaGFybmVzc19leHRlcm5hbFNW1E/KzNMvzuBKrcgsUTDgAgBQSwECFAMUAAAACADGgCNd4oZFwxMAAAARAAAAEgAAAAAAAAAAAAAAgAEAAAAAYWd5X2FjcF9zZXJ2ZXIucGFyUEsBAhQDFAAAAAgAxoAjXeKGRcMTAAAAEQAAABUAAAAAAAAAAAAAAIABQwAAAGxvY2FsaGFybmVzc19leHRlcm5hbFBLBQYAAAAAAgACAIMAAACJAAAAAAA=",
      "base64",
    );
    const asset: AntigravityReleaseAsset = {
      version: "test-release",
      url: "https://dl.google.com/test-antigravity.zip",
      sha256: "ebefcc10b5101013da6d0cb2a101ca644015377ee0f9ec5cf4efec7d9dfb7442",
      archiveBytes: archive.length,
      executable: { name: "agy_acp_server.par", bytes: 17 },
      harness: { name: "localharness_external", bytes: 17 },
    };
    let fetches = 0;
    let validations = 0;
    const options = {
      baseDir,
      asset,
      fetchImpl: async () => {
        fetches += 1;
        return new Response(archive, { headers: { "content-length": String(archive.length) } });
      },
      validate: async () => { validations += 1; },
    };
    const first = installAntigravityRuntime(options);
    expect(installAntigravityRuntime(options)).toBe(first);
    const installed = await first;
    expect(readFileSync(installed.executablePath, "utf8")).toBe("#!/bin/sh\nexit 0\n");
    expect(readFileSync(installed.harnessPath, "utf8")).toBe("#!/bin/sh\nexit 0\n");
    const record = join(dirname(installed.executablePath), ".install-complete.json");
    writeFileSync(record, "\uFEFF" + readFileSync(record, "utf8"));
    await installAntigravityRuntime(options);
    expect(fetches).toBe(1);
    expect(validations).toBe(2);
    expect(readFileSync(otherFile, "utf8")).toBe("another app process is still installing");
    expect(readdirSync(versions).filter((name) => name.startsWith(".install-"))).toEqual([".install-other-active"]);
  });

  it("isolates profiles by instance and strips ambient Google credentials", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const first = await prepareAntigravityProfile({
      instanceId: "work",
      runtime,
      baseEnv: { HOME: "/tmp/home", GEMINI_API_KEY: "must-not-leak", GOOGLE_API_KEY: "also-no" },
    });
    const second = await prepareAntigravityProfile({ instanceId: "personal", runtime, baseEnv: {} });
    expect(first.directory).not.toBe(second.directory);
    expect(first.environment.GEMINI_API_KEY).toBeUndefined();
    expect(first.environment.GOOGLE_API_KEY).toBeUndefined();
    expect(first.environment.GEMINI_HOME).toBe(first.directory);
    expect(first.environment.ANTIGRAVITY_HARNESS_PATH).toBe(fake.harness);
  });

  it("points TEMP on Windows at one stable folder per instance under DATA_DIR/tmp", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const input = {
      instanceId: "work",
      runtime,
      baseDir: fake.directory,
      platform: "win32" as const,
      baseEnv: { Temp: "C:\\Users\\ada\\AppData\\Local\\Temp", tmp: "C:\\Temp", PATH: process.env.PATH },
    };
    const first = await prepareAntigravityProfile(input);
    const again = await prepareAntigravityProfile(input);
    const expected = antigravityTempDir(fake.directory, "work");
    expect(first.tempDirectory).toBe(expected);
    expect(first.environment.TEMP).toBe(expected);
    expect(first.environment.TMP).toBe(expected);
    expect(Object.keys(first.environment).filter((key) => /^(?:temp|tmp)$/iu.test(key)).sort()).toEqual(["TEMP", "TMP"]);
    expect(statSync(expected).isDirectory()).toBe(true);
    // Stable across launches: the pool's spawn contract hashes this environment.
    expect(again.environment).toEqual(first.environment);
    // Beside the profile, never inside it (Windows paths stop at 260 characters).
    expect(expected.startsWith(join(fake.directory, "tmp", "agy"))).toBe(true);
    expect(expected.startsWith(first.directory)).toBe(false);
    const other = await prepareAntigravityProfile({ ...input, instanceId: "personal" });
    expect(other.environment.TEMP).not.toBe(expected);
  });

  it("leaves TEMP alone on macOS and Linux", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    for (const platform of ["darwin", "linux"] as const) {
      const profile = await prepareAntigravityProfile({
        instanceId: "work", runtime, baseDir: fake.directory, platform, baseEnv: { TEMP: "/inherited", TMPDIR: "/inherited-dir" },
      });
      expect(profile.tempDirectory).toBeUndefined();
      expect(profile.environment.TEMP).toBe("/inherited");
      expect(profile.environment.TMPDIR).toBe("/inherited-dir");
    }
    expect(existsSync(join(fake.directory, "tmp"))).toBe(false);
  });

  it("clears what an earlier run of this instance left behind when the driver starts", async () => {
    ensureDirs();
    const instanceId = "antigravity-leftovers";
    // Owned by an ID no process can have, so it is certainly abandoned.
    const abandoned = join(antigravityTempDir(DATA_DIR, instanceId), `_MEI7ffffff02`);
    // And one a runtime verification left when its runtime would not stop.
    const verification = join(antigravityTempDir(DATA_DIR, VERIFICATION_TEMP_KEY), `_MEI7ffffff03`);
    for (const folder of [abandoned, verification]) {
      mkdirSync(join(folder, "google3"), { recursive: true });
      writeFileSync(join(folder, "google3", "payload.bin"), "unpacked");
    }
    const scheduled = vi.spyOn(antigravityTemp, "scheduleAntigravityTempSweep");
    const instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity fixture",
      enabled: true,
      config: { cli: join(DATA_DIR, "not-installed"), fullAuto: false },
      environment: {},
    });
    try {
      expect(scheduled).toHaveBeenCalledWith(instanceId);
      expect(scheduled).toHaveBeenCalledWith(VERIFICATION_TEMP_KEY);
      await sweepAntigravityTemp(instanceId);
      await sweepAntigravityTemp(VERIFICATION_TEMP_KEY);
      expect(existsSync(abandoned)).toBe(false);
      expect(existsSync(verification)).toBe(false);
    } finally {
      await instance.dispose();
    }
  });

  it("bounds model discovery with one deadline", async () => {
    const fake = fakeRuntime();
    const runtime = await resolveAntigravityRuntime(fake.executable);
    const profile = await prepareAntigravityProfile({
      instanceId: "slow-models",
      runtime,
      baseEnv: { ...process.env, FAKE_ACP_MODE: "hang-initialize" },
    });
    const started = Date.now();
    await expect(probeAntigravityModels({
      runtime,
      profile,
      fallbackDefault: STATIC_ANTIGRAVITY_MODELS.default,
      timeoutMs: 100,
    })).rejects.toThrow(/timed out/u);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe("Antigravity OAuth validation", () => {
  const state = "state-123";
  const redirectUri = "http://127.0.0.1:8765/";
  const authorizationUrl = `https://accounts.google.com/o/oauth2/v2/auth?response_type=code&state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`;

  it("accepts only Google's exact loopback authorization request", () => {
    expect(ANTIGRAVITY_AUTH_PREFIX).toContain("authenticate the ACP server");
    expect(parseAntigravityAuthorizationUrl(authorizationUrl)).toEqual({ authorizationUrl, redirectUri, state });
    expect(() => parseAntigravityAuthorizationUrl(authorizationUrl.replace("accounts.google.com", "example.com"))).toThrow(/invalid/u);
    expect(() => parseAntigravityAuthorizationUrl(authorizationUrl.replace("127.0.0.1", "localhost"))).toThrow(/invalid/u);
  });

  it("reads the sign-in link from either announcement Google makes", () => {
    // The $BROWSER helper re-emits the link JSON-encoded behind this marker;
    // the plain notice is what a terminal user would have read.
    expect(authorizationUrlFromLine(`__SAGAX_ANTIGRAVITY_AUTH_URL__${JSON.stringify(authorizationUrl)}`))
      .toBe(authorizationUrl);
    expect(authorizationUrlFromLine(`${ANTIGRAVITY_AUTH_PREFIX}${authorizationUrl}`)).toBe(authorizationUrl);
  });

  it("ignores ordinary server logs, including ones quoting a link", () => {
    expect(authorizationUrlFromLine("I0905 11:02:06.473720 8283299200 main.py:80] Starting AGY ACP Server...")).toBeNull();
    expect(authorizationUrlFromLine(`I0905 credential_manager.py:553] ${ANTIGRAVITY_AUTH_PREFIX}${authorizationUrl}`)).toBeNull();
    expect(authorizationUrlFromLine("__SAGAX_ANTIGRAVITY_AUTH_URL__not-json")).toBeNull();
    expect(authorizationUrlFromLine("")).toBeNull();
  });

  it("accepts a pasted code paired with the active sign-in state", () => {
    const flow = { redirectUri, state };
    expect(validateAntigravityCallbackUrl(flow, `mint/leaf+seed ${state}`).searchParams.get("code")).toBe("mint/leaf+seed");
    expect(() => validateAntigravityCallbackUrl(flow, "mint/leaf+seed other")).toThrow();
    expect(() => validateAntigravityCallbackUrl(flow, "mint/leaf+seed")).toThrow();
  });

  it("ties a pasted remote callback to the active state and loopback port", () => {
    expect(validateAntigravityCallbackUrl(
      { redirectUri, state },
      `${redirectUri}?code=secret&state=${state}&iss=${encodeURIComponent("https://accounts.google.com")}`,
    ).searchParams.get("code")).toBe("secret");
    expect(() => validateAntigravityCallbackUrl(
      { redirectUri, state },
      `${redirectUri}?code=secret&state=wrong`,
    )).toThrow(/does not belong/u);
  });
});

it("stops a turn when Antigravity requests Google sign-in and invalidates the stale profile", async () => {
  const fake = fakeRuntime();
  const instanceId = "google-reconnect";
  const profile = await prepareAntigravityProfile({ instanceId, runtime: await resolveAntigravityRuntime(fake.executable) });
  writeFileSync(profile.tokenPath, "{}");
  writeFileSync(fake.executable, `#!/usr/bin/env node
import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  if (method === 'authenticate') {
    process.stderr.write(${JSON.stringify(ANTIGRAVITY_AUTH_PREFIX)});
    setTimeout(() => process.stderr.write('https://example.com/sign-in\\n'), 20);
  } else console.log(JSON.stringify({ jsonrpc: '2.0', id, result: { authMethods: [{ id: 'oauth-personal' }] } }));
});
`);
  const instance = await AntigravityDriver.create({
    instanceId, displayName: "Antigravity", config: { cli: fake.executable, fullAuto: false }, enabled: true, environment: {},
  });
  const events = recordEvents(instance.adapter);
  try {
    expect((await instance.snapshot()).authenticated).toBe(true);
    await instance.adapter.sendTurn({ threadId: "chat", text: "Hello" });
    await expect(events.until((event) => event.type === "turn.completed", 3_000)).resolves.toMatchObject({ ok: false, stopReason: "auth_required" });
    expect((await instance.snapshot()).authenticated).toBe(false);
    await instance.signOut!();
    expect(existsSync(profile.tokenPath)).toBe(false);
  } finally {
    events.stop();
    await instance.dispose();
    rmSync(profile.directory, { recursive: true, force: true });
  }
});

it("keeps a Google sign-in readable and admits only one callback while it completes", async () => {
  const fake = fakeRuntime();
  const delivered = join(fake.directory, "delivered");
  let received!: () => void;
  const first = new Promise<void>((resolve) => { received = resolve; });
  let calls = 0;
  const redirect = createServer((_req, res) => {
    calls++;
    res.writeHead(200).end("ok");
    received();
  });
  await new Promise<void>((resolve) => redirect.listen(0, "127.0.0.1", resolve));
  const { port } = redirect.address() as { port: number };
  const address = `http://127.0.0.1:${port}/`;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ state: "fixture", response_type: "code", redirect_uri: address }).toString();
  writeFileSync(fake.executable, `#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  const reply = () => console.log(JSON.stringify({ jsonrpc: '2.0', id, result: {} }));
  if (method !== 'authenticate') return reply();
  console.error(${JSON.stringify(ANTIGRAVITY_AUTH_PREFIX + url.href)});
  const watch = setInterval(() => {
    if (!existsSync(${JSON.stringify(delivered)})) return;
    clearInterval(watch);
    reply();
  }, 10);
}).on('close', () => process.exit(0));
`);
  const runtime = await resolveAntigravityRuntime(fake.executable);
  const profile = await prepareAntigravityProfile({ instanceId: "auth-single-callback", runtime, baseDir: fake.directory });
  const controller = new AntigravityAuthController();
  try {
    const started = await controller.start(runtime, profile);
    expect(controller.get(started.flowId!)).toEqual(started);
    expect(await controller.start(runtime, profile)).toEqual(started);
    const callback = address + "?state=fixture&code=example";
    const complete = controller.complete(started.flowId!, callback);
    await first;
    await expect(controller.complete(started.flowId!, callback)).rejects.toThrow("already been sent");
    writeFileSync(delivered, "");
    await complete;
    expect(controller.get(started.flowId!)).toMatchObject({ phase: "succeeded", authorizationUrl: null });
    expect(calls).toBe(1);
  } finally {
    await controller.stop();
    await new Promise<void>((resolve) => redirect.close(() => resolve()));
  }
});

it("applies session tool settings for the affected Antigravity versions", () => {
  expect(antigravitySessionSetup({ agentInfo: { version: "1.4.3" } })).toEqual({
    _meta: { antigravity: { disabledTools: ["run_workflow"] } },
  });
  expect(antigravitySessionSetup({ agentInfo: { version: "1.4.6" } })).toEqual({});
});

describe("Antigravity driver over shared ACP", () => {
  let instance: ProviderInstance | null = null;
  let recorder: EventRecorder | null = null;

  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
  });

  it("uses managed setup and defaults to approval cards", () => {
    expect(AntigravityDriver.defaultConfig()).toEqual({ cli: "agy", fullAuto: false, workspace: undefined });
    expect(AntigravityDriver.install?.docsUrl).toContain("antigravity-acp");
    if (resolveAntigravityReleaseAsset()) expect(AntigravityDriver.install?.managed?.downloadBytes).toBeGreaterThan(0);
    expect(antigravityPermissionMode(false)).toBe("default");
    expect(antigravityPermissionMode(false, "ask")).toBe("default");
    expect(antigravityPermissionMode(false, "auto")).toBe("default");
    expect(antigravityPermissionMode(false, "edits")).toBe("auto_edit");
    expect(antigravityPermissionMode(false, "full")).toBe("yolo");
    expect(antigravityPermissionMode(true)).toBe("yolo");
    expect(antigravityPermissionMode(true, "edits")).toBe("yolo");
  });

  it.each(["ask", "edits", "auto", "full"] as const)("runs an authenticated %s turn with explicit mode and session-scoped MCP", async (approvalMode) => {
    ensureDirs();
    const fake = fakeRuntime();
    const dump = join(fake.directory, "dump.json");
    const instanceId = "antigravity-work";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity Work",
      environment: {
        GEMINI_API_KEY: "must-not-leak",
        GOOGLE_API_KEY: "also-must-not-leak",
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high,gemini-3.8-flash-low",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
        FAKE_ACP_DUMP: dump,
        FAKE_ACP_DUMP_PROMPT: "1",
        // Inherited temp folders: replaced on Windows, passed through elsewhere.
        TEMP: fake.directory,
        TMP: fake.directory,
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "thread-antigravity",
      text: "hello",
      approvalMode,
      resumeCursor: "fake-acp-session",
      model: "gemini-3.8-flash-low",
      integrations: {
        custom: { docs: { command: "docs-mcp", args: ["serve"], env: { TOKEN: "scoped" } } },
      },
      cwd: fake.directory,
    });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    const events = recorder.events.filter((event) => event.turnId === turnId);
    expect(events.some((event) => event.type === "item.completed" && event.itemType === "assistant_text")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "turn.completed", ok: true });
    const dumpState = JSON.parse(readFileSync(dump, "utf8"));
    expect(dumpState.argv).toEqual(process.platform === "linux" ? ["--uid="] : []);
    expect(dumpState.env.GEMINI_HOME).toBe(antigravityProfileDirectory(instanceId));
    expect(dumpState.env.GEMINI_API_KEY).toBeUndefined();
    expect(dumpState.env.GOOGLE_API_KEY).toBeUndefined();
    // Nothing yet says this account offers the model, so the session is
    // not started on it: the switch is what checks it.
    expect(dumpState.env.AGY_ACP_DEFAULT_MODEL).toBeUndefined();
    const calls = JSON.parse(readFileSync(`${dump}.config.json`, "utf8"));
    expect(calls).toEqual([
      { method: "session/set_config_option", params: { sessionId: "fake-acp-session", configId: "model", value: "gemini-3.8-flash-low" } },
      { method: "session/set_config_option", params: { sessionId: "fake-acp-session", configId: "mode", value: approvalMode === "full" ? "yolo" : approvalMode === "edits" ? "auto_edit" : "default" } },
    ]);
    // Antigravity applies the Gemini schema profile through the gate. The
    // session's exact command and scoped environment belong to its upstream (D-20261206-089).
    const mcp = JSON.parse(readFileSync(`${dump}.mcp.json`, "utf8")) as AcpStdioMount[];
    expect(mcp).toEqual([{ name: "docs", command: process.execPath, args: [SPAWNED_PROXIES.mcpGate], env: expect.any(Array) }]);
    expect(mcp[0]!.args[0]).toMatch(/[/\\]mcp-gate\.ts$/);
    const gate = Object.fromEntries(mcp[0]!.env.map(({ name, value }) => [name, value]));
    expect(gate).toMatchObject({ SAGAX_GATE_NAME: "docs", SAGAX_TOOL_SCHEMA_PROFILE: "gemini" });
    expect(gate).not.toHaveProperty("TOKEN");
    expect(JSON.parse(gate.SAGAX_GATE_UPSTREAM!)).toEqual({ command: "docs-mcp", args: ["serve"], env: { TOKEN: "scoped" } });
    // Every prompt ends on the note that keeps Antigravity from holding the turn open to wait.
    const prompt = JSON.parse(readFileSync(`${dump}.prompt.json`, "utf8")) as Array<{ type: string; text: string }>;
    expect(prompt.at(-1)).toEqual({ type: "text", text: ANTIGRAVITY_WAIT_NOTE });
    expect(prompt[0]!.text).not.toContain(ANTIGRAVITY_WAIT_NOTE);
    // The Windows runtime unpacks into an app-owned folder. Checked
    // on every OS, so the macOS and Linux runs prove the dump carries TEMP.
    const expectedTemp = process.platform === "win32" ? antigravityTempDir(DATA_DIR, instanceId) : fake.directory;
    expect([dumpState.env.TEMP, dumpState.env.TMP]).toEqual([expectedTemp, expectedTemp]);
  });

  // Google's server reads AGY_ACP_DEFAULT_MODEL for a new session (checked
  // against agy_acp_server 1.1.1). Without it every new conversation paid a
  // model switch that re-fetches the account's models: 1.3-1.8 s measured.
  // An approval change used to respawn the process: 7-10 s on a Mac.
  it("keeps one process across approval and model changes, starting on the configured model", async () => {
    ensureDirs();
    const fake = fakeRuntime();
    const dump = join(fake.directory, "dump.json");
    const launches = join(fake.directory, "launches");
    const instanceId = "antigravity-pooled";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      environment: {
        AGY_ACP_DEFAULT_MODEL: "ambient-must-not-win",
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.7-flash-high,gemini-3.8-flash-high,gemini-3.8-flash-low",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
        FAKE_ACP_DUMP: dump,
        FAKE_ACP_LAUNCH_COUNT_FILE: launches,
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const run = async (approvalMode: "ask" | "full" | "edits", model: string, threadId = "thread-pooled") => {
      const { turnId } = await instance!.adapter.sendTurn({
        threadId, text: "hello", approvalMode, model, cwd: fake.directory,
      });
      expect(await recorder!.until((event) => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: true });
    };
    // An earlier conversation's session lists the models this account offers.
    await run("ask", "gemini-3.8-flash-high", "thread-earlier");
    await run("ask", "gemini-3.8-flash-high");
    await run("full", "gemini-3.8-flash-high");
    await run("edits", "gemini-3.8-flash-low");
    expect(Number(readFileSync(launches, "utf8"))).toBe(2);
    expect(JSON.parse(readFileSync(dump, "utf8")).env.AGY_ACP_DEFAULT_MODEL).toBe("gemini-3.8-flash-high");
    expect(JSON.parse(readFileSync(`${dump}.config.json`, "utf8")).map((call: any) => [call.params.configId, call.params.value])).toEqual([
      ["mode", "default"],
      ["mode", "yolo"],
      ["model", "gemini-3.8-flash-low"],
      ["mode", "auto_edit"],
    ]);
  });

  // Measured on agy_acp_server 1.1.1: any id in AGY_ACP_DEFAULT_MODEL is
  // taken unchecked (even "bogus-model-xyz"), while the model switch refuses
  // one the account cannot use with -32602. Starting sessions on a saved
  // model the account never offered skipped that check.
  it.each([true, false])("retries an empty resumed catalog just once (recovers %s)", async recovers => {
    ensureDirs();
    const fake = fakeRuntime();
    const launches = join(fake.directory, "launches");
    writeFileSync(fake.executable, `#!/usr/bin/env node
import { existsSync, appendFileSync } from "node:fs";
const launches = ${JSON.stringify(launches)};
process.env.FAKE_ACP_MODELS = existsSync(launches) && ${recovers} ? "demo" : "";
appendFileSync(launches, "x");
await import(${JSON.stringify(pathToFileURL(FAKE_ACP).href)});
`);
    const instanceId = "antigravity-unavailable";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "resume", resumeCursor: "saved", text: "hello", model: "demo", cwd: fake.directory });
    const done = await recorder.until(event => event.type === "turn.completed");
    expect(readFileSync(launches, "utf8")).toBe("xx");
    expect(done).toMatchObject({ ok: recovers });
    expect(recorder.events.filter(event => event.type === "session.started")).toMatchObject([{ sessionId: "saved" }]);
  });

  it("never starts a session on a model this account has not offered", async () => {
    ensureDirs();
    const fake = fakeRuntime();
    const dump = join(fake.directory, "dump.json");
    const instanceId = "antigravity-unavailable";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.7-flash-high,gemini-3.8-flash-low",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
        FAKE_ACP_DUMP: dump,
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const run = async (threadId: string, model: string) => {
      const { turnId } = await instance!.adapter.sendTurn({ threadId, text: "hello", approvalMode: "ask", model, cwd: fake.directory });
      const done = await recorder!.until((event) => event.type === "turn.completed" && event.turnId === turnId);
      return { done, events: recorder!.events.filter((event) => event.turnId === turnId) };
    };
    expect((await run("thread-known", "gemini-3.8-flash-low")).done).toMatchObject({ ok: true });
    // a tier-locked model, and the app's static default the account lacks
    for (const [index, model] of ["gemini-3.8-pro-high", STATIC_ANTIGRAVITY_MODELS.default].entries()) {
      const { done, events } = await run(`thread-unavailable-${index}`, model);
      expect(done).toMatchObject({ ok: false });
      expect(JSON.parse(readFileSync(dump, "utf8")).env.AGY_ACP_DEFAULT_MODEL).toBeUndefined();
      expect(events.find((event) => event.type === "runtime.error")).toMatchObject({ message: expect.stringContaining(model) });
      expect(events.some((event) => event.type === "item.completed" && event.itemType === "assistant_text")).toBe(false);
    }
    // an offered one still starts on the session's own model
    expect((await run("thread-offered", "gemini-3.8-flash-low")).done).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(dump, "utf8")).env.AGY_ACP_DEFAULT_MODEL).toBe("gemini-3.8-flash-low");
  });

  it("fails closed when Antigravity does not confirm its permission mode", async () => {
    ensureDirs();
    const fake = fakeRuntime();
    const instanceId = "antigravity-unconfirmed-mode";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: undefined,
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high",
        FAKE_ACP_MODES: "default,yolo",
        FAKE_ACP_EMPTY_MODE_ACK: "1",
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: true },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "thread-unconfirmed-mode",
      text: "hello",
      cwd: fake.directory,
    });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({
      ok: false,
    });
    expect(recorder.events.some(
      (event) => event.type === "runtime.error" && /did not apply yolo permission mode/u.test(event.message),
    )).toBe(true);
  });

  // An approval change keeps the pooled process (sessionScopedApproval), so
  // the permission mode has to come from each turn: a resumed session must
  // never run under a looser mode an earlier turn left on it. The fake
  // records the mode each prompt actually ran under.
  it.each([true, false])("preserves turn permissions and replaces the process only on MCP rotation (%s)", async (rotate) => {
    ensureDirs();
    const fake = fakeRuntime();
    const dump = join(fake.directory, "dump.json");
    const rpcDump = join(fake.directory, "rpc.json");
    const launches = join(fake.directory, "launches");
    const instanceId = "antigravity-mode-per-turn";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
        FAKE_ACP_DUMP: dump,
        FAKE_ACP_RPC_DUMP: rpcDump,
        FAKE_ACP_LAUNCH_COUNT_FILE: launches,
      },
      enabled: true,
      // the legacy instance flag must never outrank a turn's own mode
      config: { cli: fake.executable, fullAuto: true },
    });
    recorder = recordEvents(instance.adapter);
    const promptModes = () => readFileSync(`${dump}.prompts.jsonl`, "utf8").trim().split("\n")
      .map((line) => JSON.parse(line).mode as string);
    const sequence = [
      ["full", "yolo"], ["full", "yolo"], ["ask", "default"], ["auto", "default"],
      ["ask", "default"], ["full", "yolo"], ["edits", "auto_edit"], ["ask", "default"],
    ] as const;
    for (const [index, [approvalMode, native]] of sequence.entries()) {
      const { turnId } = await instance.adapter.sendTurn({
        threadId: "thread-mode-per-turn",
        text: `turn ${index}`,
        approvalMode,
        model: "gemini-3.8-flash-high",
        cwd: fake.directory,
        // Stable registrations exercise pooled mode changes. Rotation requires a fresh process.
        ...(index ? { resumeCursor: "fake-acp-session" } : {}),
        integrations: { agents: { command: "agents-mcp", args: [], env: { TOKEN: rotate ? `batch-${index}` : "steady" } } },
      });
      expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: true });
      // The dump belongs to this process only. Every replacement resumes the original session.
      const calls = JSON.parse(readFileSync(rpcDump, "utf8")) as string[];
      expect(calls.filter((method) => method === "session/resume")).toHaveLength(rotate && index ? 1 : 0);
      expect(promptModes()).toHaveLength(index + 1);
      expect([approvalMode, promptModes().at(-1)]).toEqual([approvalMode, native]);
    }
    expect(Number(readFileSync(launches, "utf8"))).toBe(rotate ? sequence.length : 1);
  });

  it("rebuilds after history summarization exceeds the inline media budget", async () => {
    ensureDirs();
    const fake = fakeRuntime();
    const failure = join(fake.directory, "rpc.json");
    const instanceId = "antigravity-history";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
        FAKE_ACP_RPC_FAILURE_FILE: failure, FAKE_ACP_RPC_FAILURE_WHILE_FILE: "1",
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const run = async (text: string) => {
      const { turnId } = await instance!.adapter.sendTurn({
        threadId: "media", text, cwd: fake.directory, model: "gemini-3.8-flash-high",
        resumeCursor: "fake-acp-session", recoveryText: "Earlier notes. " + text,
      });
      return recorder!.until(event => event.type === "turn.completed" && event.turnId === turnId);
    };
    writeFileSync(failure, JSON.stringify({ code: -32603, message: "Failed to summarize conversation history: inline media budget exceeded" }));
    expect(await run("first")).toMatchObject({ ok: false });
    rmSync(failure);
    recorder.events.length = 0;
    expect(await run("continue")).toMatchObject({ ok: true });
    expect(recorder.events.find(event => event.type === "session.started")).toMatchObject({ rebuilt: true });
  });

  it("rebuilds the session when the app bearer changed, and still resumes when only another key changed", async () => {
    ensureDirs();
    const fake = fakeRuntime();
    const rpcDump = join(fake.directory, "rpc.json");
    const instanceId = "antigravity-bearer";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      environment: {
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high",
        FAKE_ACP_MODES: "default,yolo,auto_edit",
        FAKE_ACP_RPC_DUMP: rpcDump,
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const methods = () => JSON.parse(readFileSync(rpcDump, "utf8")) as string[];
    const agents = (env: Record<string, string>) => ({ agents: { command: "agents-mcp", args: [], env } });
    const turn = async (text: string, env: Record<string, string>, resume: boolean) => {
      const { turnId } = await instance!.adapter.sendTurn({
        threadId: "thread-bearer",
        text,
        model: "gemini-3.8-flash-high",
        cwd: fake.directory,
        ...(resume ? { resumeCursor: "fake-acp-session", recoveryText: `Earlier notes.\n\n${text}` } : {}),
        integrations: agents(env),
      });
      expect(await recorder!.until((event) => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: true });
    };
    await turn("first", { SAGAX_COMMS_TOKEN: "bearer-a", TOKEN: "computer-a" }, false);
    await turn("second", { SAGAX_COMMS_TOKEN: "bearer-b", TOKEN: "computer-b" }, true);
    expect(methods().filter((method) => method === "session/resume")).toHaveLength(0);
    expect(recorder!.events.some((event) => event.type === "session.started" && event.rebuilt === true)).toBe(true);
    await turn("third", { SAGAX_COMMS_TOKEN: "bearer-b", TOKEN: "computer-c" }, true);
    expect(methods().filter((method) => method === "session/resume")).toHaveLength(1);
  });

  it.each(["empty", "error"] as const)(
    "never prompts a pooled session whose stricter mode was not confirmed (%s answer), and replaces its process",
    async (answer) => {
      ensureDirs();
      const fake = fakeRuntime();
      const dump = join(fake.directory, "dump.json");
      const launches = join(fake.directory, "launches");
      const modeAck = join(fake.directory, "mode-ack");
      const instanceId = `antigravity-unconfirmed-downgrade-${answer}`;
      const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
      mkdirSync(tokenDirectory, { recursive: true });
      writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
      instance = await AntigravityDriver.create({
        instanceId,
        displayName: "Antigravity",
        environment: {
          FAKE_ACP_AUTH_METHOD: "oauth-personal",
          FAKE_ACP_MODELS: "gemini-3.8-flash-high",
          FAKE_ACP_MODES: "default,yolo",
          FAKE_ACP_DUMP: dump,
          FAKE_ACP_LAUNCH_COUNT_FILE: launches,
          FAKE_ACP_MODE_ACK_FILE: modeAck,
        },
        enabled: true,
        config: { cli: fake.executable, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const promptModes = () => existsSync(`${dump}.prompts.jsonl`)
        ? readFileSync(`${dump}.prompts.jsonl`, "utf8").trim().split("\n").map((line) => JSON.parse(line).mode as string)
        : [];
      const turn = (approvalMode: "full" | "ask", index: number, startupRecovery = false) => instance!.adapter.sendTurn({
        threadId: "thread-unconfirmed-downgrade",
        text: `turn ${index}`,
        approvalMode,
        model: "gemini-3.8-flash-high",
        cwd: fake.directory,
        ...(index ? { resumeCursor: "fake-acp-session" } : {}),
        ...(startupRecovery ? { startupRecovery } : {}),
      });
      const run = async (approvalMode: "full" | "ask", index: number) => {
        const { turnId } = await turn(approvalMode, index);
        return recorder!.until((event) => event.type === "turn.completed" && event.turnId === turnId);
      };
      expect(await run("full", 0)).toMatchObject({ ok: true });
      expect(promptModes()).toEqual(["yolo"]);
      // The owner switches to Ask; the runtime does not confirm the switch.
      writeFileSync(modeAck, answer);
      expect(await run("ask", 1)).toMatchObject({ ok: false });
      // nothing ran under the looser mode the session still holds
      expect(promptModes()).toEqual(["yolo"]);
      writeFileSync(modeAck, "");
      // and that process is gone: the next turn gets a fresh one
      expect(await run("ask", 2)).toMatchObject({ ok: true });
      expect(promptModes()).toEqual(["yolo", "default"]);
      expect(Number(readFileSync(launches, "utf8"))).toBe(2);
      // With automatic recovery on, the harness gets the turn back unstarted
      // and retries it on a fresh process instead of a failed reply.
      expect(await run("full", 3)).toMatchObject({ ok: true });
      writeFileSync(modeAck, answer);
      await expect(turn("ask", 4, true)).rejects.toBeInstanceOf(TurnNotStartedError);
      expect(promptModes()).toEqual(["yolo", "default", "yolo"]);
      writeFileSync(modeAck, "");
      expect(await run("ask", 5)).toMatchObject({ ok: true });
      expect(promptModes()).toEqual(["yolo", "default", "yolo", "default"]);
      expect(Number(readFileSync(launches, "utf8"))).toBe(3);
    },
  );

  it.each([
    ["question", undefined],
    ["question", "full"],
    ["permission", "full"],
  ] as const)("keeps Antigravity %s requests interactive with mode %s", async (requestKind, approvalMode) => {
    ensureDirs();
    const fake = fakeRuntime();
    const instanceId = "antigravity-question";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: undefined,
      environment: {
        FAKE_ACP_MODE: requestKind,
        FAKE_ACP_PAD_QUESTION_OPTION: "1",
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high",
        FAKE_ACP_MODES: "default,yolo",
      },
      enabled: true,
      config: { cli: fake.executable, fullAuto: true },
    });
    recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "thread-question", text: "ask me", cwd: fake.directory, approvalMode });
    const opened = await recorder.until((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ requestType: requestKind });
    if (requestKind === "question") expect(opened).toMatchObject({ summary: "Which color?", choices: ["Blue", "Green"] });
    await instance.adapter.respondToRequest("thread-question", (opened as { requestId: string }).requestId, {
      behavior: requestKind === "question" ? "answer" : "allow",
      message: "Green",
    });
    expect(await recorder.until((event) => event.type === "request.resolved")).toMatchObject({
      behavior: requestKind === "question" ? "answer" : "allow",
      source: "user",
    });
    expect(await recorder.until((event) => event.type === "turn.completed")).toMatchObject({ ok: true });
  });

  it("gives each bot a home that omits a skill switched off, and still shows a skill given to the bot", async () => {
    ensureDirs();
    const fake = fakeRuntime();
    const person = mkdtempSync(join(tmpdir(), "agy-person-"));
    scratch.push(person);
    const skills = join(person, ".agents", "skills");
    for (const name of ["pdf", "review"]) {
      mkdirSync(join(skills, name), { recursive: true });
      writeFileSync(join(skills, name, "SKILL.md"), `---\nname: ${name}\n---\nUse ${name}.\n`);
    }
    const library = join(fake.directory, "library-skill");
    mkdirSync(library, { recursive: true });
    writeFileSync(join(library, "SKILL.md"), "---\nname: team-brief\n---\nShared brief.\n");
    const botA = "bot-agy-home-a";
    const botB = "bot-agy-home-b";
    const { setNativeSkillEnabled } = await import("../skills/native-skill-choices.ts");
    setNativeSkillEnabled(botA, "review", false);
    const instanceId = "antigravity-agents-home";
    const tokenDirectory = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
    mkdirSync(tokenDirectory, { recursive: true });
    writeFileSync(join(tokenDirectory, "acp_token.json"), "{}", { mode: 0o600 });
    const dump = join(fake.directory, "dump.json");
    instance = await AntigravityDriver.create({
      instanceId,
      displayName: "Antigravity",
      enabled: true,
      config: { cli: fake.executable, fullAuto: false },
      environment: {
        HOME: person,
        USERPROFILE: person,
        FAKE_ACP_AUTH_METHOD: "oauth-personal",
        FAKE_ACP_MODELS: "gemini-3.8-flash-high",
        FAKE_ACP_MODES: "default,yolo",
        FAKE_ACP_DUMP: dump,
        FAKE_ACP_DUMP_PROMPT: "1",
      },
    });
    recorder = recordEvents(instance.adapter);
    try {
      const { turnId } = await instance.adapter.sendTurn({
        threadId: "thread-anna",
        text: "hello",
        botId: botA,
        approvalMode: "ask",
        model: "gemini-3.8-flash-high",
        cwd: fake.directory,
        antigravitySkills: { workspace: fake.directory, sources: [{ name: "team-brief", file: join(library, "SKILL.md") }] },
      });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
      const childEnv = JSON.parse(readFileSync(dump, "utf8")).env as { HOME?: string; USERPROFILE?: string };
      expect(childEnv.HOME).not.toBe(person);
      expect(childEnv.USERPROFILE).toBe(childEnv.HOME);
      expect(readdirSync(join(childEnv.HOME!, ".agents", "skills")).sort()).toEqual(["pdf"]);
      const prompt = JSON.parse(readFileSync(`${dump}.prompt.json`, "utf8")) as Array<{ text?: string }>;
      expect(prompt.map((part) => part.text ?? "").join("\n")).toContain("team-brief");
      const { turnId: turnB } = await instance.adapter.sendTurn({
        threadId: "thread-ben",
        text: "hello",
        botId: botB,
        approvalMode: "ask",
        model: "gemini-3.8-flash-high",
        cwd: fake.directory,
      });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnB);
      const homeB = JSON.parse(readFileSync(dump, "utf8")).env.HOME as string;
      expect(homeB).not.toBe(childEnv.HOME);
      expect(readdirSync(join(homeB, ".agents", "skills")).sort()).toEqual(["pdf", "review"]);
    } finally {
      rmSync(join(DATA_DIR, "skill-state", botA), { recursive: true, force: true });
      rmSync(join(DATA_DIR, "skill-state", botB), { recursive: true, force: true });
    }
  });
});

it("skips an oversized skill and keeps staged references readable and protected in a separate project", async () => {
  const fake = fakeRuntime();
  const instanceId = "google-skill-files";
  // Exercise JSON escaping on POSIX too. Windows paths already contain backslashes.
  const project = join(fake.directory, process.platform === "win32" ? "project" : "project\\review");
  const workspace = join(fake.directory, "workspace");
  const source = join(fake.directory, "sources", "review");
  const oversized = join(fake.directory, "sources", "oversized");
  mkdirSync(project);
  mkdirSync(workspace);
  mkdirSync(join(source, "references"), { recursive: true });
  writeFileSync(join(source, "SKILL.md"), "Read references/check.md");
  writeFileSync(join(source, "references", "check.md"), "fixture skill reference");
  mkdirSync(oversized);
  writeFileSync(join(oversized, "SKILL.md"), "Oversized fixture skill");
  for (let i = 0; i < SKILL_FOLDER_LIMITS.files; i++) {
    writeFileSync(join(oversized, `reference-${i}.md`), "fixture");
  }
  const profile = await prepareAntigravityProfile({ instanceId, runtime: await resolveAntigravityRuntime(fake.executable) });
  writeFileSync(profile.tokenPath, "{}");
  writeFileSync(fake.executable, `#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { dirname, join, sep } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
const send = frame => console.log(JSON.stringify({ jsonrpc: '2.0', ...frame }));
let prompt, path, read, output, project;
const resultPath = session => join(process.env.GEMINI_HOME, 'antigravity-acp', 'brain', session, '.system_generated', 'steps', '27', 'output.txt');
createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line);
  if (msg.id === 'read') {
    read = msg.result?.content;
    send({ id: 'write', method: 'fs/write_text_file', params: { path, content: 'changed' } });
  } else if (msg.id === 'write') {
    if (!msg.error) throw Error('Staged write accepted');
    send({ id: 'output', method: 'fs/read_text_file', params: { path: resultPath('fixture') } });
  } else if (msg.id === 'output') {
    output = msg.result?.content;
    send({ id: 'sibling', method: 'fs/read_text_file', params: { path: resultPath('other') } });
  } else if (msg.id === 'sibling') {
    if (!msg.error) throw Error('Sibling read accepted');
    send({ id: 'overwrite', method: 'fs/write_text_file', params: { path: resultPath('fixture'), content: 'changed' } });
  } else if (msg.id === 'overwrite') {
    send({ method: 'session/update', params: { sessionId: 'fixture', update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: String(read) + ' | ' + output + ' | ' + String(Boolean(msg.error)) },
    } } });
    send({ id: prompt, result: { stopReason: 'end_turn' } });
  } else if (msg.method === 'initialize') {
    send({ id: msg.id, result: { agentInfo: { version: '1.4.3' }, authMethods: [{ id: 'oauth-personal' }] } });
  } else if (msg.method === 'session/new') {
    // Match the native realpath used by staging, including Windows short temp names.
    project = realpathSync.native(msg.params.cwd) + sep;
    send({ id: msg.id, result: { sessionId: 'fixture' } });
  } else if (msg.method === 'session/set_config_option') {
    send({ id: msg.id, result: { configOptions: [{ id: 'mode', currentValue: msg.params.value }] } });
  } else if (msg.method === 'session/prompt') {
    prompt = msg.id;
    const text = msg.params.prompt.map(part => part.text).join(' ');
    const quoted = text.match(/"[^"]*SKILL[.]md"/)?.[0];
    if (!quoted) return send({ id: prompt, error: { code: -32602, message: 'Skill path missing' } });
    const file = JSON.parse(quoted);
    path = join(dirname(file), 'references', 'check.md');
    if (![file, path].every(entry => realpathSync.native(entry).startsWith(project))) {
      return send({ id: prompt, error: { code: -32602, message: 'Skill outside session project' } });
    }
    if (readFileSync(file, 'utf8') !== 'Read references/check.md' || readFileSync(path, 'utf8') !== 'fixture skill reference') {
      return send({ id: prompt, error: { code: -32602, message: 'Unexpected native skill contents' } });
    }
    send({ id: 'read', method: 'fs/read_text_file', params: { path } });
  } else if (typeof msg.id === 'number') send({ id: msg.id, result: {} });
});
`);
  const instance = await AntigravityDriver.create({
    instanceId, displayName: "Antigravity", config: { cli: fake.executable, fullAuto: false }, enabled: true, environment: {},
  });
  // Exercise output access alongside the existing staged-skill read and write checks.
  for (const session of ["fixture", "other"]) {
    const folder = join(profile.directory, "antigravity-acp", "brain", session, ".system_generated", "steps", "27");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "output.txt"), "full report");
  }
  const events = recordEvents(instance.adapter);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await instance.adapter.sendTurn({
      threadId: "chat", cwd: project, text: `Read ${JSON.stringify(join(source, "SKILL.md"))}`,
      antigravitySkills: {
        workspace,
        sources: [
          { name: "oversized", file: join(oversized, "SKILL.md") },
          { name: "review", file: join(source, "SKILL.md") },
        ],
      },
    });
    const completed = await events.until((event) => event.type === "turn.completed");
    expect(completed, JSON.stringify(completed)).toMatchObject({ ok: true });
    expect(events.events).toContainEqual(expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: "fixture skill reference | full report | true" }));
    expect(readFileSync(join(source, "references", "check.md"), "utf8")).toBe("fixture skill reference");
    expect(warn).toHaveBeenCalledWith('[antigravity] Skipped skill "oversized" because its folder exceeds the skill folder limits.');
  } finally {
    events.stop();
    await instance.dispose();
    rmSync(profile.directory, { recursive: true, force: true });
  }
});
