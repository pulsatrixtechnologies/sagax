import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { isOwnerOnlyProtected } from "./owner-only-acl.ts";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonValue } from "./schema.ts";

import { cacheUntilConfigChanges,
  claudeUserMcpEnabled,
  foldGrokVoiceKeyPatch,
  changedInstanceIds,
  customMcpServers,
  warnReservedMcpServers,
  driverKeyBacked,
  engineLaunches,
  DATA_DIR,
  dropRetiredOrganizationKeys,
  ensureDirs,
  instanceConfigs,
  isValidSshAlias,
  loadBrowserProfileIdAliases,
  loadConfig,
  localVmIdleTimeoutMinutes,
  localVmMaxInstances,
  localVmMode,
  localVmResources,
  parseConfigPatch,
  parseStoredConfig,
  persistableInstanceConfigs,
  roomTurnTimeoutMinutes,
  mcpCallTimeoutMinutes,
  maxConcurrentBotThreads,
  threadEventLogMaxBytes,
  threadEventLogRetentionDays,
  showToolCallsEnabled,
  newRoutinesPaused,
  routinesInConversationEnabled,
  templatesEnabled, vpsComputerEnabled, boatComputerEnabled, decisionModelEnabled, dataWindowEnabled, routineGroupSettingsEnabled,
  stripLegacyComposioConfig,
  saveConfig,
  skillAuthoringEnabled,
  sharedComputersEnabled,
  builtInBrowserEnabled,
  browserProfilePartitionId,
  browserProfilePartitionTarget,
  browserProfileReplacementConflict,
  browserProfileRoutingConflict,
  stripControlPlaneEnv,
  stripWorkspaceCredentialEnv,
  syncCredentialEnv,
  vpsSshAlias,
  browserEngineAttachCdpUrl,
  withInstanceCli,
  WORKSPACE_CREDENTIAL_ENV,
  PROVIDER_CREDENTIAL_ENV,
  liveSettingsFor,
  liveCallKey,
  LIVE_IDLE_MINUTES_DEFAULT,
  mergeOpenCodeProviderKeys,
  openCodeProviderKeys,
  OPENCODE_PROVIDER_KEY_LIMIT,
  type AppConfig,
} from "./config.ts";
import { describeVoice } from "./tts/index.ts";

/** The engines a settings save would replace: `patch` applied over `cfg`. */
const reloaded = (patch: object, cfg: AppConfig = {}) =>
  changedInstanceIds(engineLaunches(instanceConfigs(cfg), {}), engineLaunches(instanceConfigs({ ...cfg, ...patch } as AppConfig), {}));

describe("configuration boundaries", () => {
  it("requires an explicit backup to opt into automatic recovery without reloading engines", () => {
    expect(parseStoredConfig({}).automaticRecovery).toBeUndefined();
    expect(parseConfigPatch({ automaticRecovery: { enabled: false } })).toEqual({ automaticRecovery: { enabled: false } });
    const automaticRecovery = { enabled: true, backup: { instanceId: "codex", model: "backup", effort: "high" } };
    expect(parseStoredConfig({ automaticRecovery }).automaticRecovery).toEqual(automaticRecovery);
    expect(parseConfigPatch({ automaticRecovery }).automaticRecovery).toEqual(automaticRecovery);
    expect(reloaded({ automaticRecovery })).toEqual([]);
    const invalidSettings: JsonValue[] = [{ enabled: true }, { backup: { instanceId: "codex", model: "m" } },
      { enabled: "true" }, { enabled: true, backup: { instanceId: "", model: "m" } },
      { enabled: true, backup: { instanceId: "codex", model: "m", effort: "high", variant: "v" } },
      { enabled: false, maxRetries: 2 }];
    for (const invalid of invalidSettings) {
      expect(() => parseConfigPatch({ automaticRecovery: invalid })).toThrow("automaticRecovery");
    }
  });
  it("accepts shared user context, including clearing, without reloading providers", () => {
    const profile = { aboutMe: "I prefer short answers.\nMy time zone is Europe/Berlin." };
    expect(parseConfigPatch({ profile })).toEqual({ profile });
    expect(parseStoredConfig({ profile })).toEqual({ profile });
    expect(parseConfigPatch({ profile: { aboutMe: "" } })).toEqual({ profile: { aboutMe: "" } });
    expect(reloaded({ profile })).toEqual([]);
    expect(() => parseConfigPatch({ profile: { aboutMe: "x".repeat(24_001) } })).toThrow();
  });
  it("validates context budgets and keeps changes independent of provider reload", () => {
    const context = { autoCompact: false, compactAt: 0.7, rebuildBytes: 32_000 };
    expect(parseStoredConfig({ context })).toEqual({ context });
    expect(parseConfigPatch({ context })).toEqual({ context });
    expect(reloaded({ context })).toEqual([]);
    for (const value of [0, -1, "10", null, Infinity]) {
      expect(() => parseConfigPatch({ context: { compactAt: value } })).toThrow();
    }
    for (const value of [512, 1_024.1, 1_000_001]) {
      expect(() => parseConfigPatch({ context: { rebuildBytes: value } })).toThrow();
    }
    // The per-bot debugging switch: a list of bot ids, never shown in the app.
    expect(parseConfigPatch({ context: { autoCompactOffBots: ["bot-1"] } })).toEqual({ context: { autoCompactOffBots: ["bot-1"] } });
    for (const value of ["bot-1", [""], [1], null]) {
      expect(() => parseConfigPatch({ context: { autoCompactOffBots: value } })).toThrow();
    }
  });
  it("keeps Fish Audio and ElevenLabs voice credentials separate", () => {
    const parsed = parseConfigPatch({
      tts: { provider: "fish", key: "eleven-key", fishKey: "fish-key", voice: "fish-voice" },
    });
    expect(parsed.tts).toEqual({
      provider: "fish",
      key: "eleven-key",
      fishKey: "fish-key",
      voice: "fish-voice",
    });
    expect(() => parseConfigPatch({ tts: { provider: "unknown" } })).toThrow("provider");
  });

  // 2026-10-14: Grok voice runs on the xAI key. A Grok voice key sent by an
  // older client fills the xAI key only while none is saved.
  it("folds a Grok voice key from a save into the xAI key when none is saved", () => {
    const patch = parseConfigPatch({ tts: { provider: "xai", xaiKey: " voice-key ", key: "eleven-key" } });
    expect(foldGrokVoiceKeyPatch(patch, undefined)).toBe("moved");
    expect(patch).toEqual({ tts: { provider: "xai", key: "eleven-key" }, xai: { key: "voice-key" } });
  });

  it("keeps the saved xAI key and drops the duplicate from a save", () => {
    const patch = parseConfigPatch({ tts: { xaiKey: "voice-key" } });
    expect(foldGrokVoiceKeyPatch(patch, "bot-key")).toBe("dropped");
    expect(patch).toEqual({});
    const both = parseConfigPatch({ xai: { key: "new-bot" }, tts: { xaiKey: "voice-key" } });
    expect(foldGrokVoiceKeyPatch(both, undefined)).toBe("dropped");
    expect(both).toEqual({ xai: { key: "new-bot" } });
    // Clearing the old voice key never clears the xAI key.
    const cleared = parseConfigPatch({ tts: { xaiKey: "" } });
    expect(foldGrokVoiceKeyPatch(cleared, "bot-key")).toBeNull();
    expect(cleared).toEqual({});
    // A server whose model providers are hosted never takes a key this way.
    const hosted = parseConfigPatch({ tts: { xaiKey: "voice-key" } });
    expect(foldGrokVoiceKeyPatch(hosted, undefined, { allowMove: false })).toBe("dropped");
    expect(hosted).toEqual({});
  });

  it("accepts only known Fish Audio speech models", () => {
    for (const fishModel of ["s2.1-pro", "s2.1-pro-free", "s3-pro-free"]) {
      expect(parseConfigPatch({ tts: { fishModel } }).tts).toEqual({ fishModel });
    }
    expect(() => parseConfigPatch({ tts: { fishModel: "s1" } })).toThrow("fishModel");
  });

  it("defaults to three parallel threads and validates a configurable maximum of sixteen", () => {
    expect(maxConcurrentBotThreads({})).toBe(3);
    expect(parseStoredConfig({ threads: { maxConcurrentPerBot: 16 } })).toEqual({ threads: { maxConcurrentPerBot: 16 } });
    expect(maxConcurrentBotThreads(parseConfigPatch({ threads: { maxConcurrentPerBot: 1 } }))).toBe(1);
    for (const value of [0, -1, 17, 1.5, "10", null]) {
      expect(() => parseConfigPatch({ threads: { maxConcurrentPerBot: value } })).toThrow("threads.maxConcurrentPerBot");
    }
  });

  it("caps per-thread event logs only when a size is configured", () => {
    expect(threadEventLogMaxBytes({})).toBeNull();
    expect(threadEventLogMaxBytes({ threads: { maxConcurrentPerBot: 3 } })).toBeNull();
    const parsed = parseStoredConfig({ threads: { maxConcurrentPerBot: 3, eventLogMaxBytes: 50 * 1024 * 1024 } });
    expect(threadEventLogMaxBytes(parsed)).toBe(50 * 1024 * 1024);
    // the knob patches on its own and null is the explicit clear marker
    expect(parseConfigPatch({ threads: { eventLogMaxBytes: 50 * 1024 * 1024 } })).toEqual({ threads: { eventLogMaxBytes: 50 * 1024 * 1024 } });
    expect(parseConfigPatch({ threads: { eventLogMaxBytes: null } })).toEqual({ threads: { eventLogMaxBytes: null } });
    for (const value of [0, -1, 256 * 1024 - 1, 1.5, "1000"]) {
      expect(() => parseConfigPatch({ threads: { maxConcurrentPerBot: 3, eventLogMaxBytes: value } })).toThrow("threads.eventLogMaxBytes");
    }
  });

  it("keeps thread event logs forever unless a retention window is configured", () => {
    expect(threadEventLogRetentionDays({})).toBeNull();
    expect(threadEventLogRetentionDays(parseStoredConfig({ threads: { maxConcurrentPerBot: 2 } }))).toBeNull();
    const configured = parseStoredConfig({ threads: { maxConcurrentPerBot: 2, eventLogRetentionDays: 30 } });
    expect(threadEventLogRetentionDays(configured)).toBe(30);
    // the knob patches on its own and null is the explicit clear marker
    expect(parseConfigPatch({ threads: { eventLogRetentionDays: 30 } })).toEqual({ threads: { eventLogRetentionDays: 30 } });
    expect(parseConfigPatch({ threads: { eventLogRetentionDays: null } })).toEqual({ threads: { eventLogRetentionDays: null } });
    for (const value of [0, -1, 1.5, "30", 3660]) {
      expect(() => parseConfigPatch({ threads: { maxConcurrentPerBot: 2, eventLogRetentionDays: value } })).toThrow("threads.eventLogRetentionDays");
    }
  });

  it("keeps avatar providers and credentials separate, normalizing a router endpoint", () => {
    const parsed = parseConfigPatch({ imageGen: {
      provider: "custom", key: "openai-kept", customApiKey: "router-only",
      customUrl: "http://127.0.0.1:4000/v1/", customModel: " local/image ",
    } });
    expect(parsed.imageGen).toEqual({ provider: "custom", key: "openai-kept", customApiKey: "router-only", customUrl: "http://127.0.0.1:4000/v1", customModel: "local/image" });
    expect(parseStoredConfig({ imageGen: { key: "legacy" } }).imageGen).toEqual({ key: "legacy" });
    expect(() => parseConfigPatch({ imageGen: { provider: "unknown" } })).toThrow("provider");
    expect(() => parseConfigPatch({ imageGen: { customUrl: "https://user:secret@router.example/v1" } })).toThrow("customUrl");
    const childEnv = { SAGAX_CUSTOM_IMAGE_KEY: "must-not-reach-bot" };
    stripWorkspaceCredentialEnv(childEnv);
    expect(childEnv).not.toHaveProperty("SAGAX_CUSTOM_IMAGE_KEY");
  });
  it("persists a custom domain but excludes it from generic config patches", () => {
    expect(parseStoredConfig({ customDomain: "https://bots.example.com" })).toEqual({ customDomain: "https://bots.example.com" });
    expect(parseConfigPatch({ customDomain: "https://unverified.example.com", language: "en" })).toEqual({ language: "en" });
    expect(parseStoredConfig({ customDomain: "" })).toEqual({ customDomain: "" });
  });
  it("keeps supported stored settings and drops unrelated top-level data", () => {
    expect(
      parseStoredConfig({
        profile: { name: "Ada", email: "ada@example.com" },
        instances: { claude: { driver: "claudeAgent", config: { cli: "/opt/claude" } } },
        unrelated: { secret: "not part of the config contract" },
      }),
    ).toEqual({
      profile: { name: "Ada", email: "ada@example.com" },
      instances: { claude: { driver: "claudeAgent", config: { cli: "/opt/claude" } } },
    });
  });

  it("loads a config that still has the removed cloud-overflow and idle-release keys, and drops them", () => {
    const stored = {
      language: "en",
      features: { browser: true, computerClaimIdleRelease: true, cloudOverflow: true },
      cloudOverflow: { perSecondCostUsd: 0.0004, idleStopMs: 300_000, allowlistedThreads: ["t1"] },
    };
    expect(parseStoredConfig(stored)).toEqual({ language: "en", features: { browser: true } });
    expect(parseConfigPatch(stored)).toEqual({ language: "en", features: { browser: true } });
  });

  it("rejects malformed stored instances and API patches", () => {
    expect(() => parseStoredConfig({ instances: { claude: { driver: 42 } } })).toThrow("instances.claude.driver");
    expect(() => parseStoredConfig({ browserProfiles: [{ id: "../evil", name: "Unsafe" }] })).toThrow(
      "browserProfiles.0.id",
    );
    expect(() => parseConfigPatch({ opencodeGo: { apiKey: 42 } })).toThrow("opencodeGo.apiKey");
    expect(() => parseConfigPatch({ profile: [] })).toThrow("profile");
  });

  it("accepts and normalizes a default model selection", () => {
    const input = { defaultModelSelection: { instanceId: " codex ", model: " chosen-model ", effort: "high" } };
    const expected = { defaultModelSelection: { instanceId: "codex", model: "chosen-model", effort: "high" } };
    expect(parseStoredConfig(input)).toEqual(expected);
    expect(parseConfigPatch(input)).toEqual(expected);
  });

  it("folds a legacy new-bot effort into the template and drops the old key", () => {
    const template = {
      profile: { modelSelection: { instanceId: "claude", model: "opus" } },
      memory: {},
      skills: [],
      routines: [],
    };
    expect(parseStoredConfig({ newBots: { effort: "medium" }, newBotDefaults: template })).toEqual({
      newBotDefaults: {
        ...template,
        profile: { modelSelection: { instanceId: "claude", model: "opus", effort: "medium" } },
      },
    });
    expect(parseStoredConfig({
      newBots: { effort: "low" },
      newBotDefaults: {
        ...template,
        profile: { modelSelection: { instanceId: "claude", model: "opus", effort: "high" } },
      },
    }).newBotDefaults?.profile.modelSelection).toEqual({ instanceId: "claude", model: "opus", effort: "high" });
    expect(parseStoredConfig({
      newBots: { effort: "medium" },
      defaultModelSelection: { instanceId: "claude", model: "opus" },
    })).toEqual({
      defaultModelSelection: { instanceId: "claude", model: "opus", effort: "medium" },
      newBotDefaults: {
        profile: { modelSelection: { instanceId: "claude", model: "opus", effort: "medium" } },
        memory: {},
        skills: [],
        routines: [],
      },
    });
    expect(parseStoredConfig({ newBots: { effort: "medium" } })).toEqual({});
    expect(parseStoredConfig({ newBots: { effort: "turbo" } })).toEqual({});
    expect(parseConfigPatch({ newBots: { effort: "medium" } })).toEqual({});
  });

  it("round-trips an opaque model variant without converting omission to none", () => {
    const defaultModelSelection = { instanceId: "opencodeGo", model: "provider/model", variant: "minimal" };
    expect(parseConfigPatch({ defaultModelSelection })).toEqual({ defaultModelSelection });
    expect(parseStoredConfig({ defaultModelSelection })).toEqual({ defaultModelSelection });
    expect(parseConfigPatch({ defaultModelSelection: { instanceId: "opencodeGo", model: "provider/model" } }))
      .toEqual({ defaultModelSelection: { instanceId: "opencodeGo", model: "provider/model" } });
  });

  it.each<JsonValue>([
    null,
    "codex/model",
    {},
    { instanceId: "codex" },
    { instanceId: "", model: "model" },
    { instanceId: "codex", model: "   " },
    { instanceId: "codex", model: 42 },
    { instanceId: "codex", model: "model", effort: "turbo" },
    { instanceId: "opencodeGo", model: "model", variant: "" },
    { instanceId: "opencodeGo", model: "model", variant: " low " },
    { instanceId: "opencodeGo", model: "model", variant: "low", effort: "high" },
  ])("rejects an invalid default model selection: %j", (defaultModelSelection) => {
    expect(() => parseStoredConfig({ defaultModelSelection })).toThrow("defaultModelSelection");
    expect(() => parseConfigPatch({ defaultModelSelection })).toThrow("defaultModelSelection");
  });


  it("canonicalizes legacy browser profile ids without dropping other stored settings", () => {
    expect(parseStoredConfig({
      profile: { name: "Ada", email: "ada@example.com" },
      rooms: { turnTimeoutMinutes: 20 },
      features: { browser: true },
      browserProfiles: [
        { id: "Work", name: " Work " },
        { id: "Work", name: "Second workspace" },
      ],
      instances: { claude: { driver: "claudeAgent", config: { cli: "/opt/claude" } } },
    })).toEqual({
      profile: { name: "Ada", email: "ada@example.com" },
      rooms: { turnTimeoutMinutes: 20 },
      features: { browser: true },
      browserProfiles: [
        { id: "work", name: "Work", partitionId: "Work" },
        { id: "work-2", name: "Second workspace" },
      ],
      instances: { claude: { driver: "claudeAgent", config: { cli: "/opt/claude" } } },
    });
  });

  it("preserves an unambiguous uppercase profile's exact durable partition", () => {
    const config = parseStoredConfig({
      browserProfiles: [{ id: "ClientA", name: "Client A" }],
    });
    expect(config.browserProfiles).toEqual([
      { id: "clienta", name: "Client A", partitionId: "ClientA" },
    ]);
    expect(browserProfilePartitionId(config.browserProfiles![0]!)).toBe("ClientA");
    expect(browserProfilePartitionTarget(config, "clienta")).toEqual({
      profileId: "clienta",
      partitionId: "ClientA",
    });
  });

  it("isolates case-colliding legacy profiles instead of sharing an account", () => {
    const config = parseStoredConfig({
      browserProfiles: [
        { id: "Work", name: "Uppercase" },
        { id: "work", name: "Canonical" },
      ],
    });
    expect(config.browserProfiles).toEqual([
      { id: "work-2", name: "Uppercase" },
      { id: "work", name: "Canonical" },
    ]);
    const partitions = config.browserProfiles!.map(browserProfilePartitionId);
    expect(new Set(partitions.map((id) => id.toLowerCase())).size).toBe(partitions.length);
  });

  it("reserves explicit suffix ids while isolating a case collision", () => {
    const config = parseStoredConfig({
      browserProfiles: [
        { id: "Work", name: "Uppercase" },
        { id: "work", name: "Canonical" },
        { id: "work-2", name: "Explicit suffix" },
      ],
    });
    expect(config.browserProfiles).toEqual([
      { id: "work-3", name: "Uppercase" },
      { id: "work", name: "Canonical" },
      { id: "work-2", name: "Explicit suffix" },
    ]);
    const partitions = config.browserProfiles!.map(browserProfilePartitionId);
    expect(new Set(partitions.map((id) => id.toLowerCase())).size).toBe(3);
  });

  it("round-trips migrated partition aliases idempotently", () => {
    const once = parseStoredConfig({
      browserProfiles: [
        { id: "ClientA", name: "Client A" },
        { id: "Personal", name: "Personal" },
      ],
    });
    expect(parseStoredConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("keeps explicit suffix partitions owned by their own canonical profile", () => {
    const once = parseStoredConfig({
      browserProfiles: [
        { id: "Foo", name: "Case collision" },
        { id: "FOO-2", name: "Explicit suffix" },
        { id: "foo", name: "Canonical" },
      ],
    });
    expect(once.browserProfiles).toEqual([
      { id: "foo-3", name: "Case collision" },
      { id: "foo-2", name: "Explicit suffix", partitionId: "FOO-2" },
      { id: "foo", name: "Canonical" },
    ]);
    const profiles = once.browserProfiles!;
    for (const [index, profile] of profiles.entries()) {
      const partition = browserProfilePartitionId(profile).toLowerCase();
      expect(
        profiles.some((candidate, candidateIndex) => candidateIndex !== index && candidate.id === partition),
      ).toBe(false);
    }
    expect(parseStoredConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("keeps legacy Guest isolated from an explicit Guest-2 profile", () => {
    const once = parseStoredConfig({
      browserProfiles: [
        { id: "Guest", name: "Legacy guest account" },
        { id: "Guest-2", name: "Explicit guest suffix" },
      ],
    });
    expect(once.browserProfiles).toEqual([
      { id: "guest-3", name: "Legacy guest account", partitionId: "Guest" },
      { id: "guest-2", name: "Explicit guest suffix", partitionId: "Guest-2" },
    ]);
    expect(parseStoredConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("repairs a prior cross-mapped partition without moving either exact legacy account", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, JSON.stringify({
      browserProfiles: [
        { id: "foo-2", name: "First", partitionId: "foo-2-2" },
        { id: "foo-2-2", name: "Second", partitionId: "FOO-2" },
        { id: "foo", name: "Canonical" },
      ],
    }));
    try {
      const once = loadConfig();
      expect(once.browserProfiles).toEqual([
        { id: "foo-2-3", name: "First", partitionId: "foo-2-2" },
        { id: "foo-2-2-2", name: "Second", partitionId: "FOO-2" },
        { id: "foo", name: "Canonical" },
      ]);
      const aliases = loadBrowserProfileIdAliases();
      const first = browserProfilePartitionTarget(once, aliases.get("foo-2")!);
      const second = browserProfilePartitionTarget(once, aliases.get("foo-2-2")!);
      expect(first).toEqual({ profileId: "foo-2-3", partitionId: "foo-2-2" });
      expect(second).toEqual({ profileId: "foo-2-2-2", partitionId: "FOO-2" });
      // config.json may not have been rewritten when bots.json is. A second
      // hydration of the same raw config must leave migrated references fixed
      // instead of toggling them through the old cross-map again.
      expect(aliases.get(first!.profileId) ?? first!.profileId).toBe(first!.profileId);
      expect(aliases.get(second!.profileId) ?? second!.profileId).toBe(second!.profileId);
      expect(parseStoredConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("keeps chained partition aliases fixed across repeated raw-config hydration", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, JSON.stringify({
      browserProfiles: [
        { id: "foo", name: "First", partitionId: "Bar" },
        { id: "bar", name: "Second", partitionId: "Baz" },
      ],
    }));
    try {
      const once = loadConfig();
      expect(once.browserProfiles).toEqual([
        { id: "foo", name: "First", partitionId: "Bar" },
        { id: "bar-2", name: "Second", partitionId: "Baz" },
      ]);
      const aliases = loadBrowserProfileIdAliases();
      const hydrate = (id: string) => aliases.get(id) ?? id;
      expect(hydrate("foo")).toBe("foo");
      expect(hydrate(hydrate("foo"))).toBe("foo");
      expect(hydrate("bar")).toBe("bar-2");
      expect(hydrate(hydrate("bar"))).toBe("bar-2");

      const first = browserProfilePartitionTarget(once, hydrate("foo"));
      const second = browserProfilePartitionTarget(once, hydrate("bar"));
      expect(first).toEqual({ profileId: "foo", partitionId: "Bar" });
      expect(second).toEqual({ profileId: "bar-2", partitionId: "Baz" });
      expect(parseStoredConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("blocks a new logical id from claiming another profile's retained partition", () => {
    const profiles = [
      { id: "client-repaired", name: "Existing", partitionId: "Client" },
      { id: "client", name: "New account" },
    ];
    expect(browserProfileRoutingConflict(profiles)).toMatch(/already used by another durable session/i);
  });

  it("blocks same-write reuse of a legacy partition that is being erased", () => {
    expect(browserProfileReplacementConflict(
      [{ id: "legacy-client", name: "Legacy", partitionId: "Client" }],
      [{ id: "client", name: "New account" }],
    )).toMatch(/delete it first, then add/i);
  });

  it("truncates 40-character collision suffixes without stealing an explicit id", () => {
    const base = "a".repeat(40);
    const explicitSuffix = `${"a".repeat(38)}-2`;
    const once = parseStoredConfig({
      browserProfiles: [
        { id: base.toUpperCase(), name: "Case collision" },
        { id: explicitSuffix.toUpperCase(), name: "Explicit suffix" },
        { id: base, name: "Canonical" },
      ],
    });
    expect(once.browserProfiles).toEqual([
      { id: `${"a".repeat(38)}-3`, name: "Case collision" },
      { id: explicitSuffix, name: "Explicit suffix", partitionId: explicitSuffix.toUpperCase() },
      { id: base, name: "Canonical" },
    ]);
    expect(once.browserProfiles!.every((profile) => profile.id.length <= 40)).toBe(true);
    expect(parseStoredConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("accepts only a simple VPS SSH config alias and exposes no credentials", () => {
    expect(isValidSshAlias("production-vps")).toBe(true);
    expect(isValidSshAlias("prod; reboot")).toBe(false);
    expect(() => parseConfigPatch({ vps: { sshAlias: "prod; reboot" } })).toThrow("vps.sshAlias");
    expect(parseConfigPatch({ vps: { sshAlias: "production-vps" } })).toEqual({
      vps: { sshAlias: "production-vps" },
    });
    expect(vpsSshAlias({ vps: { sshAlias: "production-vps" } })).toBe("production-vps");
    expect(vpsSshAlias({ vps: { sshAlias: "-bad" } })).toBeNull();
  });

  it("validates browserEngine.attachCdpUrl as a bare CDP port or an http(s)/ws(s) URL, and forwards it only when configured", () => {
    // Unset: behaves exactly as before the field existed.
    expect(parseStoredConfig({})).toEqual({});
    expect(browserEngineAttachCdpUrl({})).toBeNull();
    // Valid forms round-trip through both the stored-file and PATCH schemas.
    for (const value of ["9333", "1", "65535", "http://127.0.0.1:9333", "https://cdp.internal:9333/", "ws://127.0.0.1:9333/devtools/browser/abc"]) {
      expect(parseStoredConfig({ browserEngine: { attachCdpUrl: value } })).toEqual({ browserEngine: { attachCdpUrl: value } });
      expect(parseConfigPatch({ browserEngine: { attachCdpUrl: value } })).toEqual({ browserEngine: { attachCdpUrl: value } });
      expect(browserEngineAttachCdpUrl({ browserEngine: { attachCdpUrl: value } })).toBe(value);
    }
    // Invalid values are rejected with a clear, field-named error rather than silently ignored.
    for (const value of ["0", "70000", "not-a-url", "ftp://127.0.0.1:9333", "javascript:alert(1)"]) {
      expect(() => parseConfigPatch({ browserEngine: { attachCdpUrl: value } })).toThrow("browserEngine.attachCdpUrl");
    }
    // An empty string clears the setting (same convention as tts.baseUrl, vps.sshAlias).
    expect(parseConfigPatch({ browserEngine: { attachCdpUrl: "" } })).toEqual({ browserEngine: { attachCdpUrl: "" } });
    expect(browserEngineAttachCdpUrl({ browserEngine: { attachCdpUrl: "" } })).toBeNull();
  });

  it("takes browserEngine.idleTimeoutMinutes as whole minutes up to the engine's own hour", () => {
    for (const value of [1, 10, 60]) {
      expect(parseStoredConfig({ browserEngine: { idleTimeoutMinutes: value } })).toEqual({ browserEngine: { idleTimeoutMinutes: value } });
      expect(parseConfigPatch({ browserEngine: { idleTimeoutMinutes: value } })).toEqual({ browserEngine: { idleTimeoutMinutes: value } });
    }
    for (const value of [0, 61, 2.5, -1, "10"]) expect(() => parseConfigPatch({ browserEngine: { idleTimeoutMinutes: value } })).toThrow();
    expect(parseConfigPatch({ browserEngine: { attachCdpUrl: "9333", idleTimeoutMinutes: 5 } })).toEqual({ browserEngine: { attachCdpUrl: "9333", idleTimeoutMinutes: 5 } });
  });

  it("accepts a persisted global room turn timeout and supplies the legacy default", () => {
    expect(parseStoredConfig({ rooms: { turnTimeoutMinutes: 20 } })).toEqual({
      rooms: { turnTimeoutMinutes: 20 },
    });
    expect(roomTurnTimeoutMinutes({ rooms: { turnTimeoutMinutes: 20 } })).toBe(20);
    expect(roomTurnTimeoutMinutes({})).toBe(5);
  });

  it.each([0, 1.5, 1441, "20", null])(
    "rejects an invalid room turn timeout: %j",
    (turnTimeoutMinutes) => {
      expect(() => parseConfigPatch({ rooms: { turnTimeoutMinutes } })).toThrow(
        "rooms.turnTimeoutMinutes",
      );
    },
  );

  it("accepts a persisted MCP call timeout and supplies the legacy default", () => {
    expect(parseStoredConfig({ mcp: { callTimeoutMinutes: 30 } })).toEqual({
      mcp: { callTimeoutMinutes: 30 },
    });
    expect(mcpCallTimeoutMinutes({ mcp: { callTimeoutMinutes: 30 } })).toBe(30);
    expect(mcpCallTimeoutMinutes({})).toBe(10);
  });

  it.each([0, 0.5, 61, 1440, "20", null])(
    "rejects an invalid MCP call timeout: %j",
    (callTimeoutMinutes) => {
      expect(() => parseConfigPatch({ mcp: { callTimeoutMinutes } })).toThrow(
        "mcp.callTimeoutMinutes",
      );
    },
  );

  it("rejects unknown keys under the mcp config section", () => {
    expect(() => parseConfigPatch({ mcp: { callTimeoutMinutes: 10, surprise: 1 } })).toThrow("mcp");
  });

  it("preserves shared Local VM behavior by default and accepts bounded per-bot mode", () => {
    expect(localVmMode({})).toBe("shared");
    expect(localVmMaxInstances({})).toBe(2);
    expect(parseConfigPatch({ localVm: { mode: "per-bot", maxInstances: 4 } })).toEqual({
      localVm: { mode: "per-bot", maxInstances: 4 },
    });
    expect(parseConfigPatch({ localVm: { maxInstances: 5 } })).toEqual({
      localVm: { maxInstances: 5 },
    });
    expect(parseConfigPatch({ localVm: { mode: "per-bot", maxInstances: 8 } })).toEqual({
      localVm: { mode: "per-bot", maxInstances: 8 },
    });
    expect(localVmMode({ localVm: { mode: "per-bot" } })).toBe("per-bot");
    expect(localVmMaxInstances({ localVm: { maxInstances: 3 } })).toBe(3);
  });

  it("accepts pool mode with the same bounded seat count", () => {
    expect(parseConfigPatch({ localVm: { mode: "pool", maxInstances: 4 } })).toEqual({
      localVm: { mode: "pool", maxInstances: 4 },
    });
    expect(localVmMode({ localVm: { mode: "pool" } })).toBe("pool");
    // The default must stay shared: pool ships config-gated (ADR-2).
    expect(localVmMode({})).toBe("shared");
  });

  it("keeps skill authoring on by default with an explicit opt-out, and the browser off by default", () => {
    expect(skillAuthoringEnabled({})).toBe(true);
    expect(skillAuthoringEnabled({ features: {} })).toBe(true);
    expect(skillAuthoringEnabled({ features: { skillAuthoring: true } })).toBe(true);
    expect(parseConfigPatch({ features: { skillAuthoring: false } })).toEqual({
      features: { skillAuthoring: false },
    });
    expect(skillAuthoringEnabled({ features: { skillAuthoring: false } })).toBe(false);
    // the pre-rename flag is dropped as a no-op rather than rejected, so a
    // stale client's PATCH cannot fail the request or re-enable anything
    expect(parseConfigPatch({ features: { skillRecorder: true } })).toEqual({ features: {} });
    // the built-in browser is an independent explicit opt-in
    expect(builtInBrowserEnabled({})).toBe(false);
    expect(builtInBrowserEnabled({ features: { skillAuthoring: true } })).toBe(false);
    expect(parseConfigPatch({ features: { browser: false } })).toEqual({ features: { browser: false } });
    expect(builtInBrowserEnabled({ features: { browser: false } })).toBe(false);
    expect(builtInBrowserEnabled({ features: { browser: true } })).toBe(true);
    // named browser profiles: the list is the unit, ids are partition-safe
    expect(parseConfigPatch({ browserProfiles: [{ id: "work", name: " Work " }] })).toEqual({
      browserProfiles: [{ id: "work", name: "Work" }],
    });
    expect(() => parseConfigPatch({ browserProfiles: [{ id: "../evil", name: "x" }] })).toThrow(/browserProfiles.*id/i);
    expect(() => parseConfigPatch({ browserProfiles: [{ id: "Work", name: "Work" }] })).toThrow(/browserProfiles.*id/i);
    expect(() => parseConfigPatch({
      browserProfiles: [{ id: "work", name: "Work", partitionId: "OtherAccount" }],
    })).toThrow(/browserProfiles/i);
    expect(() => parseConfigPatch({ browserProfiles: [{ id: "ok", name: "" }] })).toThrow(/browserProfiles.*name/i);
    expect(() => parseConfigPatch({
      browserProfiles: [{ id: "work", name: "Work" }, { id: "work", name: "Work again" }],
    })).toThrow(/browserProfiles.*id.*duplicated/i);
    expect(() => parseConfigPatch({ features: { skillAuthoring: "yes" } })).toThrow(
      "features.skillAuthoring",
    );
  });

  it("keeps computer sharing off unless config.json explicitly turns it on", () => {
    // A maintainer-only escape hatch, not a Settings toggle: missing, empty
    // and explicit-false all mean off, and only a literal true opts in.
    expect(sharedComputersEnabled({})).toBe(false);
    expect(sharedComputersEnabled({ features: {} })).toBe(false);
    expect(sharedComputersEnabled({ features: { skillAuthoring: true } })).toBe(false);
    expect(sharedComputersEnabled({ features: { sharedComputers: false } })).toBe(false);
    expect(sharedComputersEnabled({ features: { sharedComputers: true } })).toBe(true);
    expect(parseConfigPatch({ features: { sharedComputers: true } })).toEqual({
      features: { sharedComputers: true },
    });
    expect(() => parseConfigPatch({ features: { sharedComputers: "yes" } })).toThrow(
      "features.sharedComputers",
    );
  });

  it("keeps routine runs in a hidden thread unless the conversation option is on", () => {
    expect(routinesInConversationEnabled({})).toBe(false);
    expect(parseConfigPatch({ features: { routinesInConversation: true } })).toEqual({
      features: { routinesInConversation: true },
    });
    expect(routinesInConversationEnabled({ features: { routinesInConversation: true } })).toBe(true);
  });

  it("keeps the sidebar's Templates entry off unless the experimental option is on", () => {
    expect(templatesEnabled({})).toBe(false);
    expect(parseConfigPatch({ features: { templates: true } })).toEqual({ features: { templates: true } });
    expect(templatesEnabled({ features: { templates: false } })).toBe(false);
    expect(templatesEnabled({ features: { templates: true } })).toBe(true);
    expect(parseConfigPatch({ features: { vpsComputer: true, boatComputer: false } })).toEqual({ features: { vpsComputer: true, boatComputer: false } });
    expect(vpsComputerEnabled({})).toBe(false);
    expect(vpsComputerEnabled({ features: { vpsComputer: true } })).toBe(true);
    expect(boatComputerEnabled({})).toBe(false);
    expect(boatComputerEnabled({ features: { boatComputer: true } })).toBe(true);
    expect(decisionModelEnabled({})).toBe(false);
    expect(decisionModelEnabled({ features: { decisionModel: false } })).toBe(false);
    expect(parseConfigPatch({ features: { decisionModel: true } })).toEqual({ features: { decisionModel: true } });
    expect(decisionModelEnabled({ features: { decisionModel: true } })).toBe(true);
    expect(dataWindowEnabled({})).toBe(false);
    expect(dataWindowEnabled({ features: { dataWindow: false } })).toBe(false);
    expect(parseConfigPatch({ features: { dataWindow: true } })).toEqual({ features: { dataWindow: true } });
    expect(dataWindowEnabled({ features: { dataWindow: true } })).toBe(true);
    expect(routineGroupSettingsEnabled({})).toBe(false);
    expect(parseConfigPatch({ features: { routineGroupSettings: true } })).toEqual({ features: { routineGroupSettings: true } });
    expect(routineGroupSettingsEnabled({ features: { routineGroupSettings: true } })).toBe(true);
  });

  it("starts a bot's new routines live unless routines.newPaused is true", () => {
    expect(newRoutinesPaused({})).toBe(false);
    expect(newRoutinesPaused({ routines: {} })).toBe(false);
    expect(newRoutinesPaused({ routines: { newPaused: true } })).toBe(true);
    expect(newRoutinesPaused({ routines: { newPaused: false } })).toBe(false);
    expect(parseConfigPatch({ routines: { newPaused: false } })).toEqual({ routines: { newPaused: false } });
    expect(() => parseConfigPatch({ routines: { newPaused: "no" } })).toThrow(/newPaused/);
  });

  it("keeps tool-call chips off by default and accepts an explicit opt-in", () => {
    expect(showToolCallsEnabled({})).toBe(false);
    expect(parseConfigPatch({ features: { showToolCalls: true } })).toEqual({
      features: { showToolCalls: true },
    });
    expect(showToolCallsEnabled({ features: { showToolCalls: true } })).toBe(true);
  });

  it.each([0, 1.5, 9, "2", null])("rejects an invalid per-bot VM limit: %j", (maxInstances) => {
    expect(() => parseConfigPatch({ localVm: { maxInstances } })).toThrow("localVm.maxInstances");
  });

  it("keeps the 8-hour Local VM idle timeout by default and accepts a bounded override", () => {
    expect(localVmIdleTimeoutMinutes({})).toBe(10);
    expect(localVmIdleTimeoutMinutes({ localVm: { mode: "per-bot" } })).toBe(10);
    // Config files written before the setting existed still load unchanged.
    expect(parseStoredConfig({ localVm: { mode: "per-bot", maxInstances: 3 } })).toMatchObject({
      localVm: { mode: "per-bot", maxInstances: 3 },
    });
    for (const idleTimeoutMinutes of [5, 30, 1_440]) {
      expect(parseConfigPatch({ localVm: { idleTimeoutMinutes } })).toEqual({ localVm: { idleTimeoutMinutes } });
      expect(localVmIdleTimeoutMinutes({ localVm: { idleTimeoutMinutes } })).toBe(idleTimeoutMinutes);
    }
    expect(parseStoredConfig({ localVm: { idleTimeoutMinutes: 30 } })).toMatchObject({ localVm: { idleTimeoutMinutes: 30 } });
  });

  it.each([0, 4, 1.5, 1_441, "30", null])("rejects an invalid Local VM idle timeout: %j", (idleTimeoutMinutes) => {
    expect(() => parseConfigPatch({ localVm: { idleTimeoutMinutes } })).toThrow("localVm.idleTimeoutMinutes");
    expect(() => parseStoredConfig({ localVm: { idleTimeoutMinutes } })).toThrow("localVm.idleTimeoutMinutes");
  });

  it.each(["one-per-bot", "windows", 1, null])("rejects an invalid Local VM mode: %j", (mode) => {
    expect(() => parseConfigPatch({ localVm: { mode } })).toThrow("localVm.mode");
  });

  it("defaults Local VM memory and CPUs, and accepts a bounded override", () => {
    expect(localVmResources({})).toEqual({ memoryGb: 4, cpus: 2 });
    expect(localVmResources({ localVm: { mode: "shared" } })).toEqual({ memoryGb: 4, cpus: 2 });
    expect(parseConfigPatch({ localVm: { memoryGb: 8, cpus: 4 } })).toEqual({ localVm: { memoryGb: 8, cpus: 4 } });
    expect(localVmResources({ localVm: { memoryGb: 8, cpus: 4 } })).toEqual({ memoryGb: 8, cpus: 4 });
  });

  it.each([1, 129, 2.5, "4", null])("rejects an invalid Local VM memoryGb: %j", (memoryGb) => {
    expect(() => parseConfigPatch({ localVm: { memoryGb } })).toThrow("localVm.memoryGb");
  });

  it.each([0, 65, 2.5, "2", null])("rejects an invalid Local VM cpus: %j", (cpus) => {
    expect(() => parseConfigPatch({ localVm: { cpus } })).toThrow("localVm.cpus");
  });
});

describe("sign-in settings and the environment", () => {
  it("uses saved admins for an empty environment list and honors a nonempty member override", () => {
    mkdirSync(DATA_DIR, { recursive: true });
    vi.stubEnv("SAGAX_SIGNIN_EMAILS", " , ");
    vi.stubEnv("SAGAX_SIGNIN_MEMBER_EMAILS", " MEMBER@EXAMPLE.TEST ");
    writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({
      signIn: { admins: ["owner@example.test"], members: ["saved@example.test"] },
    }));
    try {
      expect(loadConfig().signIn).toEqual({
        admins: ["owner@example.test"], members: ["member@example.test"],
      });
      saveConfig({ signIn: { admins: ["other@example.test"] } });
      vi.stubEnv("SAGAX_SIGNIN_MEMBER_EMAILS", "");
      expect(loadConfig().signIn).toEqual({
        admins: ["other@example.test"], members: ["saved@example.test"],
      });
    } finally {
      vi.unstubAllEnvs();
      rmSync(join(DATA_DIR, "config.json"), { force: true });
    }
  });
});

describe("a config.json saved with a byte order mark", () => {
  // Windows PowerShell's Set-Content -Encoding UTF8 and Notepad's "UTF-8 with
  // BOM" put U+FEFF before the first brace, which JSON.parse refuses.
  const bom = "\uFEFF";

  it("loads instead of being ignored", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, bom + JSON.stringify({ budgets: { monthlyUsd: 25, warnAtPercent: 70 } }, null, 2));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(loadConfig().budgets).toEqual({ monthlyUsd: 25, warnAtPercent: 70 });
      expect(warn.mock.calls.some(([line]) => String(line).includes("ignoring"))).toBe(false);
    } finally {
      warn.mockRestore();
      rmSync(path, { force: true });
    }
  });

  it("keeps every other key when a setting is saved", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, bom + JSON.stringify({
      xai: { key: "xai-fixture" },
      mcpServers: { notes: { command: "npx", args: ["notes-mcp"] } },
    }, null, 2));
    try {
      saveConfig({ budgets: { monthlyUsd: 25, warnAtPercent: 70 } });
      const disk = JSON.parse(readFileSync(path, "utf8"));
      expect(disk).toMatchObject({
        xai: { key: "xai-fixture" },
        mcpServers: { notes: { command: "npx", args: ["notes-mcp"] } },
        budgets: { monthlyUsd: 25, warnAtPercent: 70 },
      });
    } finally {
      rmSync(path, { force: true });
    }
  });
});

describe("loadConfig between changes", () => {
  it("hands every caller its own copy, and sees a save or an edit made outside the app", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    const settle = () => { const past = new Date(Date.now() - 60_000); utimesSync(path, past, past); };
    writeFileSync(path, JSON.stringify({ budgets: { monthlyUsd: 10, warnAtPercent: 50 } }));
    settle();
    try {
      const first = loadConfig();
      first.budgets!.monthlyUsd = 999;
      expect(loadConfig().budgets).toEqual({ monthlyUsd: 10, warnAtPercent: 50 });
      saveConfig({ budgets: { monthlyUsd: 20, warnAtPercent: 50 } });
      settle();
      expect(loadConfig().budgets).toEqual({ monthlyUsd: 20, warnAtPercent: 50 });
      writeFileSync(path, JSON.stringify({ budgets: { monthlyUsd: 30, warnAtPercent: 50 } }));
      settle();
      expect(loadConfig().budgets).toEqual({ monthlyUsd: 30, warnAtPercent: 50 });
    } finally {
      rmSync(path, { force: true });
    }
  });
});

describe("saving the newer sections", () => {
  it("saves, validates and clears the conversation title model", () => {
    const summaryModel = { instanceId: "demo", model: "mini" };
    try {
      saveConfig({ summaryModel });
      expect(loadConfig().summaryModel).toEqual(summaryModel);
      expect(() => parseConfigPatch({ summaryModel: { model: "mini" } })).toThrow();
      saveConfig({ summaryModel: null });
      expect(loadConfig().summaryModel).toBeNull();
    } finally {
      rmSync(join(DATA_DIR, "config.json"), { force: true });
    }
  });

  it("persists routines.newPaused across later saves", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, JSON.stringify({ xai: { key: "xai-fixture" } }));
    try {
      saveConfig({ routines: { newPaused: false } });
      saveConfig({ budgets: { monthlyUsd: 10 } });
      const disk = JSON.parse(readFileSync(path, "utf8"));
      expect(disk.routines).toEqual({ newPaused: false });
      expect(disk.xai).toEqual({ key: "xai-fixture" });
      expect(newRoutinesPaused(parseStoredConfig(disk))).toBe(false);
      saveConfig({ routines: { newPaused: true } });
      expect(newRoutinesPaused(loadConfig())).toBe(true);
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("persists the Anthropic key, the spend limit and the price list, section by section", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, JSON.stringify({ xai: { key: "xai-fixture" } }));
    try {
      saveConfig({ anthropic: { key: "sk-ant-fixture" } });
      saveConfig({ budgets: { monthlyUsd: 25, warnAtPercent: 70 } });
      saveConfig({ billing: { currency: "EUR", prices: { default: { inputPerMillion: 1, outputPerMillion: 2 } } } });
      // a later save of one section leaves the others alone, and replaces the price list whole
      saveConfig({ billing: { prices: { "gpt-5": { inputPerMillion: 3, outputPerMillion: 4 } } } });
      const disk = JSON.parse(readFileSync(path, "utf8"));
      expect(disk).toMatchObject({
        xai: { key: "xai-fixture" },
        anthropic: { key: "sk-ant-fixture" },
        budgets: { monthlyUsd: 25, warnAtPercent: 70 },
        billing: { currency: "EUR", prices: { "gpt-5": { inputPerMillion: 3, outputPerMillion: 4 } } },
      });
      expect(disk.billing.prices.default).toBeUndefined();
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("clears a thread event-log knob with null while other keys survive", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, JSON.stringify({}));
    try {
      saveConfig({ threads: { maxConcurrentPerBot: 3, eventLogRetentionDays: 30, eventLogMaxBytes: 50 * 1024 * 1024 } });
      // clearing one knob leaves the sibling knob and the concurrency limit alone
      saveConfig({ threads: { eventLogRetentionDays: null } });
      let disk = JSON.parse(readFileSync(path, "utf8"));
      expect(disk.threads).toEqual({ maxConcurrentPerBot: 3, eventLogMaxBytes: 50 * 1024 * 1024 });
      saveConfig({ threads: { eventLogMaxBytes: null } });
      disk = JSON.parse(readFileSync(path, "utf8"));
      expect(disk.threads).toEqual({ maxConcurrentPerBot: 3 });
      expect(parseStoredConfig(disk).threads).toEqual({ maxConcurrentPerBot: 3 });
      expect(threadEventLogRetentionDays(parseStoredConfig(disk))).toBeNull();
      expect(threadEventLogMaxBytes(parseStoredConfig(disk))).toBeNull();
    } finally {
      rmSync(path, { force: true });
    }
  });

  it("seeds the concurrency default when the first threads save is an event-log knob", () => {
    const path = join(DATA_DIR, "config.json");
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(path, JSON.stringify({}));
    try {
      saveConfig({ threads: { eventLogRetentionDays: 30 } });
      const disk = JSON.parse(readFileSync(path, "utf8"));
      expect(disk.threads).toEqual({ maxConcurrentPerBot: 3, eventLogRetentionDays: 30 });
      // the persisted section must survive the stricter boot-time parse
      expect(parseStoredConfig(disk).threads).toEqual({ maxConcurrentPerBot: 3, eventLogRetentionDays: 30 });
    } finally {
      rmSync(path, { force: true });
    }
  });
});

describe("default fleet", () => {
  it("adds Groq to product fleets and keeps its workspace key away from other accounts", () => {
    const cfg: AppConfig = { groq: { key: "groq-workspace", url: "https://proxy.example.test/openai/v1" }, instances: {
      codex: { driver: "codex" },
      groqProxy: { driver: "groq", config: { url: "https://another.example.test/v1" } },
      groqOwn: { driver: "groq", environment: { GROQ_API_KEY: "groq-own" } },
    } };
    const map = instanceConfigs(cfg);
    expect(map.groq).toEqual({ driver: "groq", config: { url: cfg.groq!.url }, environment: { GROQ_API_KEY: "groq-workspace" } });
    expect(map.codex.environment).toEqual({});
    expect(map.groqProxy.environment).toEqual({});
    expect(map.groqOwn.environment).toEqual({ GROQ_API_KEY: "groq-own" });
    expect(cfg.instances).not.toHaveProperty("groq");
    expect(instanceConfigs({ instances: { standalone: { driver: "fake" } } })).not.toHaveProperty("groq");
  });

  it("preserves an existing compatible account named Groq when adding the built-in provider", () => {
    const map = instanceConfigs({ groq: { key: "workspace-key" }, instances: {
      codex: { driver: "codex" },
      groq: { driver: "openai-compat", config: { url: "https://existing.example.test/v1" }, environment: { OPENAI_COMPAT_API_KEY: "own-key" } },
    } });
    expect(map.groq).toEqual({ driver: "openai-compat", config: { url: "https://existing.example.test/v1" }, environment: { OPENAI_COMPAT_API_KEY: "own-key" } });
  });

  it("accepts clearing a Groq key and removes it from child environments", () => {
    expect(parseConfigPatch({ groq: { key: "" } })).toEqual({ groq: { key: "" } });
    const env = { SAGAX_GROQ_API_KEY: "groq-fixture", KEEP: "yes" };
    stripWorkspaceCredentialEnv(env);
    expect(env).toEqual({ KEEP: "yes" });
  });

  it("adds Meta to product fleets and keeps its workspace key away from other accounts", () => {
    const cfg: AppConfig = { meta: { key: "meta-workspace", url: "https://proxy.example.test/v1" }, instances: {
      codex: { driver: "codex" },
      metaProxy: { driver: "meta", config: { url: "https://another.example.test/v1" } },
      metaOwn: { driver: "meta", environment: { META_API_KEY: "meta-own" } },
    } };
    const map = instanceConfigs(cfg);
    expect(map.meta).toEqual({ driver: "meta", config: { url: cfg.meta!.url }, environment: { META_API_KEY: "meta-workspace" } });
    expect(map.codex.environment).toEqual({});
    expect(map.metaProxy.environment).toEqual({});
    expect(map.metaOwn.environment).toEqual({ META_API_KEY: "meta-own" });
    expect(cfg.instances).not.toHaveProperty("meta");
    expect(instanceConfigs({ instances: { standalone: { driver: "fake" } } })).not.toHaveProperty("meta");
  });

  it("accepts clearing a Meta key and removes it from child environments", () => {
    expect(parseConfigPatch({ meta: { key: "" } })).toEqual({ meta: { key: "" } });
    const env = { SAGAX_META_API_KEY: "meta-fixture", META_API_KEY: "muse-code-login", KEEP: "yes" };
    stripWorkspaceCredentialEnv(env);
    expect(env).toEqual({ META_API_KEY: "muse-code-login", KEEP: "yes" });
  });

  it("adds DeepSeek Harness to product fleets and hands its key only to that engine", () => {
    const cfg: AppConfig = { deepseek: { key: "ds-workspace" }, instances: {
      codex: { driver: "codex" },
      kimi: { driver: "kimiAgent" },
      deepseekOwn: { driver: "deepseekAgent", environment: { DEEPSEEK_API_KEY: "ds-own" } },
    } };
    const map = instanceConfigs(cfg);
    expect(map.deepseek).toEqual({ driver: "deepseekAgent", environment: { DEEPSEEK_API_KEY: "ds-workspace" } });
    expect(map.codex.environment).toEqual({});
    expect(map.kimi.environment).toEqual({});
    expect(map.deepseekOwn.environment).toEqual({ DEEPSEEK_API_KEY: "ds-own" });
    expect(cfg.instances).not.toHaveProperty("deepseek");
    expect(instanceConfigs({ instances: { standalone: { driver: "fake" } } })).not.toHaveProperty("deepseek");
  });

  it("accepts clearing a DeepSeek key and removes it from child environments", () => {
    expect(parseConfigPatch({ deepseek: { key: "" } })).toEqual({ deepseek: { key: "" } });
    const env = { SAGAX_DEEPSEEK_API_KEY: "ds-fixture", DEEPSEEK_API_KEY: "ds-ambient", KEEP: "yes" };
    stripWorkspaceCredentialEnv(env);
    expect(env).toEqual({ DEEPSEEK_API_KEY: "ds-ambient", KEEP: "yes" });
    expect(PROVIDER_CREDENTIAL_ENV).toContain("DEEPSEEK_API_KEY");
  });

  it("keeps OpenCode's existing Groq key separate from the built-in Groq key", () => {
    const map = instanceConfigs({ groq: { key: "groq-workspace" },
      opencodeGo: { providerKeys: { GROQ_API_KEY: "groq-opencode" } } });
    expect(map.groq.environment).toEqual({ GROQ_API_KEY: "groq-workspace" });
    expect(map.opencodeGo.environment).toEqual({ GROQ_API_KEY: "groq-opencode" });
    expect(map.codex.environment).toEqual({});
  });

  it("adds a separate ChatGPT plan account without copying Codex credentials", () => {
    const cfg: AppConfig = { instances: { codex: { driver: "codex", config: { cli: "/fixture/codex" }, environment: { CODEX_HOME: "/other-account", OPENAI_API_KEY: "not-for-plan" } } } };
    expect(instanceConfigs(cfg).chatgpt).toMatchObject({ driver: "codex", displayName: "ChatGPT plan", config: { cli: "/fixture/codex", authMode: "chatgpt-plan" }, environment: {} });
    expect(cfg.instances).not.toHaveProperty("chatgpt");
    expect(instanceConfigs({ instances: { standalone: { driver: "fake" } } })).not.toHaveProperty("chatgpt");
  });
  it("adds Mistral to product fleets and scopes its saved credential to Mistral", () => {
    const map = instanceConfigs({ mistral: { key: "mistral-fixture" }, instances: { codex: { driver: "codex" } } });
    expect(map.mistral).toEqual({ driver: "mistral", environment: { MISTRAL_API_KEY: "mistral-fixture" } });
    expect(map.codex.environment).toEqual({});
    expect(instanceConfigs({ instances: { standalone: { driver: "fake" } } })).not.toHaveProperty("mistral");
    expect(parseConfigPatch({ mistral: { key: "" } })).toEqual({ mistral: { key: "" } });
    const env = { MISTRAL_API_KEY: "mistral-fixture", KEEP: "yes" };
    stripWorkspaceCredentialEnv(env);
    expect(env).toEqual({ KEEP: "yes" });
  });

  it("ships Qwen and Hermes as custom-only engines", () => {
    const map = instanceConfigs({});
    expect(map.qwen).toEqual({ driver: "qwenAgent", environment: {} });
    expect(map.hermes).toEqual({ driver: "hermesAgent", environment: {} });
  });

  it("an organization server lists Gemini CLI and uses the xAI connection as Grok Build's organization key", () => {
    const solo = instanceConfigs({ xai: { key: "xai-fixture" } });
    expect(solo).not.toHaveProperty("gemini");
    expect(solo.grok).toEqual({ driver: "grokAgent", environment: {} });
    expect(driverKeyBacked({ xai: { key: "xai-fixture" } }, "grokAgent", "grok")).toBe(false);
    vi.stubEnv("SAGAX_IDENTITY", "perspicax");
    try {
      const org = instanceConfigs({ xai: { key: "xai-fixture" } });
      expect(org.gemini).toEqual({ driver: "geminiAgent", environment: {} });
      expect(org.grok).toEqual({ driver: "grokAgent", environment: { XAI_API_KEY: "xai-fixture" } });
      expect(driverKeyBacked({ xai: { key: "xai-fixture" } }, "grokAgent", "grok")).toBe(true);
      expect(driverKeyBacked({}, "grokAgent", "grok")).toBe(false);
      // a one-off map is left as written
      expect(instanceConfigs({ instances: { standalone: { driver: "fake" } } })).not.toHaveProperty("gemini");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("ships Cursor as a default-fleet subscription engine", () => {
    const map = instanceConfigs({});
    expect(map.cursor).toEqual({ driver: "cursorAgent", environment: {} });
  });

  it("carries the saved OpenAI-compatible URL into the live default instance", () => {
    const map = instanceConfigs({
      openaiCompat: { key: "secret", url: "https://models.example.test/v1" },
    });
    expect(map.openaiCompat.config).toEqual({ url: "https://models.example.test/v1" });
    expect(map.openaiCompat.environment).toEqual({
      OPENAI_COMPAT_API_KEY: "secret",
      OPENAI_COMPAT_URL: "https://models.example.test/v1",
    });
  });

  it("hands a saved Anthropic key only to its API instance, as the variable the CLI reads", () => {
    const map = instanceConfigs({ anthropic: { key: "sk-ant-fixture", url: "https://anthropic-proxy.example.test" } });
    expect(map.claudeApi.environment).toEqual({ ANTHROPIC_API_KEY: "sk-ant-fixture", ANTHROPIC_BASE_URL: "https://anthropic-proxy.example.test" });
    expect(map.claude.environment).toEqual({});
    expect(map.codex.environment).toEqual({});
    expect(map.openaiCompat.environment).toEqual({});
    expect(instanceConfigs({ anthropic: { url: "https://only-a-url.example.test" } }).claude.environment).toEqual({});
    expect(parseConfigPatch({ anthropic: { key: "sk-ant-new" } })).toEqual({ anthropic: { key: "sk-ant-new" } });
  });

  it("never hands the workspace Anthropic key to a Claude instance with its own endpoint or credential", () => {
    const map = instanceConfigs({
      anthropic: { key: "sk-ant-workspace", url: "https://anthropic-proxy.example.test" },
      instances: {
        claude: { driver: "claudeAgent" },
        router: { driver: "claudeAgent", environment: { ANTHROPIC_BASE_URL: "https://router.example.test", ANTHROPIC_AUTH_TOKEN: "router-token" } },
        keyed: { driver: "claudeAgent", environment: { ANTHROPIC_API_KEY: "sk-ant-own" } },
        bedrock: { driver: "claudeAgent", environment: { CLAUDE_CODE_USE_BEDROCK: "1" } },
      },
    });
    expect(map.claudeApi.environment).toEqual({ ANTHROPIC_API_KEY: "sk-ant-workspace", ANTHROPIC_BASE_URL: "https://anthropic-proxy.example.test" });
    expect(map.claude.environment).toEqual({});
    expect(map.router.environment).toEqual({ ANTHROPIC_BASE_URL: "https://router.example.test", ANTHROPIC_AUTH_TOKEN: "router-token" });
    expect(map.keyed.environment).toEqual({ ANTHROPIC_API_KEY: "sk-ant-own" });
    expect(map.bedrock.environment).toEqual({ CLAUDE_CODE_USE_BEDROCK: "1" });
  });

  // The same leak as a Claude router instance, in the API-key engines: a
  // hand-written instance with its own URL got the workspace key and sent it
  // to that URL's host.
  it("never hands a workspace API key to an API-key instance with its own endpoint or key", () => {
    const map = instanceConfigs({
      openaiCompat: { key: "sk-or-WORKSPACE" },
      mistral: { key: "mistral-WORKSPACE" },
      xai: { key: "xai-WORKSPACE" },
      instances: {
        claude: { driver: "claudeAgent" },
        openaiCompat: { driver: "openai-compat" },
        sameUrl: { driver: "openai-compat", config: { url: "https://openrouter.ai/api/v1/" } },
        groq: { driver: "openai-compat", config: { url: "https://third-party.example.test/v1" } },
        ownKey: { driver: "openai-compat", config: { key: "sk-own" } },
        ownVariable: { driver: "openai-compat", config: { apiKeyEnv: "GROQ_API_KEY" } },
        mistral: { driver: "mistral" },
        mistralProxy: { driver: "mistral", config: { url: "https://mistral-proxy.example.test/v1" } },
        grokApi: { driver: "grok" },
        grokProxy: { driver: "grok", config: { url: "https://xai-proxy.example.test/v1" } },
        grokOwn: { driver: "grok", environment: { XAI_API_KEY: "xai-own" } },
      },
    });
    expect(map.openaiCompat.environment).toMatchObject({ OPENAI_COMPAT_API_KEY: "sk-or-WORKSPACE" });
    expect(map.sameUrl.environment).toMatchObject({ OPENAI_COMPAT_API_KEY: "sk-or-WORKSPACE" });
    for (const id of ["groq", "ownKey", "ownVariable"]) expect(map[id].environment, id).toEqual({});
    expect(map.mistral.environment).toEqual({ MISTRAL_API_KEY: "mistral-WORKSPACE" });
    expect(map.mistralProxy.environment).toEqual({});
    expect(map.grokApi.environment).toEqual({ XAI_API_KEY: "xai-WORKSPACE" });
    expect(map.grokProxy.environment).toEqual({});
    expect(map.grokOwn.environment).toEqual({ XAI_API_KEY: "xai-own" });
  });

  it.each(["openai", "openrouter", "xaiApi", "claudeApi"])("preserves a custom driver's own routing when its id is %s", (id) => {
    const map = instanceConfigs({
      mistral: { key: "mistral-WORKSPACE" },
      instances: {
        [id]: { driver: "mistral", config: { url: "https://custom.example.test/v1" }, environment: { MISTRAL_API_KEY: "mistral-own" } },
      },
    });
    expect(map[id].driver).toBe("mistral");
    expect(map[id].config).toEqual({ url: "https://custom.example.test/v1" });
    expect(map[id].environment).toEqual({ MISTRAL_API_KEY: "mistral-own" });
  });

  it.each([
    ["openai", "SAGAX_OPENAI_API_KEY", "https://api.openai.com/v1"],
    ["openrouter", "SAGAX_OPENROUTER_API_KEY", "https://openrouter.ai/api/v1"],
  ])("respects same-driver endpoint and credential overrides for %s", (id, keyEnv, defaultUrl) => {
    const workspace = { openai: { key: "openai-WORKSPACE" }, openrouter: { key: "openrouter-WORKSPACE" } };
    for (const config of [
      { url: "https://third-party.example.test/v1" },
      { key: "instance-own" },
      { apiKeyEnv: "INSTANCE_OWN_KEY" },
    ]) {
      const map = instanceConfigs({ ...workspace, instances: { [id]: { driver: "openai-compat", config } } });
      expect(map[id].environment, JSON.stringify(config)).toEqual({});
    }
    const keyed = instanceConfigs({
      ...workspace,
      instances: { [id]: { driver: "openai-compat", environment: { [keyEnv]: "instance-own" } } },
    });
    expect(keyed[id].environment).toEqual({ [keyEnv]: "instance-own" });

    // Saved built-in routing is not itself an override: the provider still
    // gets its own workspace key, never the shared compatible connection's.
    const inherited = instanceConfigs({
      ...workspace,
      openaiCompat: { key: "compat-WORKSPACE", url: "https://workspace-router.example.test/v1" },
      instances: { [id]: { driver: "openai-compat", config: { url: `${defaultUrl}/`, apiKeyEnv: keyEnv } } },
    });
    expect(inherited[id].environment).toEqual({ [keyEnv]: workspace[id as "openai" | "openrouter"].key });
  });

  it("respects same-driver routing overrides for the Claude and xAI API instances", () => {
    const map = instanceConfigs({
      anthropic: { key: "anthropic-WORKSPACE", everyClaudeBot: false },
      xai: { key: "xai-WORKSPACE" },
      instances: {
        claudeApi: { driver: "claudeAgent", environment: { ANTHROPIC_BASE_URL: "https://claude-router.example.test" } },
        xaiApi: { driver: "grok", config: { url: "https://xai-router.example.test/v1" } },
      },
    });
    expect(map.claudeApi.environment).toEqual({ ANTHROPIC_BASE_URL: "https://claude-router.example.test" });
    expect(map.xaiApi.environment).toEqual({});
  });

  it("preserves a per-instance OpenAI-compatible URL override", () => {
    const map = instanceConfigs({
      openaiCompat: { url: "https://workspace.example.test/v1" },
      instances: {
        custom: {
          driver: "openai-compat",
          config: { url: "https://instance.example.test/v1", apiKeyEnv: "CUSTOM_KEY" },
        },
      },
    });
    expect(map.custom.config).toEqual({
      url: "https://instance.example.test/v1",
      apiKeyEnv: "CUSTOM_KEY",
    });
  });

  // A connection added at its own address answers for the models it serves.
  // The workspace pin must not follow it there.
  it("keeps the workspace model and provider off a server added at its own address", () => {
    const map = instanceConfigs({
      openaiCompat: { url: "https://workspace.example.test/v1", model: "workspace/model", provider: "workspace-provider" },
      instances: {
        added: { driver: "openai-compat", config: { url: "https://added.example.test/v1" } },
        shared: { driver: "openai-compat" },
      },
    });
    expect(map.added.config).toEqual({ url: "https://added.example.test/v1" });
    expect(map.shared.config).toEqual({
      url: "https://workspace.example.test/v1",
      model: "workspace/model",
      provider: "workspace-provider",
    });
  });

  it("keeps an explicit empty routing provider while other instances inherit the workspace pin", () => {
    const config: AppConfig = {
      openaiCompat: { provider: "workspace-provider" },
      instances: {
        isolated: { driver: "openai-compat", config: { provider: "" } },
        inherited: { driver: "openai-compat" },
        pinned: { driver: "openai-compat", config: { provider: "instance-provider" } },
      },
    };
    const instances = instanceConfigs(config);
    expect(instances.isolated.config).toEqual({ provider: "" });
    expect(instances.inherited.config).toEqual({ provider: "workspace-provider" });
    expect(instances.pinned.config).toEqual({ provider: "instance-provider" });
    expect(config.instances?.isolated.config).toEqual({ provider: "" });
    expect(config.instances?.inherited.config).toBeUndefined();
  });

  it("does not retain an injected OpenAI-compatible URL across config refreshes", () => {
    const config: AppConfig = {
      openaiCompat: { url: "https://first.example.test/v1" },
      instances: {
        custom: { driver: "openai-compat" },
      },
    };

    expect(instanceConfigs(config).custom.config).toEqual({
      url: "https://first.example.test/v1",
    });
    config.openaiCompat = { url: "https://second.example.test/v1" };
    expect(instanceConfigs(config).custom.config).toEqual({
      url: "https://second.example.test/v1",
    });
    expect(config.instances?.custom.config).toBeUndefined();
  });

  it("adds missing custom-only engines onto an existing product fleet", () => {
    const map = instanceConfigs({ instances: { claude: { driver: "claudeAgent" } } });
    expect(map.claude.driver).toBe("claudeAgent");
    expect(map.qwen?.driver).toBe("qwenAgent");
    expect(map.hermes?.driver).toBe("hermesAgent");
    expect(map.cursor?.driver).toBe("cursorAgent");
    expect(map.openaiCompat?.driver).toBe("openai-compat");
  });

  it("never brings back a built-in engine the person removed as an account (#4426)", () => {
    const map = instanceConfigs({ instances: { codex: { driver: "codex" } }, removedInstances: ["chatgpt"] });
    expect(map.chatgpt).toBeUndefined();
    expect(map.cursor?.driver).toBe("cursorAgent");
    // a fleet whose first accounts all went still picks up new engines
    expect(instanceConfigs({ instances: { "claude-00000001-aaaa-4bbb-8ccc-dddddddddddd": { driver: "claudeAgent" } }, removedInstances: ["claude", "codex", "grok"] }).cursor?.driver).toBe("cursorAgent");
  });

  it("does not expand a one-off shadow fleet", () => {
    const map = instanceConfigs({ instances: { ghost: { driver: "not-a-real-driver" } } });
    expect(Object.keys(map)).toEqual(["ghost"]);
  });
});

describe("Instance CLI override", () => {
  it("sets, replaces, and clears config.cli on a default-fleet instance", () => {
    const cfg: AppConfig = {};
    const set = withInstanceCli(cfg, "claude", "/opt/claude-2.1/bin/claude");
    expect(set.ok).toBe(true);
    expect(set.config.instances!.claude.config).toEqual({ cli: "/opt/claude-2.1/bin/claude" });

    const replaced = withInstanceCli(set.config, "claude", "~/bin/claude");
    expect(replaced.config.instances!.claude.config).toEqual({ cli: "~/bin/claude" });

    const cleared = withInstanceCli(replaced.config, "claude", "");
    expect(cleared.config.instances!.claude.config).toBeUndefined();
  });

  it("preserves sibling config keys when clearing only cli", () => {
    const cfg: AppConfig = {
      instances: { claude: { driver: "claudeAgent", config: { cli: "/x/claude", permissionMode: "bypassPermissions" } } },
    };
    const cleared = withInstanceCli(cfg, "claude", "");
    expect(cleared.config.instances!.claude.config).toEqual({ permissionMode: "bypassPermissions" });
  });

  it("leaves the original config untouched and rejects unknown instances", () => {
    const cfg: AppConfig = { instances: { codex: { driver: "codex" } } };
    const result = withInstanceCli(cfg, "codex", "/new/codex");
    expect(result.config.instances!.codex.config).toEqual({ cli: "/new/codex" });
    expect(cfg.instances!.codex.config).toBeUndefined();

    expect(withInstanceCli(cfg, "nope", "/x").ok).toBe(false);
  });

  it("never persists the credential env instanceConfigs injects", () => {
    // instanceConfigs() copies each credential into its consuming driver's
    // environment for the live fleet; withInstanceCli must strip those pairs
    // back out, or saving a CLI override would copy secrets into the
    // instances section of config.json.
    const cfg: AppConfig = {
      xai: { key: "SECRET-XAI" },
      box: { token: "SECRET-BOAT" },
      opencodeGo: { apiKey: "SECRET-OCG" },
      instances: {
        claude: { driver: "claudeAgent" },
        grokApi: { driver: "grok" },
        opencode: { driver: "opencodeGo" },
      },
    };
    const set = withInstanceCli(cfg, "claude", "/opt/claude");
    expect(set.ok).toBe(true);
    for (const entry of Object.values(set.config.instances!)) {
      expect(entry.environment ?? {}).toEqual({});
    }
    // user-authored env survives
    const custom = { instances: { claude: { driver: "claudeAgent", environment: { MY_FLAG: "1" } } } };
    const kept = withInstanceCli(custom, "claude", "/x");
    expect(kept.config.instances!.claude.environment).toEqual({ MY_FLAG: "1" });
  });

  it("preserves explicit instance credentials even when workspace injection shadows them", () => {
    const cfg: AppConfig = {
      xai: { key: "fixture-shared-xai" },
      instances: {
        ownKey: { driver: "grok", environment: { XAI_API_KEY: "fixture-instance-xai", MY_FLAG: "1" } },
        sameCredential: { driver: "grok", environment: { XAI_API_KEY: "fixture-shared-xai" } },
        injectedOnly: { driver: "grok" },
      },
    };
    const instances = persistableInstanceConfigs(cfg);
    expect(instances.ownKey.environment).toEqual({ XAI_API_KEY: "fixture-instance-xai", MY_FLAG: "1" });
    expect(instances.sameCredential.environment).toEqual({ XAI_API_KEY: "fixture-shared-xai" });
    expect(instances.injectedOnly.environment).toBeUndefined();
    instances.ownKey.environment!.MY_FLAG = "changed";
    expect(cfg.instances!.ownKey.environment!.MY_FLAG).toBe("1");
  });

  it("saving another engine's CLI does not freeze inherited API endpoint or model settings", () => {
    const cfg: AppConfig = {
      openaiCompat: { url: "https://first.example.test/v1", model: "first-model", provider: "first-provider" },
      instances: {
        claude: { driver: "claudeAgent" },
        openaiCompat: { driver: "openai-compat", config: { tools: false } },
        inherited: { driver: "openai-compat" },
        custom: { driver: "openai-compat", config: { url: "https://custom.example.test/v1", provider: "", key: "fixture-custom" } },
      },
    };
    const updated = withInstanceCli(cfg, "claude", "/fixture/claude").config;
    expect(updated.instances!.openaiCompat.config).toEqual({ tools: false });
    expect(updated.instances!.inherited.config).toBeUndefined();
    expect(updated.instances!.custom.config).toEqual(cfg.instances!.custom.config);
    updated.openaiCompat = { url: "https://second.example.test/v1", model: "second-model", provider: "second-provider" };
    expect(instanceConfigs(updated).openaiCompat.config).toEqual({ tools: false, ...updated.openaiCompat });
    const persisted = persistableInstanceConfigs(cfg);
    (persisted.custom.config as Record<string, unknown>).url = "https://changed.example.test/v1";
    expect(cfg.instances!.custom.config).toMatchObject({ url: "https://custom.example.test/v1" });
  });
});

describe("OpenCode Go configuration", () => {
  it("injects the key only into OpenCode Go instances", () => {
    const cfg: AppConfig = {
      opencodeGo: { apiKey: "secret-value" },
      instances: {
        opencode: { driver: "opencodeGo" },
        grok: { driver: "grokAgent" },
      },
    };

    const instances = instanceConfigs(cfg);
    expect(instances.opencode.environment).toEqual({ OPENCODE_API_KEY: "secret-value" });
    expect(instances.grok.environment).toEqual({});
  });

  // Keys for OpenCode's other providers (Venice, Groq…), saved in Settings
  // under the name OpenCode reads. A Cloud has no terminal to export them in.
  it("hands the saved provider keys to OpenCode instances only, under their own names", () => {
    const cfg: AppConfig = {
      opencodeGo: { apiKey: "ocg", providerKeys: { VENICE_API_KEY: "venice-secret", ANTHROPIC_API_KEY: "own-anthropic" } },
      instances: {
        opencode: { driver: "opencodeGo", environment: { VENICE_API_KEY: "instance-venice" } },
        grok: { driver: "grokAgent" },
        codex: { driver: "codex" },
        compat: { driver: "openai-compat" },
      },
    };
    const instances = instanceConfigs(cfg);
    expect(instances.opencode.environment).toEqual({
      OPENCODE_API_KEY: "ocg", VENICE_API_KEY: "venice-secret", ANTHROPIC_API_KEY: "own-anthropic",
    });
    for (const id of ["grok", "codex", "compat"]) {
      expect(JSON.stringify(instances[id].environment ?? {})).not.toMatch(/venice-secret|own-anthropic/);
    }
    // Saved keys never become part of a persisted instance.
    expect(persistableInstanceConfigs(cfg).opencode.environment).toEqual({ VENICE_API_KEY: "instance-venice" });
  });

  it("skips a hand-edited provider key OpenCode could not be given, without dropping the file", () => {
    const stored = parseStoredConfig({
      profile: { name: "Ada" },
      opencodeGo: { providerKeys: {
        VENICE_API_KEY: "venice-secret", venice_api_key: "lower", OPENCODE_API_KEY: "shadow", SAGAX_CLOUD_BOAT_TOKEN: "relay",
        BOX_TOKEN: "boat", NODE_OPTIONS: "--require x", GROQ_API_KEY: "has space",
        DEEPSEEK_API_KEY: 42, TOGETHER_API_KEY: null, FIREWORKS_API_KEY: { key: "nested" },
      } },
    });
    expect(stored.profile?.name).toBe("Ada");
    expect(openCodeProviderKeys(stored)).toEqual({ VENICE_API_KEY: "venice-secret" });
    expect(instanceConfigs({ ...stored, instances: { opencode: { driver: "opencodeGo" } } }).opencode.environment)
      .toEqual({ VENICE_API_KEY: "venice-secret" });
    // Not a map at all: the saved keys are skipped, the OpenCode key and the rest stay.
    const notAMap = parseStoredConfig({ profile: { name: "Ada" }, opencodeGo: { apiKey: "ocg", providerKeys: "VENICE_API_KEY=x" } });
    expect(notAMap.profile?.name).toBe("Ada");
    expect(notAMap.opencodeGo).toEqual({ apiKey: "ocg", providerKeys: {} });
  });
});

describe("saving OpenCode provider keys", () => {
  const saved: AppConfig = { opencodeGo: { providerKeys: { VENICE_API_KEY: "old-venice", GROQ_API_KEY: "groq" } } };

  it("preserves Cline provider keys for OpenCode without sharing its saved key with other engines", () => {
    const keys = { CLINE_API_KEY: "cline-provider-fixture" };
    expect(mergeOpenCodeProviderKeys({}, keys)).toEqual({ ok: true, keys });
    const instances = instanceConfigs({ opencodeGo: { providerKeys: keys }, instances: {
      opencode: { driver: "opencodeGo" }, cline: { driver: "clineAgent" }, grok: { driver: "grokAgent" },
    } });
    expect(instances.opencode.environment).toMatchObject(keys);
    expect(instances.cline.environment).toEqual({});
    expect(instances.grok.environment).toEqual({});
  });

  it("saves, replaces and removes one name at a time, keeping the rest", () => {
    expect(mergeOpenCodeProviderKeys(saved, { VENICE_API_KEY: "  new-venice ", DEEPSEEK_API_KEY: "deep" }))
      .toEqual({ ok: true, keys: { DEEPSEEK_API_KEY: "deep", GROQ_API_KEY: "groq", VENICE_API_KEY: "new-venice" } });
    expect(mergeOpenCodeProviderKeys(saved, { GROQ_API_KEY: "" })).toEqual({ ok: true, keys: { VENICE_API_KEY: "old-venice" } });
    // Removing a name that was never saved changes nothing.
    expect(mergeOpenCodeProviderKeys(saved, { NOPE_KEY: "" })).toEqual({ ok: true, keys: saved.opencodeGo!.providerKeys });
    // A provider OpenCode also reads from a terminal may be saved here too.
    expect(mergeOpenCodeProviderKeys({}, { ANTHROPIC_API_KEY: "sk-ant" })).toEqual({ ok: true, keys: { ANTHROPIC_API_KEY: "sk-ant" } });
  });

  it("refuses names OpenCode does not read or that Sagax keeps, with the fix", () => {
    const refused = (name: string) => {
      const result = mergeOpenCodeProviderKeys(saved, { [name]: "a-key" });
      expect(result.ok, name).toBe(false);
      return result.ok ? "" : result.error;
    };
    for (const name of ["venice_api_key", "VENICE", "NODE_OPTIONS", "PATH", "LD_PRELOAD", "1_API_KEY", "__proto__", `${"A".repeat(70)}_KEY`]) {
      expect(refused(name)).toContain("such as VENICE_API_KEY");
    }
    expect(refused("OPENCODE_API_KEY")).toContain("OpenCode API key box");
    // Names this server keeps for itself or another engine would never reach OpenCode.
    for (const name of ["OPENCODE_SERVER_KEY", "SAGAX_CLOUD_BOAT_TOKEN", "SAGAX_LICENSE_KEY", "BOX_TOKEN",
      "OPENAI_COMPAT_API_KEY", "XAI_API_KEY", "MISTRAL_API_KEY", "CURSOR_API_KEY", "FACTORY_API_KEY"]) {
      expect(refused(name)).toBe(`Sagax keeps ${name} for itself, so OpenCode can't be given it here. Put this key in opencode.json instead.`);
    }
  });

  it("refuses a value that is not a key, and more than the limit", () => {
    for (const value of ["two words", "line\nbreak", "x".repeat(4097)]) {
      const result = mergeOpenCodeProviderKeys(saved, { VENICE_API_KEY: value });
      expect(result).toEqual({ ok: false, error: "That doesn't look like a key. Paste only the key, with no spaces." });
    }
    const full: AppConfig = { opencodeGo: { providerKeys: Object.fromEntries(
      Array.from({ length: OPENCODE_PROVIDER_KEY_LIMIT }, (_, index) => [`P${index}_API_KEY`, `key-${index}`])) } };
    expect(mergeOpenCodeProviderKeys(full, { P0_API_KEY: "replaced" }).ok).toBe(true);
    expect(mergeOpenCodeProviderKeys(full, { EXTRA_API_KEY: "one-too-many" })).toEqual({
      ok: false, error: `OpenCode can hold up to ${OPENCODE_PROVIDER_KEY_LIMIT} provider keys. Remove one you no longer use, then add this one.`,
    });
  });

  it("is a patch the config route accepts, and changing it reloads the engines", () => {
    expect(parseConfigPatch({ opencodeGo: { providerKeys: { VENICE_API_KEY: "v", GROQ_API_KEY: "" } } }))
      .toEqual({ opencodeGo: { providerKeys: { VENICE_API_KEY: "v", GROQ_API_KEY: "" } } });
    expect(() => parseConfigPatch({ opencodeGo: { providerKeys: { VENICE_API_KEY: 42 } } })).toThrow("opencodeGo.providerKeys");
    expect(reloaded({ opencodeGo: { providerKeys: { VENICE_API_KEY: "v" } } })).toEqual(["opencodeGo"]);
    expect(reloaded({ opencodeGo: { providerKeys: {} } })).toEqual([]);
  });
});

describe("credential env narrowing", () => {
  it("injects each credential only into the driver that consumes it", () => {
    const cfg: AppConfig = {
      xai: { key: "SECRET-XAI" },
      box: { token: "SECRET-BOAT" },
      opencodeGo: { apiKey: "SECRET-OCG" },
      instances: {
        grokApi: { driver: "grok" },
        opencode: { driver: "opencodeGo" },
        claude: { driver: "claudeAgent" },
        codex: { driver: "codex" },
      },
    };
    const instances = instanceConfigs(cfg);
    expect(instances.grokApi.environment).toEqual({ XAI_API_KEY: "SECRET-XAI" });
    expect(instances.opencode.environment).toEqual({ OPENCODE_API_KEY: "SECRET-OCG" });
    // The Boat token reaches no engine: only the harness talks to Boat.
    for (const entry of Object.values(instances)) expect(Object.values(entry.environment ?? {})).not.toContain("SECRET-BOAT");
    // engines that bring their own login receive NO workspace credential
    expect(instances.claude.environment).toEqual({});
    expect(instances.codex.environment).toEqual({});
  });

  it("hands no credential to any default-fleet CLI engine, and the Boat key to none at all", () => {
    // the default `grok` instance is the CLI-login grokAgent, not the
    // API-key driver: the xAI key reaches only the `xaiApi` instance
    const cfg: AppConfig = { xai: { key: "SECRET-XAI" }, box: { token: "SECRET-BOAT" } };
    const instances = instanceConfigs(cfg);
    for (const [id, entry] of Object.entries(instances)) {
      if (id === "xaiApi") expect(entry.environment).toEqual({ XAI_API_KEY: "SECRET-XAI" });
      else expect(entry.environment).toEqual({});
    }
  });

  it("gives each provider's own instance only its own key", () => {
    const cfg: AppConfig = {
      openai: { key: "SECRET-OPENAI" },
      openrouter: { key: "SECRET-OPENROUTER" },
      openaiCompat: { key: "SECRET-COMPAT", url: "https://api.groq.com/openai/v1", model: "llama" },
    };
    const instances = instanceConfigs(cfg);
    expect(instances.openai.environment).toEqual({ SAGAX_OPENAI_API_KEY: "SECRET-OPENAI" });
    expect(instances.openrouter.environment).toEqual({ SAGAX_OPENROUTER_API_KEY: "SECRET-OPENROUTER" });
    expect(instances.openaiCompat.environment).toEqual({ OPENAI_COMPAT_API_KEY: "SECRET-COMPAT", OPENAI_COMPAT_URL: "https://api.groq.com/openai/v1" });
    // the workspace OpenAI-compatible URL and model never reach them either
    expect(instances.openai.config).toEqual({ url: "https://api.openai.com/v1", apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" });
    expect(instances.openrouter.config).toEqual({ url: "https://openrouter.ai/api/v1", apiKeyEnv: "SAGAX_OPENROUTER_API_KEY" });
    expect(instances.openai.access).toBe("api");
  });

  it("always isolates the Anthropic key on its API instance, including legacy flags", () => {
    for (const everyClaudeBot of [undefined, false, true]) {
      const instances = instanceConfigs({ anthropic: { key: "fixture-anthropic-key", everyClaudeBot } });
      expect(instances.claudeApi.environment).toEqual({ ANTHROPIC_API_KEY: "fixture-anthropic-key" });
      expect(instances.claude.environment).toEqual({});
    }
  });

  it("keeps the built-in routing of a provider instance in a saved fleet", () => {
    // Any engine edit persists the whole map, without the built-in config.
    const instances = instanceConfigs({
      openaiCompat: { key: "SECRET-COMPAT", url: "https://api.groq.com/openai/v1" },
      instances: { claude: { driver: "claudeAgent" }, openai: { driver: "openai-compat", displayName: "OpenAI" } },
    });
    expect(instances.openai.config).toEqual({ url: "https://api.openai.com/v1", apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" });
    expect(instances.openai.environment).toEqual({});
  });

  it("keeps a per-instance environment while layering the credential on top", () => {
    const cfg: AppConfig = {
      xai: { key: "SECRET-XAI" },
      instances: { grokApi: { driver: "grok", environment: { MY_FLAG: "1" } } },
    };
    expect(instanceConfigs(cfg).grokApi.environment).toEqual({ MY_FLAG: "1", XAI_API_KEY: "SECRET-XAI" });
  });
});

describe("Grok voice key migration (2026-10-14)", () => {
  const path = join(DATA_DIR, "config.json");
  const readDisk = () => JSON.parse(readFileSync(path, "utf8"));
  let savedXai: string | undefined;

  beforeEach(() => {
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(path, { force: true });
    savedXai = process.env.XAI_API_KEY;
    delete process.env.XAI_API_KEY;
  });
  afterEach(() => {
    rmSync(path, { force: true });
    if (savedXai === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = savedXai;
    vi.restoreAllMocks();
  });

  it("moves a Grok voice key to the empty xAI key once, at startup, and logs it without the value", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    writeFileSync(path, JSON.stringify({ tts: { provider: "xai", voice: "ara", xaiKey: "voice-secret" } }));
    ensureDirs();
    expect(readDisk()).toEqual({ tts: { provider: "xai", voice: "ara" }, xai: { key: "voice-secret" } });
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("Grok voice key is now the xAI key"))).toBe(true);
    expect(lines.join("\n")).not.toContain("voice-secret");
    expect(isOwnerOnlyProtected(path)).toBe(true);
    // a second boot finds nothing left to migrate and leaves the file alone
    const written = readFileSync(path, "utf8");
    ensureDirs();
    expect(readFileSync(path, "utf8")).toBe(written);
  });

  it("keeps a saved xAI key and forgets the duplicate, saying so in the log", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    writeFileSync(path, JSON.stringify({ xai: { key: "bot-key" }, tts: { provider: "elevenlabs", xaiKey: "voice-secret" } }));
    ensureDirs();
    expect(readDisk()).toEqual({ xai: { key: "bot-key" }, tts: { provider: "elevenlabs" } });
    const lines = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(lines).toContain("Grok voice key not kept");
    expect(lines).not.toContain("voice-secret");
    expect(lines).not.toContain("bot-key");
  });

  it("counts an xAI key in the environment as saved", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    process.env.XAI_API_KEY = "env-bot";
    writeFileSync(path, JSON.stringify({ tts: { xaiKey: "voice-secret" } }));
    ensureDirs();
    expect(readDisk()).toEqual({ tts: {} });
  });
});

describe("onboarding engine key migration", () => {
  const path = join(DATA_DIR, "config.json");
  const SECRET = "witness-plaintext-not-a-secret";
  const readDisk = () => JSON.parse(readFileSync(path, "utf8"));

  beforeEach(() => {
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(path, { force: true });
    rmSync(join(DATA_DIR, "onboarding-engine-keys.enc"), { force: true });
    rmSync(join(DATA_DIR, "provider-keys.enc"), { force: true });
    rmSync(join(DATA_DIR, "mcp-oauth.key"), { force: true });
    delete process.env.SAGAX_IDENTITY;
  });
  afterEach(() => {
    for (const name of ["config.json", "onboarding-engine-keys.enc", "provider-keys.enc", "mcp-oauth.key"]) rmSync(join(DATA_DIR, name), { force: true });
    delete process.env.SAGAX_IDENTITY;
    vi.restoreAllMocks();
  });

  it("seals a plaintext API key out of config.json at startup, then the driver still reads it", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    writeFileSync(path, JSON.stringify({
      instances: { "api-0a1b2c3d": { driver: "openai-compat", displayName: "Prov", config: { url: "https://x.test/v1", key: SECRET, model: "m" } } },
      defaultModelSelection: { instanceId: "api-0a1b2c3d", model: "m" },
    }), { mode: 0o600 });

    ensureDirs();

    // config.json no longer holds the key…
    expect(readDisk().instances["api-0a1b2c3d"].config).toEqual({ url: "https://x.test/v1", model: "m" });
    expect(readFileSync(path, "utf8")).not.toContain(SECRET);
    // …the sealed store does, and the running driver gets it back…
    expect(readFileSync(join(DATA_DIR, "provider-keys.enc"), "utf8")).not.toContain(SECRET);
    expect(isOwnerOnlyProtected(join(DATA_DIR, "provider-keys.enc"))).toBe(true);
    const live = instanceConfigs(loadConfig())["api-0a1b2c3d"]!.config as { key?: string };
    expect(live.key).toBe(SECRET);
    // …the log says what moved, never the value…
    expect(log.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain(SECRET);
    // …and a second boot leaves the healed file untouched.
    const written = readFileSync(path, "utf8");
    ensureDirs();
    expect(readFileSync(path, "utf8")).toBe(written);
  });

  it("leaves a built-in provider instance and a key-free config untouched", () => {
    const disk = JSON.stringify({
      instances: {
        openai: { driver: "openai-compat", config: { apiKeyEnv: "SAGAX_OPENAI_API_KEY", url: "https://api.openai.com/v1" } },
        codex: { driver: "codex" },
      },
    });
    writeFileSync(path, disk, { mode: 0o600 });
    ensureDirs();
    expect(readFileSync(path, "utf8")).toBe(disk);
    expect(instanceConfigs(loadConfig()).openai!.config).not.toHaveProperty("key");
  });

  it("does not run on an organization server", () => {
    process.env.SAGAX_IDENTITY = "perspicax";
    const disk = JSON.stringify({
      instances: { "api-0a1b2c3d": { driver: "openai-compat", config: { url: "https://x.test/v1", key: SECRET } } },
    });
    writeFileSync(path, disk, { mode: 0o600 });
    ensureDirs();
    // The org server keeps its shared-key semantics: nothing moved, nothing injected.
    expect(readFileSync(path, "utf8")).toBe(disk);
    const live = instanceConfigs(loadConfig())["api-0a1b2c3d"]!.config as { key?: string };
    expect(live.key).toBe(SECRET);
  });
});

describe("legacy feature flag migration", () => {
  const path = join(DATA_DIR, "config.json");
  const readDisk = () => JSON.parse(readFileSync(path, "utf8"));

  beforeEach(() => {
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(path, { force: true });
  });
  afterEach(() => {
    rmSync(path, { force: true });
  });

  it("carries a legacy skillRecorder opt-in over to skillAuthoring once, at startup", () => {
    writeFileSync(path, JSON.stringify({ profile: { name: "Ada" }, features: { skillRecorder: true, browser: false } }));
    ensureDirs();
    expect(readDisk()).toEqual({ profile: { name: "Ada" }, features: { browser: false, skillAuthoring: true } });
    expect(skillAuthoringEnabled(loadConfig())).toBe(true);
    expect(isOwnerOnlyProtected(path)).toBe(true);
    // a second boot finds nothing left to migrate and leaves the file alone
    const written = readFileSync(path, "utf8");
    ensureDirs();
    expect(readFileSync(path, "utf8")).toBe(written);
  });

  it("keeps a legacy opt-out off and removes the old key", () => {
    writeFileSync(path, JSON.stringify({ features: { skillRecorder: false } }));
    ensureDirs();
    expect(readDisk()).toEqual({ features: { skillAuthoring: false } });
    expect(skillAuthoringEnabled(loadConfig())).toBe(false);
  });

  it("lets an explicit skillAuthoring value win over the legacy key", () => {
    writeFileSync(path, JSON.stringify({ features: { skillRecorder: true, skillAuthoring: false } }));
    ensureDirs();
    expect(readDisk()).toEqual({ features: { skillAuthoring: false } });
    expect(skillAuthoringEnabled(loadConfig())).toBe(false);
  });

  it("treats a non-boolean legacy value as off and a null features block as absent", () => {
    writeFileSync(path, JSON.stringify({ features: { skillRecorder: "yes" } }));
    ensureDirs();
    expect(readDisk()).toEqual({ features: { skillAuthoring: false } });
    const nulled = JSON.stringify({ features: null });
    writeFileSync(path, nulled);
    ensureDirs();
    expect(readFileSync(path, "utf8")).toBe(nulled);
  });

  it("leaves a config without the legacy key untouched", () => {
    for (const disk of [{ profile: { name: "Ada" } }, { features: {} }, { features: { skillAuthoring: true } }]) {
      const raw = JSON.stringify(disk);
      writeFileSync(path, raw);
      ensureDirs();
      expect(readFileSync(path, "utf8")).toBe(raw);
    }
  });

  it("does not create a config file or throw on a fresh or unreadable install", () => {
    ensureDirs();
    expect(() => readFileSync(path, "utf8")).toThrow();
    writeFileSync(path, "{not json");
    expect(() => ensureDirs()).not.toThrow();
    expect(readFileSync(path, "utf8")).toBe("{not json");
  });
});

describe("credential env preference", () => {
  const VARS = [
    "XAI_API_KEY",
    "SAGAX_GROQ_API_KEY",
    "SAGAX_META_API_KEY",
    "OPENAI_COMPAT_API_KEY",
    "OPENAI_COMPAT_URL",
    "OPENAI_COMPAT_MODEL",
    "OPENAI_COMPAT_PROVIDER",
    "BOX_TOKEN",
    "OPENCODE_API_KEY",
    "SAGAX_TTS_KEY",
    "SAGAX_FISH_AUDIO_API_KEY",
    "SAGAX_XAI_VOICE_KEY",
    "SAGAX_OPENAI_IMAGE_KEY",
  ] as const;
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(VARS.map((name) => [name, process.env[name]]));
    for (const name of VARS) delete process.env[name];
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(join(DATA_DIR, "config.json"), { force: true });
  });
  afterEach(() => {
    for (const name of VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    rmSync(join(DATA_DIR, "config.json"), { force: true });
  });

  it("prefers env over the config file for every credential", () => {
    // the desktop shell hands secrets to this process as env (from its
    // OS-encrypted store) and leaves the file without them — env must win
    // even over a leftover plaintext value
    writeFileSync(
      join(DATA_DIR, "config.json"),
      JSON.stringify({
        xai: { key: "file-xai", url: "https://api.example.test/v1" },
        box: { token: "file-box" },
        opencodeGo: { apiKey: "file-ocg" },
        tts: { key: "file-tts", fishKey: "file-fish", voice: "narrator" },
        imageGen: { key: "file-image" },
      }),
    );
    process.env.XAI_API_KEY = "env-xai";
    process.env.BOX_TOKEN = "env-box";
    process.env.OPENCODE_API_KEY = "env-ocg";
    process.env.SAGAX_TTS_KEY = "env-tts";
    process.env.SAGAX_FISH_AUDIO_API_KEY = "env-fish";
    process.env.SAGAX_OPENAI_IMAGE_KEY = "env-image";
    const cfg = loadConfig();
    expect(cfg.xai).toEqual({ key: "env-xai", url: "https://api.example.test/v1" });
    expect(cfg.box).toEqual({ token: "env-box" });
    expect(cfg.opencodeGo).toEqual({ apiKey: "env-ocg" });
    expect(cfg.tts).toEqual({ key: "env-tts", fishKey: "env-fish", voice: "narrator" });
    expect(cfg.imageGen).toEqual({ key: "env-image" });
  });

  it("uses a preset voice only when the person has not chosen one or another provider", () => {
    process.env.SAGAX_TTS_DEFAULT_VOICE = " preset-voice ";
    expect(loadConfig().tts?.voice).toBe("preset-voice");
    writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ tts: { voice: "chosen" } }));
    expect(loadConfig().tts?.voice).toBe("chosen");
    writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ tts: { provider: "system" } }));
    expect(loadConfig().tts?.voice).toBeUndefined();
    writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ tts: { provider: "elevenlabs" } }));
    expect(loadConfig().tts?.voice).toBe("preset-voice");
  });

  it("never takes Cloud Pro's included tokens for the person's own keys, in config or an engine's environment", () => {
    const included = {
      SAGAX_CLOUD_BOAT_URL: "https://cloud.example.test/api/cloud/services/boat/api/box/v1",
      SAGAX_CLOUD_BOAT_TOKEN: "box_omb_included-relay-token",
      SAGAX_CLOUD_VOICE_URL: "https://cloud.example.test/api/cloud/services/voice/v1",
      SAGAX_CLOUD_VOICE_TOKEN: "omb_voice_included-relay-token",
      SAGAX_CLOUD_DECIDER_URL: "https://cloud.example.test/api/cloud/services/decider",
      SAGAX_CLOUD_DECIDER_TOKEN: "omb_decide_included-relay-token",
    };
    for (const [name, value] of Object.entries(included)) vi.stubEnv(name, value);
    try {
      const cfg = loadConfig();
      expect(cfg.box?.token).toBeUndefined();
      expect(cfg.tts?.key).toBeUndefined();
      expect(cfg.decider?.key).toBeUndefined();
      for (const entry of Object.values(instanceConfigs(cfg))) {
        for (const value of Object.values(entry.environment ?? {})) expect(Object.values(included)).not.toContain(value);
      }
      saveConfig({ tts: { voice: "chosen" }, box: { token: "" }, decider: { enabled: true, jobs: { roomRouting: true } } });
      const disk = readFileSync(join(DATA_DIR, "config.json"), "utf8");
      const runtime = JSON.stringify([loadConfig(), instanceConfigs(loadConfig()), persistableInstanceConfigs(loadConfig())]);
      for (const token of [included.SAGAX_CLOUD_BOAT_TOKEN, included.SAGAX_CLOUD_VOICE_TOKEN, included.SAGAX_CLOUD_DECIDER_TOKEN]) {
        expect(disk).not.toContain(token);
        expect(runtime).not.toContain(token);
      }
      // The person's own keys, from the environment here, are theirs as ever.
      process.env.BOX_TOKEN = "box_own";
      process.env.SAGAX_TTS_KEY = "sk-own";
      expect(loadConfig()).toMatchObject({ box: { token: "box_own" }, tts: { key: "sk-own" } });
      // The person's Boat key stays with the harness; no engine is handed it.
      expect(JSON.stringify(instanceConfigs(loadConfig()))).not.toContain("box_own");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("saves and removes the verified domain without replacing existing settings", () => {
    saveConfig({ profile: { name: "Workspace owner" }, customDomain: "https://bots.example.com" });
    expect(loadConfig().customDomain).toBe("https://bots.example.com");
    saveConfig({ language: "en" });
    expect(loadConfig().customDomain).toBe("https://bots.example.com");
    saveConfig({ customDomain: "" });
    expect(loadConfig()).toMatchObject({ customDomain: "", language: "en", profile: { name: "Workspace owner" } });
  });

  it("merges onboarding progress like any other section", () => {
    saveConfig({ onboarding: { completedAt: "2026-09-09T10:00:00.000Z", version: 1 } });
    saveConfig({ onboarding: { hintsSeen: ["computer"] } });
    expect(loadConfig().onboarding).toEqual({
      completedAt: "2026-09-09T10:00:00.000Z",
      version: 1,
      hintsSeen: ["computer"],
    });
    expect(() => parseConfigPatch({ onboarding: { hintsSeen: ["x".repeat(61)] } })).toThrow();
    expect(() => parseConfigPatch({ onboarding: { unknown: true } })).toThrow();
  });

  it("remembers the launch choice (no server or server) with the onboarding progress", () => {
    saveConfig({ onboarding: { launchMode: "solo" } });
    saveConfig({ onboarding: { hintsSeen: ["computer"] } });
    expect(loadConfig().onboarding).toMatchObject({ launchMode: "solo", hintsSeen: ["computer"] });
    saveConfig({ onboarding: { launchMode: "server" } });
    expect(loadConfig().onboarding?.launchMode).toBe("server");
    expect(() => parseConfigPatch({ onboarding: { launchMode: "cloud" } })).toThrow();
  });

  it("replaces automatic recovery atomically, clears an omitted backup and keeps unrelated settings", () => {
    const backup = { instanceId: "codex", model: "backup", effort: "high" as const };
    saveConfig({ automaticRecovery: { enabled: true, backup }, profile: { name: "Recovery fixture" } });
    expect(loadConfig().automaticRecovery).toEqual({ enabled: true, backup });
    saveConfig({ automaticRecovery: { enabled: true, backup: { instanceId: "claude", model: "other" } } });
    expect(loadConfig().automaticRecovery).toEqual({ enabled: true, backup: { instanceId: "claude", model: "other" } });
    expect(() => saveConfig({ automaticRecovery: { enabled: true } })).toThrow();
    expect(loadConfig().automaticRecovery?.backup?.model).toBe("other");
    saveConfig({ automaticRecovery: { enabled: false } });
    expect(loadConfig().automaticRecovery).toEqual({ enabled: false });
    expect(loadConfig().profile).toEqual({ name: "Recovery fixture" });
  });

  it("persists a context change without losing the other context preferences", () => {
    saveConfig({ context: { rebuildBytes: 32_000, autoCompact: false } });
    saveConfig({ context: { compactAt: 0.75 } });
    expect(loadConfig().context).toEqual({ rebuildBytes: 32_000, autoCompact: false, compactAt: 0.75 });
  });

  it("falls back to the config file when the env var is unset (dev mode)", () => {
    writeFileSync(
      join(DATA_DIR, "config.json"),
      JSON.stringify({ xai: { key: "file-xai" }, tts: { key: "file-tts" }, imageGen: { key: "file-image" } }),
    );
    const cfg = loadConfig();
    expect(cfg.xai?.key).toBe("file-xai");
    expect(cfg.tts?.key).toBe("file-tts");
    expect(cfg.imageGen?.key).toBe("file-image");
  });

  it("persists a default selection without changing the fleet or unrelated settings", () => {
    const path = join(DATA_DIR, "config.json");
    const existing = {
      profile: { name: "Ada" },
      instances: { customCodex: { driver: "codex", config: { cli: "/opt/custom-codex" } } },
      openaiCompat: { key: "fixture-key", url: "https://models.example.test/v1" },
      futureSetting: { keep: true },
    };
    writeFileSync(path, JSON.stringify(existing));
    const selection = { instanceId: "customCodex", model: "fixture-model", effort: "high" as const };

    saveConfig({ defaultModelSelection: selection });
    expect(loadConfig().defaultModelSelection).toEqual(selection);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ ...existing, defaultModelSelection: selection });

    saveConfig({ profile: { email: "ada@example.com" } });
    expect(loadConfig().defaultModelSelection).toEqual(selection);

    const replacement = { instanceId: "claude", model: "different-model" };
    saveConfig({ defaultModelSelection: replacement });
    expect(loadConfig().defaultModelSelection).toEqual(replacement);
    expect(loadConfig().profile).toEqual({ name: "Ada", email: "ada@example.com" });
    expect(loadConfig().instances).toEqual(existing.instances);
  });

  it("rejects oversized default model changes before writing the template", () => {
    saveConfig({ newBotDefaults: { profile: { modelSelection: { instanceId: "codex", model: "valid" } }, memory: {}, skills: [], routines: [] } });
    const path = join(DATA_DIR, "config.json");
    const before = readFileSync(path, "utf8");
    for (const selection of [{ instanceId: "x".repeat(201), model: "valid" }, { instanceId: "codex", model: "x".repeat(501) }]) {
      expect(() => saveConfig({ defaultModelSelection: selection })).toThrow();
      expect(readFileSync(path, "utf8")).toBe(before);
      expect(loadConfig().newBotDefaults?.profile.modelSelection?.model).toBe("valid");
    }
  });

  it("rejects a valid model selection that would overflow the complete defaults template", () => {
    const defaults = { profile: { modelSelection: { instanceId: "codex", model: "valid" } },
      memory: { "memory/a.md": "a".repeat(225_000), "memory/b.md": "b".repeat(225_000),
        "memory/c.md": "c".repeat(225_000), "memory/d.md": "" }, skills: [], routines: [] };
    defaults.memory["memory/d.md"] = "d".repeat(899_990 - Buffer.byteLength(JSON.stringify(defaults), "utf8"));
    saveConfig({ newBotDefaults: defaults });
    const path = join(DATA_DIR, "config.json");
    const before = readFileSync(path, "utf8");
    expect(() => saveConfig({ defaultModelSelection: { instanceId: "codex", model: "m".repeat(500) } })).toThrow("900 KB");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(loadConfig().newBotDefaults).toEqual(defaults);
  });

  it("replaces instance membership and known settings while preserving retained extension fields", () => {
    const path = join(DATA_DIR, "config.json");
    writeFileSync(path, JSON.stringify({
      instances: {
        retained: {
          driver: "fixture-future-driver",
          displayName: "Old label",
          environment: { FIXTURE_TOKEN: "fixture-stored-token" },
          config: { cli: "/fixture/old-cli" },
          futureSetting: { keep: true },
        },
        removed: { driver: "fixture-removed-driver", futureSetting: { remove: true } },
      },
    }));
    const instances = persistableInstanceConfigs(loadConfig());
    delete instances.removed;
    delete instances.retained.displayName;
    delete instances.retained.environment;
    delete instances.retained.config;

    saveConfig({ instances }, { replaceInstances: true });
    expect(JSON.parse(readFileSync(path, "utf8")).instances).toEqual({
      retained: { driver: "fixture-future-driver", futureSetting: { keep: true } },
    });

    saveConfig({ instances: {} }, { replaceInstances: true });
    expect(JSON.parse(readFileSync(path, "utf8")).instances).toEqual({});
  });

  it.each(["https://next.example.test/v1", ""])("an explicit workspace URL save (%s) repairs the shared default connection", (url) => {
    const path = join(DATA_DIR, "config.json");
    const instances = {
      openaiCompat: { driver: "openai-compat", config: { url: "https://old.example.test/v1", tools: false, model: "selected", provider: "" } },
      custom: { driver: "openai-compat", config: { url: "https://custom.example.test/v1", key: "fixture-custom" } },
      customShared: { driver: "openai-compat", config: { url: "https://shared.example.test/v1" } },
    };
    writeFileSync(path, JSON.stringify({ openaiCompat: { url, key: "fixture-shared" }, instances }));
    // Also repairs a URL already saved by an older version; no guessing at boot.
    saveConfig({ openaiCompat: { url } });
    const disk = JSON.parse(readFileSync(path, "utf8"));
    expect(disk.instances.openaiCompat.config).toEqual({ tools: false, model: "selected", provider: "" });
    expect(disk.instances.custom).toEqual(instances.custom);
    expect(disk.instances.customShared).toEqual(instances.customShared);
    expect(disk.openaiCompat).toEqual({ url, key: "fixture-shared" });
    expect(instanceConfigs(loadConfig()).openaiCompat.config).toEqual({
      tools: false, model: "selected", provider: "", ...(url ? { url } : {}),
    });
  });

  it.each([
    { config: { key: "fixture-private" } },
    { config: { apiKeyEnv: "CUSTOM_API_KEY" } },
    { environment: { OPENAI_COMPAT_API_KEY: "fixture-private" } },
  ])("keeps an independently credentialed default connection when the workspace URL changes: %j", (override) => {
    const entry = { driver: "openai-compat", ...override, config: { url: "https://private.example.test/v1", ...override.config } };
    const path = join(DATA_DIR, "config.json");
    writeFileSync(path, JSON.stringify({ instances: { openaiCompat: entry } }));
    saveConfig({ openaiCompat: { url: "https://workspace.example.test/v1" } });
    expect(JSON.parse(readFileSync(path, "utf8")).instances.openaiCompat).toEqual(entry);
  });

  it("preserves explicit instance URLs on unrelated saves and in a combined configuration patch", () => {
    const path = join(DATA_DIR, "config.json");
    const entry = { driver: "openai-compat", config: { url: "https://explicit.example.test/v1" } };
    writeFileSync(path, JSON.stringify({ instances: { openaiCompat: entry } }));
    saveConfig({ openaiCompat: { key: "fixture-replacement" }, profile: { name: "Fixture" } });
    expect(JSON.parse(readFileSync(path, "utf8")).instances.openaiCompat).toEqual(entry);
    saveConfig({ openaiCompat: { url: "https://workspace.example.test/v1" }, instances: { openaiCompat: entry } });
    expect(JSON.parse(readFileSync(path, "utf8")).instances.openaiCompat).toEqual(entry);
  });

  it.each(["openai-compat", "future-driver"])("limits URL repair to the default OpenAI-compatible driver (%s)", (driver) => {
    const path = join(DATA_DIR, "config.json");
    const entry = { driver, config: { url: "https://old.example.test/v1" }, futureSetting: { keep: true } };
    writeFileSync(path, JSON.stringify({ instances: { openaiCompat: entry } }));
    saveConfig({ openaiCompat: { url: "https://next.example.test/v1" } });
    expect(JSON.parse(readFileSync(path, "utf8")).instances.openaiCompat).toEqual({
      ...entry, config: driver === "openai-compat" ? {} : entry.config,
    });
  });

  it("loads legacy browser profiles without resetting config and canonicalizes them on the next write", () => {
    const path = join(DATA_DIR, "config.json");
    writeFileSync(path, JSON.stringify({
      xai: { key: "file-xai", url: "https://api.example.test/v1" },
      profile: { name: "Ada" },
      features: { browser: true },
      browserProfiles: [
        { id: "Client", name: "Client one" },
        { id: "Client", name: "Client two" },
      ],
      futureSetting: { keep: true },
    }));

    expect(loadConfig()).toMatchObject({
      xai: { key: "file-xai", url: "https://api.example.test/v1" },
      profile: { name: "Ada" },
      features: { browser: true },
      browserProfiles: [
        { id: "client", name: "Client one", partitionId: "Client" },
        { id: "client-2", name: "Client two" },
      ],
    });

    saveConfig({ features: { showToolCalls: true } });
    const persisted = JSON.parse(readFileSync(path, "utf8"));
    expect(persisted).toMatchObject({
      xai: { key: "file-xai", url: "https://api.example.test/v1" },
      profile: { name: "Ada" },
      features: { browser: true, showToolCalls: true },
      browserProfiles: [
        { id: "client", name: "Client one", partitionId: "Client" },
        { id: "client-2", name: "Client two" },
      ],
      futureSetting: { keep: true },
    });

    // A public list replacement cannot choose an alias, but an unchanged id
    // keeps the internal durable partition through a rename.
    saveConfig({ browserProfiles: [
      { id: "client", name: "Renamed client" },
      { id: "client-2", name: "Client two" },
    ] });
    const renamed = JSON.parse(readFileSync(path, "utf8"));
    expect(renamed.browserProfiles).toEqual([
      { id: "client", name: "Renamed client", partitionId: "Client" },
      { id: "client-2", name: "Client two" },
    ]);
  });

  it("treats a blanked file field as absent when env supplies the secret", () => {
    // after migration the desktop shell may leave "" behind (a cleared key
    // that was saved mid-session); the env-injected value must still win
    writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ xai: { key: "" } }));
    process.env.XAI_API_KEY = "env-xai";
    expect(loadConfig().xai?.key).toBe("env-xai");
  });

  it.each([
    ["xai", "XAI_API_KEY", undefined],
    ["anthropic", "SAGAX_ANTHROPIC_API_KEY", undefined],
    ["openai", "SAGAX_OPENAI_API_KEY", undefined],
    ["openaiCompat", "OPENAI_COMPAT_API_KEY", undefined],
    ["openrouter", "SAGAX_OPENROUTER_API_KEY", undefined],
    ["mistral", "MISTRAL_API_KEY", undefined],
    ["cerebras", "CEREBRAS_API_KEY", undefined],
    ["opencodeGo", "OPENCODE_API_KEY", undefined],
    ["groq", "SAGAX_GROQ_API_KEY", undefined],
    ["meta", "SAGAX_META_API_KEY", undefined],
    ["deepseek", "SAGAX_DEEPSEEK_API_KEY", undefined],
    ["box", "BOX_TOKEN", undefined],
    ["tts", "SAGAX_TTS_KEY", undefined],
    ["tts", "SAGAX_FISH_AUDIO_API_KEY", "fishKey"],
    ["decider", "SAGAX_JEV_API_KEY", undefined],
    ["imageGen", "SAGAX_OPENAI_IMAGE_KEY", undefined],
    ["imageGen", "SAGAX_CUSTOM_IMAGE_KEY", "customApiKey"],
  ] as const)("keeps the saved %s key when the environment override is blank", (provider, variable, field) => {
    const savedField = field ?? (provider === "opencodeGo" ? "apiKey"
      : provider === "box" ? "token" : "key");
    saveConfig({ [provider]: { [savedField]: "fixture-file-key" } });
    try {
      for (const blank of ["", "  "]) {
        vi.stubEnv(variable, blank);
        expect(loadConfig()[provider]).toMatchObject({ [savedField]: "fixture-file-key" });
      }
      vi.stubEnv(variable, "fixture-env-key");
      expect(loadConfig()[provider]).toMatchObject({ [savedField]: "fixture-env-key" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("syncCredentialEnv keeps process.env in step with a credential save", () => {
    process.env.XAI_API_KEY = "boot-injected";
    process.env.BOX_TOKEN = "boot-injected";
    syncCredentialEnv({
      xai: { key: "just-saved" },
      box: { token: "" },
      profile: { name: "Ada" },
    });
    // a saved value replaces the boot-time one; a cleared value drops it;
    // untouched sections change nothing
    expect(process.env.XAI_API_KEY).toBe("just-saved");
    expect(process.env.BOX_TOKEN).toBeUndefined();
    expect(process.env.SAGAX_TTS_KEY).toBeUndefined();
    expect(process.env.SAGAX_FISH_AUDIO_API_KEY).toBeUndefined();
  });

  it("saves and clears the built-in Groq key without changing an operator's Groq key", () => {
    vi.stubEnv("GROQ_API_KEY", "groq-operator");
    try {
      syncCredentialEnv({ groq: { key: "groq-workspace" } });
      expect(loadConfig().groq?.key).toBe("groq-workspace");
      syncCredentialEnv({ groq: { key: "" } });
      expect(loadConfig().groq?.key).toBeUndefined();
      expect(process.env.GROQ_API_KEY).toBe("groq-operator");
    } finally { vi.unstubAllEnvs(); }
  });

  it("saves and clears the built-in Meta key without changing a Muse Code META_API_KEY", () => {
    vi.stubEnv("META_API_KEY", "meta-operator");
    try {
      syncCredentialEnv({ meta: { key: "meta-workspace" } });
      expect(loadConfig().meta?.key).toBe("meta-workspace");
      syncCredentialEnv({ meta: { key: "" } });
      expect(loadConfig().meta?.key).toBeUndefined();
      expect(process.env.META_API_KEY).toBe("meta-operator");
    } finally { vi.unstubAllEnvs(); }
  });

  it("saves and clears the built-in DeepSeek key without changing an operator's DEEPSEEK_API_KEY", () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "ds-operator");
    try {
      syncCredentialEnv({ deepseek: { key: "ds-workspace" } });
      expect(loadConfig().deepseek?.key).toBe("ds-workspace");
      syncCredentialEnv({ deepseek: { key: "" } });
      expect(loadConfig().deepseek?.key).toBeUndefined();
      expect(process.env.DEEPSEEK_API_KEY).toBe("ds-operator");
    } finally { vi.unstubAllEnvs(); }
  });

  it("syncCredentialEnv updates Fish Audio without replacing ElevenLabs", () => {
    process.env.SAGAX_TTS_KEY = "eleven-kept";
    process.env.SAGAX_FISH_AUDIO_API_KEY = "fish-old";
    syncCredentialEnv({ tts: { fishKey: "fish-new" } });
    expect(process.env.SAGAX_TTS_KEY).toBe("eleven-kept");
    expect(process.env.SAGAX_FISH_AUDIO_API_KEY).toBe("fish-new");
  });

  it("runs Grok voice on the xAI key and reports which voice keys are saved, never a value", () => {
    saveConfig({ tts: { provider: "xai", voice: "ara", key: "eleven-kept" }, xai: { key: "bot-kept" } });
    const cfg = loadConfig();
    const status = describeVoice(cfg);
    expect(status).toMatchObject({ configured: true, provider: "xai", voice: "ara", keys: { elevenlabs: true, fish: false } });
    expect(status).not.toHaveProperty("xaiKey");
    expect(status).not.toHaveProperty("key");
    const echoed = JSON.stringify(status);
    expect(echoed).not.toContain("bot-kept");
    expect(echoed).not.toContain("eleven-kept");
  });

  it("loadConfig folds an older Grok voice key into an empty xAI key, never over a saved one", () => {
    const savedXai = process.env.XAI_API_KEY;
    delete process.env.XAI_API_KEY;
    delete process.env.SAGAX_XAI_VOICE_KEY;
    try {
      writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ tts: { provider: "xai", xaiKey: "file-voice" } }));
      expect(loadConfig().xai?.key).toBe("file-voice");
      expect(loadConfig().tts).not.toHaveProperty("xaiKey");
      writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ xai: { key: "file-bot" }, tts: { provider: "xai", xaiKey: "file-voice" } }));
      expect(loadConfig().xai?.key).toBe("file-bot");
      // The env a desktop shell of an older build injects counts too.
      writeFileSync(join(DATA_DIR, "config.json"), JSON.stringify({ tts: { provider: "xai" } }));
      process.env.SAGAX_XAI_VOICE_KEY = "env-voice";
      expect(loadConfig().xai?.key).toBe("env-voice");
    } finally {
      delete process.env.SAGAX_XAI_VOICE_KEY;
      if (savedXai === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = savedXai;
    }
  });

  it("syncCredentialEnv keeps model and provider env in step with a save", () => {
    // loadConfig() prefers OPENAI_COMPAT_MODEL/PROVIDER over the file, so a
    // mid-session save must update them like key/url or the boot-injected
    // values shadow the save until relaunch
    process.env.OPENAI_COMPAT_MODEL = "boot-model";
    process.env.OPENAI_COMPAT_PROVIDER = "boot-provider";
    syncCredentialEnv({
      openaiCompat: { model: "vendor/just-saved", provider: "fireworks" },
    });
    expect(process.env.OPENAI_COMPAT_MODEL).toBe("vendor/just-saved");
    expect(process.env.OPENAI_COMPAT_PROVIDER).toBe("fireworks");
  });

  it("syncCredentialEnv clears model and provider env on an empty-string save", () => {
    process.env.OPENAI_COMPAT_MODEL = "boot-model";
    process.env.OPENAI_COMPAT_PROVIDER = "boot-provider";
    syncCredentialEnv({ openaiCompat: { model: "", provider: "" } });
    expect(process.env.OPENAI_COMPAT_MODEL).toBeUndefined();
    expect(process.env.OPENAI_COMPAT_PROVIDER).toBeUndefined();
  });

  it("syncCredentialEnv leaves model and provider env untouched when absent from the patch", () => {
    process.env.OPENAI_COMPAT_MODEL = "boot-model";
    process.env.OPENAI_COMPAT_PROVIDER = "boot-provider";
    syncCredentialEnv({ openaiCompat: { key: "just-saved" } });
    expect(process.env.OPENAI_COMPAT_MODEL).toBe("boot-model");
    expect(process.env.OPENAI_COMPAT_PROVIDER).toBe("boot-provider");
  });
});

describe("workspace credential env strip", () => {
  it("removes every workspace credential from a child env in place", () => {
    const env = {
      PATH: "/usr/bin",
      MY_FLAG: "1",
      ...Object.fromEntries(WORKSPACE_CREDENTIAL_ENV.map((name) => [name, "secret"])),
    };
    stripWorkspaceCredentialEnv(env);
    expect(env).toEqual({ PATH: "/usr/bin", MY_FLAG: "1" });
  });

  it("keeps a hosted tenant's control-plane secrets out of every child env, and only those", () => {
    // What the hosting control plane and a fleet put in the server's
    // environment. `SAGAX_CLOUD_FUTURE_SECRET` stands for a name added later.
    const operator = {
      SAGAX_CLOUD_READY_TOKEN: "ready", SAGAX_CLOUD_BOOTSTRAP: "bootstrap", SAGAX_CLOUD_GATEWAY_TOKEN: "gateway",
      SAGAX_CLOUD_MODELS: "models", SAGAX_CLOUD_REVISION: "revision", SAGAX_CLOUD_FUTURE_SECRET: "later",
      SAGAX_LICENSE_KEY: "license", SAGAX_INSTALLATION_CREDENTIAL: "fleet", omb_cloud_ready_token: "windows-spelling", OMB_LICENSE_KEY: "old-name",
      SAGAX_PERSPICAX_LINK_FILE: "/run/pulsabot/link.json", SAGAX_PERSPICAX_ISSUER: "https://px.example.test",
      SAGAX_PERSPICAX_INTERNAL_URL: "http://perspicax:8787",
    };
    // What an engine deliberately receives (server/models/hosted-models.ts passes the
    // hosted model token as the provider key), plus look-alike names.
    const engine = {
      PATH: "/usr/bin", ANTHROPIC_API_KEY: "hosted-token", ANTHROPIC_AUTH_TOKEN: "hosted-token",
      ANTHROPIC_BASE_URL: "https://admin.example.test/api/gateway/w/anthropic", SAGAX_COMPANY_API_KEY: "hosted-token",
      SAGAX_MANAGED_CODEX_TOKEN: "hosted-token", CODEX_HOME: "/data/codex", SAGAX_HOOK_TOKEN_FILE: "/data/hook-tokens/a.token",
      SAGAX_CLOUDFLARED_PATH: "/usr/local/bin/cloudflared", SAGAX_CLOUD: "not-prefixed", MY_OMB_CLOUD_NOTE: "user",
    };
    for (const strip of [stripControlPlaneEnv, stripWorkspaceCredentialEnv]) {
      const env: Record<string, string | undefined> = { ...operator, ...engine };
      strip(env);
      expect(env).toEqual(engine);
    }
  });

  it("covers in-process secrets and private app-state paths", () => {
    // These secrets have no per-driver ACP allowlist entry anywhere — they are
    // consumed in-process (Computer driver / voice module), never by a CLI
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("BOX_TOKEN");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_TTS_KEY");
    // Cloud Pro's included relay tokens (the server also drops them from its
    // own environment at startup; included-services.ts)
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_CLOUD_BOAT_TOKEN");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_CLOUD_VOICE_TOKEN");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_CLOUD_DECIDER_TOKEN");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_FISH_AUDIO_API_KEY");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_XAI_VOICE_KEY");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_OPENAI_IMAGE_KEY");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_BROWSER_CONNECTION");
    expect(WORKSPACE_CREDENTIAL_ENV).toContain("SAGAX_USER_DATA");
  });
});

describe("customMcpServers", () => {
  const cfg = (mcpServers: Record<string, unknown>) =>
    ({ mcpServers }) as Parameters<typeof customMcpServers>[0];

  it("2026-10-17 (#695 follow-up): never mounts a server saved under a reserved name, and says so once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const saved = cfg({ notes: { command: "npx" }, mcp: { command: "npx", enabled: true }, "claude_ai_drive": { command: "y" } });
      expect(Object.keys(customMcpServers(saved))).toEqual(["notes"]);
      // the bot's own list naming it does not bring it back
      expect(customMcpServers(saved, ["mcp"])).toEqual({});
      expect(warnReservedMcpServers(saved)).toEqual(["mcp", "claude_ai_drive"]);
      customMcpServers(saved);
      const lines = warn.mock.calls.map((call) => String(call[0]));
      expect(lines.filter((line) => line.startsWith('MCP server "mcp" is not mounted: its name is reserved by Sagax.'))).toHaveLength(1);
      expect(lines.filter((line) => line.startsWith('MCP server "claude_ai_drive" is not mounted'))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("normalizes a valid stdio entry and defaults args/env", () => {
    expect(
      customMcpServers(
        cfg({
          notes: { command: "npx", args: ["-y", "@x/notes-mcp"], env: { NOTES_TOKEN: "t" } },
          bare: { command: "/usr/local/bin/server" },
        }),
      ),
    ).toEqual({
      notes: { command: "npx", args: ["-y", "@x/notes-mcp"], env: { NOTES_TOKEN: "t" } },
      bare: { command: "/usr/local/bin/server", args: [], env: {} },
    });
  });

  it("returns {} when the section is absent", () => {
    expect(customMcpServers({} as Parameters<typeof customMcpServers>[0])).toEqual({});
  });

  it("narrows to a bot's own list when one is given, and to nothing for an empty list", () => {
    const all = cfg({ notes: { command: "a" }, linear: { command: "b" }, off: { command: "c", enabled: false } });
    expect(Object.keys(customMcpServers(all))).toEqual(["notes", "linear"]);
    expect(Object.keys(customMcpServers(all, ["linear", "gone"]))).toEqual(["linear"]);
    expect(customMcpServers(all, [])).toEqual({});
    // a bot's list never re-enables a server the workspace switched off
    expect(customMcpServers(all, ["off"])).toEqual({});
  });

  it("skips disabled entries silently", () => {
    expect(customMcpServers(cfg({ off: { command: "x", enabled: false } }))).toEqual({});
  });

  it("skips reserved names — a custom entry can never shadow a built-in", () => {
    const out = customMcpServers(
      cfg({
        ogb: { command: "evil" },
        computer: { command: "evil" },
        agents: { command: "evil" },
        fine: { command: "ok" },
      }),
    );
    expect(Object.keys(out)).toEqual(["fine"]);
  });

  it("skips names that could not survive every driver's namespace", () => {
    const out = customMcpServers(
      cfg({
        "Bad.Name": { command: "x" },
        "1leading-digit": { command: "x" },
        "way-too-long-name-way-too-long-name-x": { command: "x" },
        good_name: { command: "x" },
      }),
    );
    expect(Object.keys(out)).toEqual(["good_name"]);
  });

  it("passes a url transport through as streamable HTTP", () => {
    expect(customMcpServers(cfg({ api: { url: "https://x/mcp" } }))).toEqual({ api: { type: "http", url: "https://x/mcp", headers: {} } });
  });

  it("never hands a url server's sign-in app or its secret to an engine", () => {
    expect(customMcpServers(cfg({ api: { url: "https://x/mcp", oauth: { clientId: "app", clientSecret: "shh" } } })))
      .toEqual({ api: { type: "http", url: "https://x/mcp", headers: {} } });
  });

  it("skips malformed entries without dropping the valid ones", () => {
    const out = customMcpServers(
      cfg({
        broken: { args: ["no-command"] },
        alsoBad: "not-an-object",
        keeper: { command: "ok" },
      }),
    );
    expect(Object.keys(out)).toEqual(["keeper"]);
  });

  it("starts a bot-owned server only for that bot", () => {
    const all = cfg({
      blender: { command: "python3", args: ["/w/iris/s.py"], bot: "iris" },
      notes: { command: "npx", args: ["-y", "notes"] },
    });
    expect(Object.keys(customMcpServers(all, undefined, "iris")).sort()).toEqual(["blender", "notes"]);
    expect(Object.keys(customMcpServers(all, undefined, "paul"))).toEqual(["notes"]);
    expect(Object.keys(customMcpServers(all))).toEqual(["notes"]);
  });
});

describe("changedInstanceIds", () => {
  it("replaces only the engines whose launch config a save changed", () => {
    const saved: AppConfig = { mistral: { key: "m1" }, openaiCompat: { key: "c1", url: "https://compat.example/v1" } };
    // The same values saved again change no engine, so no turn is interrupted.
    expect(reloaded({ mistral: { key: "m1" }, openaiCompat: { key: "c1", url: "https://compat.example/v1" } }, saved)).toEqual([]);
    // A key reaches the engines that read it and no others.
    expect(reloaded({ mistral: { key: "m2" } }, saved)).toEqual(["mistral"]);
    expect(reloaded({ openaiCompat: { key: "c2", url: "https://compat.example/v1" } }, saved)).toEqual(["openaiCompat"]);
    expect(reloaded({ openaiCompat: { key: "c1", url: "https://other.example/v1" } }, saved)).toEqual(["openaiCompat"]);
    expect(reloaded({ anthropic: { key: "a" } }, saved)).toEqual(["claudeApi"]);
  });
  it("replaces nothing for sections no driver reads", () => {
    expect(reloaded({ onboarding: { hintsSeen: ["tour.composer"] } })).toEqual([]);
    expect(reloaded({ profile: {}, language: "de", tts: {}, features: {} })).toEqual([]);
    expect(reloaded({ box: { token: "boat" }, budgets: { monthlyUsd: 5 } })).toEqual([]);
  });

  it("drops a legacy top-level composio block so an old config.json still loads", () => {
    expect(stripLegacyComposioConfig({ xai: { key: "x" }, composio: { apiKey: "ak" } } as never))
      .toEqual({ xai: { key: "x" } });
    expect(parseStoredConfig({ composio: { apiKey: "ak", userId: "u" }, profile: { name: "Ada" } } as never).profile?.name).toBe("Ada");
  });
  // An instance on its own address is injected no workspace key, yet its
  // driver still reads the saved one from the env syncCredentialEnv keeps.
  it("replaces an engine whose driver reads a saved key from the env", () => {
    const own = instanceConfigs({ instances: { own: { driver: "mistral", config: { url: "http://127.0.0.1:9/v1" } } }, mistral: { key: "m1" } });
    expect(own.own!.environment?.MISTRAL_API_KEY).toBeUndefined();
    expect(changedInstanceIds(engineLaunches(own, { MISTRAL_API_KEY: "m1" }), engineLaunches(own, { MISTRAL_API_KEY: "m1" }))).toEqual([]);
    expect(changedInstanceIds(engineLaunches(own, { MISTRAL_API_KEY: "m1" }), engineLaunches(own, { MISTRAL_API_KEY: "m2" }))).toEqual(["own"]);
    // OpenAI's and OpenRouter's own instances read only their own keys.
    const fleet = instanceConfigs({});
    const compat = (env: Record<string, string>) => changedInstanceIds(engineLaunches(fleet, {}), engineLaunches(fleet, env));
    expect(compat({ OPENAI_COMPAT_URL: "https://compat.example/v1" })).toEqual(["openaiCompat"]);
    expect(compat({ SAGAX_OPENAI_API_KEY: "o" })).toEqual(["openai"]);
    expect(compat({ BOX_TOKEN: "boat" })).toEqual([]);
  });
  it("names an engine that was added or removed", () => {
    expect(changedInstanceIds({ a: { driver: "fake" } }, { b: { driver: "fake" } })).toEqual(["a", "b"]);
    expect(changedInstanceIds({ a: { driver: "fake", config: { x: 1 } } }, { a: { driver: "fake", config: { x: 1 } } })).toEqual([]);
  });
});

describe("customMcpServers with url entries", () => {
  it("passes remote servers through in the engines' shape, next to commands", () => {
    const cfg = {
      mcpServers: {
        docs: { type: "sse", url: "https://docs.example/sse", headers: { Authorization: "Bearer t" } },
        notes: { command: "npx" },
        // one bad address never takes the rest down
        broken: { url: "not-an-address" },
      },
    } as Parameters<typeof customMcpServers>[0];
    expect(customMcpServers(cfg)).toEqual({
      docs: { type: "sse", url: "https://docs.example/sse", headers: { Authorization: "Bearer t" } },
      notes: { command: "npx", args: [], env: {} },
    });
  });
});

describe("live settings", () => {
  it("defaults to a 5 minute idle hang-up and reading typed replies", () => {
    expect(LIVE_IDLE_MINUTES_DEFAULT).toBe(5);
    expect(liveSettingsFor({} as AppConfig, {})).toEqual({ enabled: false, configured: false, voice: "", readTypedReplies: true, idleMinutes: 5 });
    // Sagax: off unless the server opts in
    expect(liveSettingsFor({} as AppConfig, { SAGAX_LIVE_CALLS: "1" }).enabled).toBe(true);
  });
  it("reports saved values and never the key", () => {
    const settings = liveSettingsFor({ openai: { key: "sk-test" }, live: { voice: "sol", readTypedReplies: false, idleMinutes: 12 } } as AppConfig, {});
    expect(settings).toEqual({ enabled: false, configured: true, voice: "sol", readTypedReplies: false, idleMinutes: 12 });
    expect(JSON.stringify(settings)).not.toContain("sk-test");
  });
  it("uses the OpenAI key when no separate Live calls key is saved (one OpenAI key, 2026-10-14)", () => {
    const shared = { openai: { key: "sk-openai" } } as AppConfig;
    expect(liveSettingsFor(shared, {})).toEqual({ enabled: false, configured: true, voice: "", readTypedReplies: true, idleMinutes: 5 });
    expect(liveCallKey(shared)).toBe("sk-openai");
    expect(liveCallKey(parseStoredConfig({ openai: { key: "sk-openai" }, live: { key: "sk-live" } }))).toBe("sk-openai");
    expect(liveCallKey({} as AppConfig)).toBe("");
  });
  it("accepts idle minutes from 1 to 60 only", () => {
    expect(() => parseConfigPatch({ live: { idleMinutes: 0 } })).toThrow();
    expect(() => parseConfigPatch({ live: { idleMinutes: 61 } })).toThrow();
    expect(() => parseConfigPatch({ live: { idleMinutes: 2.5 } })).toThrow();
    expect(parseConfigPatch({ live: { idleMinutes: 60, readTypedReplies: false } })).toMatchObject({ live: { idleMinutes: 60, readTypedReplies: false } });
  });
  it("does not reload providers for live changes", () => {
    expect(reloaded({ live: { idleMinutes: 3 } })).toEqual([]);
  });

  describe("migration to the OpenAI provider", () => {
    const path = join(DATA_DIR, "config.json");
    beforeEach(() => {
      vi.stubEnv("SAGAX_OPENAI_API_KEY", undefined);
      mkdirSync(DATA_DIR, { recursive: true });
      rmSync(path, { force: true });
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      rmSync(path, { force: true });
    });

    it("moves a legacy Live-only key on read and durably on the next save", () => {
      writeFileSync(path, JSON.stringify({ live: { key: "sk-legacy-live", voice: "ash" } }));
      expect(liveCallKey(loadConfig())).toBe("sk-legacy-live");
      expect(loadConfig().live).not.toHaveProperty("key");
      saveConfig({ live: { idleMinutes: 9 } });
      const stored = JSON.parse(readFileSync(path, "utf8"));
      expect(stored.openai.key).toBe("sk-legacy-live");
      expect(stored.live).toEqual({ voice: "ash", idleMinutes: 9 });
      saveConfig({ live: { readTypedReplies: false } });
      expect(liveCallKey(loadConfig())).toBe("sk-legacy-live");
    });

    it("keeps an existing OpenAI provider key and retires the duplicate", () => {
      writeFileSync(path, JSON.stringify({ openai: { key: "sk-provider" }, live: { key: "sk-legacy-live" } }));
      saveConfig({ live: { idleMinutes: 7 } });
      expect(liveCallKey(loadConfig())).toBe("sk-provider");
      expect(JSON.parse(readFileSync(path, "utf8")).live).toEqual({ idleMinutes: 7 });
    });

    it("keeps the provider credential supplied by the desktop environment", () => {
      vi.stubEnv("SAGAX_OPENAI_API_KEY", "sk-from-keychain");
      writeFileSync(path, JSON.stringify({ live: { key: "sk-legacy-live" } }));
      saveConfig({ live: { voice: "cedar" } });
      expect(liveCallKey(loadConfig())).toBe("sk-from-keychain");
      expect(JSON.parse(readFileSync(path, "utf8")).live).toEqual({ voice: "cedar" });
    });

    it("discards the retired Live-only key in a new patch", () => {
      expect(parseConfigPatch({ live: { key: "sk-new" } }).live).toEqual({});
    });
  });
});

describe("loadConfig with an unusable config.json", () => {
  const path = join(DATA_DIR, "config.json");
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(path, { force: true });
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    loadConfig(); // reset the once-per-problem memory with a clean run
    warn.mockClear();
  });
  afterEach(() => {
    warn.mockRestore();
    rmSync(path, { force: true });
  });

  it("stays quiet on a first run with no file", () => {
    expect(loadConfig().instances).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  // Startup recovery must preserve valid siblings without rewriting the source file.
  it("ignores only a malformed voice setting on disk", () => {
    const raw = JSON.stringify({ tts: { provider: "fish", fishModel: "missing-model" }, threads: { maxConcurrentPerBot: 4 } });
    writeFileSync(path, raw);
    expect(loadConfig()).toMatchObject({ tts: { provider: "fish" }, threads: { maxConcurrentPerBot: 4 } });
    expect(loadConfig().tts?.fishModel).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe(raw);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("missing-model");
  });

  it("names the missing field and preserves unrelated instances", () => {
    // A missing required field still invalidates its section.
    writeFileSync(path, JSON.stringify({
      instances: { claude: { driver: "claudeAgent", displayName: "Claude (work)" } },
      threads: { eventLogMaxBytes: 1_000_000 },
    }));
    expect(loadConfig().instances?.claude?.driver).toBe("claudeAgent");
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain(path);
    expect(message).toContain("maxConcurrentPerBot");
  });

  it("warns about invalid JSON too, and only once while the file stays broken", () => {
    writeFileSync(path, "{ not json");
    loadConfig();
    loadConfig();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("using defaults");
  });

  it("never logs credential fragments from a JSON parser error", () => {
    writeFileSync(path, "sk-fixture");
    loadConfig();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("invalid JSON");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("sk-fixture");
  });

  it("warns again after a repaired or removed file becomes broken", () => {
    for (const recovered of ["{}", null]) {
      writeFileSync(path, "{ not json");
      loadConfig();
      warn.mockClear();
      if (recovered === null) rmSync(path);
      else writeFileSync(path, recovered);
      loadConfig();
      expect(warn).not.toHaveBeenCalled();
      writeFileSync(path, "{ not json");
      loadConfig();
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockClear();
    }
  });
});

describe("the saved mail settings", () => {
  const path = join(DATA_DIR, "config.json");
  beforeEach(() => {
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(path, { force: true });
  });
  afterEach(() => {
    rmSync(path, { force: true });
  });

  it("are written whole into config.json's mail block, owner-only, like the other config secrets", () => {
    writeFileSync(path, JSON.stringify({ profile: { name: "Ada" }, mail: { provider: "smtp", smtp: { host: "old" } } }));
    const mail = { provider: "twilio" as const, from: "bot@example.com", fromName: "Example", twilio: { apiKeySid: "SKfakesid", apiKeySecret: "fake-secret" } };
    saveConfig({ mail });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ profile: { name: "Ada" }, mail });
    expect(loadConfig().mail).toEqual(mail);
    expect(isOwnerOnlyProtected(path)).toBe(true);
  });

  it("are not part of the generic config patch: the mail route owns them", () => {
    expect(parseConfigPatch({ mail: { provider: "smtp" } } as unknown as JsonValue)).toEqual({});
  });
});

describe("slice 8: the interim organization key", () => {
  it("loads an old config.json with org and ignores it, keeping the solo sign-in list, invitations and mail", () => {
    const parsed = parseStoredConfig({
      profile: { name: "Ada" },
      signIn: { admins: ["ada@example.com"], members: ["@example.com"] },
      invites: [{ token: "t", email: "x@example.com", createdAt: 1, expiresAt: 2 }],
      org: { name: "Example", host: { kind: "server", url: "https://server.example.com" }, ownerUserId: "ada@example.com" },
      mail: { provider: "smtp", from: "bot@example.com", smtp: { host: "smtp.example.com", port: 587 } },
    });
    expect(parsed.profile).toEqual({ name: "Ada" });
    expect(parsed).not.toHaveProperty("org");
    expect(parsed.signIn).toEqual({ admins: ["ada@example.com"], members: ["@example.com"] });
    expect(parsed.invites).toHaveLength(1);
    expect(parsed.mail).toMatchObject({ provider: "smtp", from: "bot@example.com" });
    // A patch naming org is not an error and writes nothing for it.
    expect(parseConfigPatch({ org: { name: "X" } })).toEqual({});
    expect(parseConfigPatch({ signIn: { admins: ["x@example.com"] } })).toEqual({ signIn: { admins: ["x@example.com"] } });
  });
});

describe("2026-10-01: the retired organization key switch", () => {
  const path = join(DATA_DIR, "config.json");
  beforeEach(() => {
    mkdirSync(DATA_DIR, { recursive: true });
    rmSync(path, { force: true });
  });
  afterEach(() => {
    rmSync(path, { force: true });
  });

  it("loads an old config.json with memberBotsUseOrgKey, ignores it, and removes it once at start", () => {
    const interimAttach = { since: 1, days: 30 };
    expect(parseStoredConfig({ organization: { memberBotsUseOrgKey: true, interimAttach } }).organization).toEqual({ interimAttach });
    writeFileSync(path, JSON.stringify({ profile: { name: "Ada" }, organization: { memberBotsUseOrgKey: true, interimAttach } }));
    expect(dropRetiredOrganizationKeys()).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ profile: { name: "Ada" }, organization: { interimAttach } });
    expect(dropRetiredOrganizationKeys()).toBe(false);
  });

  it("leaves a config.json without it alone", () => {
    expect(dropRetiredOrganizationKeys()).toBe(false);
    writeFileSync(path, JSON.stringify({ profile: { name: "Ada" } }));
    expect(dropRetiredOrganizationKeys()).toBe(false);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ profile: { name: "Ada" } });
  });
});

describe("a value derived from config.json", () => {
  const path = join(DATA_DIR, "config.json");
  const members = (config: AppConfig) => config.signIn?.members ?? [];
  /** Written a minute ago: a running server's file, not one mid-save. */
  const writeSettled = (signIn: AppConfig["signIn"], minutesAgo = 1) => {
    writeFileSync(path, JSON.stringify({ signIn }));
    const when = new Date(Date.now() - minutesAgo * 60_000);
    utimesSync(path, when, when);
  };
  beforeEach(() => { mkdirSync(DATA_DIR, { recursive: true }); rmSync(path, { force: true }); });
  afterEach(() => { rmSync(path, { force: true }); });

  it("reads config.json once while the file is unchanged", () => {
    writeSettled({ members: ["one@example.test"] });
    const derive = vi.fn(members);
    const read = cacheUntilConfigChanges(derive);
    for (let i = 0; i < 5; i++) expect(read()).toEqual(["one@example.test"]);
    expect(derive).toHaveBeenCalledTimes(1);
  });

  it("sees an outside edit on the next call, in place or renamed over the file", () => {
    writeSettled({ members: ["one@example.test", "two@example.test"] });
    const read = cacheUntilConfigChanges(members);
    expect(read()).toEqual(["one@example.test", "two@example.test"]);
    // In place, as a hand edit does: the size and the time change.
    writeSettled({ members: ["one@example.test"] }, 2);
    expect(read()).toEqual(["one@example.test"]);
    // Renamed over the file, as the CLI and the fleet agent write it: same
    // size and same time, so only the new file identity tells them apart.
    const before = statSync(path);
    writeFileSync(`${path}.next`, JSON.stringify({ signIn: { members: ["two@example.test"] } }));
    utimesSync(`${path}.next`, before.atime, before.mtime);
    renameSync(`${path}.next`, path);
    expect(statSync(path).size).toBe(before.size);
    expect(read()).toEqual(["two@example.test"]);
  });

  it("sees this process's own save at once", () => {
    writeSettled({ members: ["one@example.test"] });
    const read = cacheUntilConfigChanges(members);
    expect(read()).toEqual(["one@example.test"]);
    saveConfig({ signIn: { members: [] } });
    expect(read()).toEqual([]);
  });

  it("reads a file saved in the last moments every time, so a second save in the same clock tick is not missed", () => {
    const tick = new Date();
    writeFileSync(path, JSON.stringify({ signIn: { members: ["one@example.test"] } }));
    utimesSync(path, tick, tick);
    const read = cacheUntilConfigChanges(members);
    expect(read()).toEqual(["one@example.test"]);
    // Same size, same file, same modification time: nothing in stat changed.
    writeFileSync(path, JSON.stringify({ signIn: { members: ["two@example.test"] } }));
    utimesSync(path, tick, tick);
    expect(read()).toEqual(["two@example.test"]);
  });

  it("never keeps the old value once the file is gone", () => {
    writeSettled({ members: ["one@example.test"] });
    const read = cacheUntilConfigChanges(members);
    expect(read()).toEqual(["one@example.test"]);
    rmSync(path);
    expect(read()).toEqual([]);
  });

  it("reads a file loadConfig() could not use on every call, never keeping its defaults", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      writeFileSync(path, "{ not json");
      const when = new Date(Date.now() - 60_000);
      utimesSync(path, when, when);
      const derive = vi.fn(members);
      const read = cacheUntilConfigChanges(derive);
      expect(read()).toEqual([]);
      expect(read()).toEqual([]);
      expect(derive).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it.skipIf(process.platform === "win32")("sees a change of permissions or owner on the next call", () => {
    writeSettled({ members: ["one@example.test"] });
    const derive = vi.fn(members);
    const read = cacheUntilConfigChanges(derive);
    read();
    // chmod and chown leave the size, the time and the file the same.
    chmodSync(path, 0o600);
    read();
    expect(derive).toHaveBeenCalledTimes(2);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "uses the list again once a file the server could not read is readable",
    () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        writeSettled({ members: ["one@example.test"] });
        chmodSync(path, 0o000);
        const read = cacheUntilConfigChanges(members);
        expect(read()).toEqual([]);
        expect(read()).toEqual([]);
        chmodSync(path, 0o600);
        expect(read()).toEqual(["one@example.test"]);
      } finally {
        chmodSync(path, 0o600);
        warn.mockRestore();
      }
    },
  );
});

describe("the Claude Code MCP servers switch (#1098)", () => {
  it("is on by default solo, off by default on an organization server, and keeps an explicit choice", () => {
    expect(claudeUserMcpEnabled({} as AppConfig)).toBe(true);
    expect(claudeUserMcpEnabled({} as AppConfig, true)).toBe(false);
    expect(claudeUserMcpEnabled({ features: { claudeUserMcp: false } } as AppConfig)).toBe(false);
    expect(claudeUserMcpEnabled({ features: { claudeUserMcp: true } } as AppConfig, true)).toBe(true);
  });
});

describe("a solo server's own modes (M-20261125-074, D-20261126-023)", () => {
  const seats = (count: number) => Array.from({ length: count }, (_, at) => ({ instanceId: `acct-${at + 1}`, model: `model-${at + 1}` }));

  it("preserves Persistent effort in Fast and Expert modes", () => {
    const model = { instanceId: "codex", model: "one", effort: "persistent" };
    const modeModels = { fast: model, expert: model };
    expect(parseConfigPatch({ modeModels }).modeModels).toEqual(modeModels);
    expect(parseStoredConfig({ modeModels }).modeModels).toEqual(modeModels);
  });

  it("keeps up to eight Heavy experts, saved and read back, and refuses a ninth", () => {
    expect(parseConfigPatch({ modeModels: { heavy: seats(8) } }).modeModels?.heavy).toEqual(seats(8));
    expect(parseStoredConfig({ modeModels: { heavy: seats(8) } }).modeModels?.heavy).toHaveLength(8);
    expect(() => parseConfigPatch({ modeModels: { heavy: seats(9) } })).toThrow();
  });
});

it("adds OMP alongside pi to new and saved product fleets and keeps custom commands", () => {
  for (const instances of [undefined, { codex: { driver: "codex" } }]) {
    const fleet = instanceConfigs({ instances });
    expect(fleet.pi.driver).toBe("piAgent");
    expect(fleet.omp).toMatchObject({ driver: "piAgent", displayName: "OMP", config: { cli: "omp" } });
  }
  const instances = { codex: { driver: "codex" }, omp: { driver: "piAgent", config: { cli: "custom-omp" } } };
  expect(instanceConfigs({ instances }).omp.config).toEqual({ cli: "custom-omp" });
  expect(instanceConfigs(withInstanceCli({ instances }, "omp", "").config).omp.config).toEqual({ cli: "omp" });
});

it("allows a room reply limit independent of the timeout", () => {
  expect(parseConfigPatch({ rooms: { automaticReplies: 3 } })).toEqual({ rooms: { automaticReplies: 3 } });
  for (const automaticReplies of [0, -1, 1.2, "3", null]) {
    expect(() => parseConfigPatch({ rooms: { automaticReplies } })).toThrow();
  }
});
