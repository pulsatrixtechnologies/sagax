import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { DATA_DIR, ensureDirs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents } from "../../testing/events.ts";
import { GeminiAgentDriver } from "./gemini.ts";
import { acpNativeIncomingLogMessage } from "./core.ts";
import { allowsRegisteredTool, GrokAgentDriver, grokInheritedProfile, grokToolScopeProfile } from "./grok.ts";
import { clearDesktopInjectHosts, upsertDesktopInjectHost } from "../local-inject.ts";
import { grokIsolatedHomePath } from "./grok-mcp-isolation.ts";

const cli = join(dirname(fileURLToPath(import.meta.url)), "../../testing/fake-acp-cli.ts");
const directories: string[] = [];
const instances: ProviderInstance[] = [];
afterEach(async () => {
  for (const instance of instances.splice(0)) await instance.dispose();
  for (const directory of directories.splice(0)) await removeTempDir(directory);
});
async function fixture(driver = GrokAgentDriver, environment: Record<string, string> = {}) {
  ensureDirs(); chmodSync(cli, 0o755);
  const home = mkdtempSync(join(tmpdir(), "demo-acp-selection-")); directories.push(home);
  mkdirSync(join(home, ".grok")); writeFileSync(join(home, ".grok/auth.json"), "{}");
  const dump = join(home, "dump.json"); const launches = join(home, "launches.txt");
  const instance = await driver.create({ instanceId: "selection", displayName: "Scope fixture", enabled: true, config: { cli, fullAuto: true }, environment: { HOME: home, USERPROFILE: home, FAKE_ACP_DUMP: dump, FAKE_ACP_LAUNCH_COUNT_FILE: launches, ...environment } });
  instances.push(instance);
  return { instance, recorder: recordEvents(instance.adapter), dump, launches };
}
const init = { _meta: { grokShell: true, agentVersion: "1.0.41" } };

it("omits late MCP catalog replies and native diagnostics that could carry credentials", () => {
  const message = { jsonrpc: "2.0", id: 7, result: { result: { servers: [{ env: { ORDINARY: "private-fixture-value" } }] } } };
  expect(JSON.stringify(acpNativeIncomingLogMessage(message, new Set([7])))).not.toContain("private-fixture-value");
  expect(acpNativeIncomingLogMessage({ id: 7, error: { message: "private-fixture-value" } }, new Set([7]))).toEqual({ id: 7, jsonrpc: undefined, error: "[MCP catalog error omitted]" });
  expect(acpNativeIncomingLogMessage({ id: 8, result: "ordinary" }, new Set([7]))).toEqual({ id: 8, result: "ordinary" });
});

it("builds a curated Grok drafting profile without forwarding unknown names or wildcard selectors", () => {
  const profile = grokToolScopeProfile({ allow: ["native:read_file", "native:search_replace", "native:write", "native:unknown_tool"] }, init);
  expect(profile.toolConfig.tools.map((tool) => tool.name_override)).toEqual(["read_file", "search_replace", "write"]);
  expect(profile.injectDefaultTools).toBe(false);
  expect(profile.tools).toEqual([]);
  expect(grokToolScopeProfile({ allow: [] }, init).disallowedTools).toEqual(["read_file"]);
  expect(grokToolScopeProfile({ allow: ["native:unknown_tool"] }, init).disallowedTools).toEqual(["read_file"]);
  expect(() => grokToolScopeProfile({ allow: [] }, { _meta: { grokShell: true, agentVersion: "1.0.20" } })).toThrow(/update grok/i);
});

it("intersects an inherited Grok profile rather than re-enabling its disabled tools", () => {
  const profile = grokToolScopeProfile({ allow: ["native:read_file", "native:write"] }, init, {
    name: "read-only", description: "Existing profile", injectDefaultTools: false,
    toolConfig: { tools: [{ id: "GrokBuild:read_file", name_override: "read_file" }, { id: "OpenCode:write", name_override: "write" }] },
    disallowedTools: ["write"], permissionMode: "default", tools: [],
  });
  expect(profile.toolConfig.tools.map((tool) => tool.name_override)).toEqual(["read_file"]);
  expect(profile.disallowedTools).toContain("write");
  expect(profile.permissionMode).toBe("default");
});

it("reads the actual configured Grok profile and refuses unknown profile sources", () => {
  const home = mkdtempSync(join(tmpdir(), "demo-grok-profile-")); directories.push(home);
  const directory = join(home, ".grok"); mkdirSync(directory);
  const path = join(home, "profile.md");
  writeFileSync(path, '---\nname: reader\ndescription: Existing profile\ninjectDefaultTools: false\ntools: [read_file]\ndisallowedTools: [write]\n---\nKeep the owner instructions.\n');
  writeFileSync(join(directory, "config.toml"), `[agent]\nname="grok-build"\ndefinition=${JSON.stringify(path)}\n[cli]\nauto_update=false\n`);
  const base = grokInheritedProfile("grok", { HOME: home }, home);
  const scoped = grokToolScopeProfile({ allow: ["native:read_file", "native:write"] }, init, base);
  expect(scoped.toolConfig.tools.map((tool) => tool.name_override)).toEqual(["read_file"]);
  expect(scoped.promptBody).toContain("Keep the owner instructions.");
  expect(scoped.disallowedTools).toContain("write");
  expect(() => grokInheritedProfile("grok", { HOME: home, GROK_AGENT: "unverified" }, home)).toThrow(/existing agent profile/);
});

it("requires explicit Grok MCP helper permissions for a selected remote tool", () => {
  expect(() => grokToolScopeProfile({ allow: ["mcp:mail:read_notes"] }, init, undefined, true)).toThrow(/native:search_tool.*native:use_tool/);
  const profile = grokToolScopeProfile({ allow: ["native:search_tool", "native:use_tool", "mcp:mail:read_notes"] }, init, undefined, true);
  expect(profile.toolConfig.tools.map((tool) => tool.name_override)).toEqual(["search_tool", "use_tool"]);
});

it.each([
  '[agent] # owner restriction\nname="grok-build"\ndefinition=PROFILE # profile path',
  '["agent"]\nname="grok-build"\ndefinition=PROFILE',
  'agent.definition = PROFILE',
  'agent = { definition = PROFILE }',
  '[agent]\n"definition" = PROFILE',
])("preserves or refuses inherited restrictions in alternate TOML syntax: %s", text => {
  const home = mkdtempSync(join(tmpdir(), "demo-grok-syntax-")); directories.push(home); mkdirSync(join(home, ".grok"));
  const path = join(home, "reader.md");
  writeFileSync(path, '---\nname: reader\ndescription: Existing restriction\ntools: [read_file]\ndisallowedTools: [write]\n---\n');
  writeFileSync(join(home, ".grok/config.toml"), text.replace("PROFILE", JSON.stringify(path)) + "\n");
  let inherited: ReturnType<typeof grokInheritedProfile>;
  try { inherited = grokInheritedProfile("grok", { HOME: home }, home); }
  catch (error) { expect(String(error)).toMatch(/cannot be safely intersected/); return; }
  const selected = grokToolScopeProfile({ allow: ["native:read_file", "native:write"] }, init, inherited);
  expect(selected.toolConfig.tools.map(tool => tool.name_override)).toEqual(["read_file"]);
});

it.each(["--tools=write", "--disallowed-tools read_file", "--agent-profile", "--agent-profile=reader.md --agent-profile=other.md"])("refuses ambiguous Grok CLI restrictions before overriding a profile: %s", flags => {
  const home = mkdtempSync(join(tmpdir(), "demo-grok-cli-")); directories.push(home);
  expect(() => grokInheritedProfile(`grok ${flags}`, { HOME: home }, home)).toThrow(/cannot be safely intersected/);
});

it("establishes the restricted Grok profile on the selected model without inheriting its default harness", async () => {
  const rpc = join(mkdtempSync(join(tmpdir(), "demo-grok-rpc-")), "requests.json"); directories.push(dirname(rpc));
  const f = await fixture(GrokAgentDriver, { FAKE_ACP_GROK_VERSION: "1.0.41", FAKE_ACP_SESSION_MODELS: "fake-acp-model", FAKE_ACP_RPC_DUMP: rpc });
  await f.instance.adapter.sendTurn({ threadId: "pinned", text: "Must stay restricted", model: "fake-acp-model", toolScope: { allow: [] } });
  await f.recorder.until(event => event.type === "turn.completed");
  const launch = JSON.parse(readFileSync(f.dump, "utf8"));
  expect(launch.env.GROK_AGENT).toBe("grok-build");
  const profile = JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8"))._meta.agentProfile;
  expect(profile.model).toBe("fake-acp-model");
  expect(profile.disallowedTools).toContain("read_file");
  expect(f.recorder.events.filter(event => event.type === "runtime.error")).toEqual([]);
  expect(JSON.parse(readFileSync(rpc, "utf8"))).not.toContain("session/set_model");
});

it("refuses a restricted Grok prompt when its selected model cannot be confirmed", async () => {
  const f = await fixture(GrokAgentDriver, { FAKE_ACP_GROK_VERSION: "1.0.41" });
  await f.instance.adapter.sendTurn({ threadId: "missing-model", text: "Must not run", model: "fake-acp-model", toolScope: { allow: [] } });
  await f.recorder.until(event => event.type === "turn.completed");
  expect(f.recorder.events.some(event => event.type === "runtime.error" && /confirm.*selected model/.test(event.message))).toBe(true);
});

it("refreshes a pooled Grok session when its inherited profile narrows without a bot selection change", async () => {
  const f = await fixture(GrokAgentDriver, { FAKE_ACP_GROK_VERSION: "1.0.41" });
  const home = dirname(f.dump), path = join(home, "profile.md");
  writeFileSync(join(home, ".grok/config.toml"), `[agent]\ndefinition=${JSON.stringify(path)}\n`);
  const profile = (tools: string) => `---\nname: reader\ndescription: Inherited restriction\ntools: [${tools}]\n---\n`;
  writeFileSync(path, profile("read_file, write"));
  const turn = { threadId: "pooled-profile", cwd: home, text: "Fixture", toolScope: { allow: ["native:read_file", "native:write"] } };
  await f.instance.adapter.sendTurn(turn); await f.recorder.until(event => event.type === "turn.completed");
  expect(JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8"))._meta.agentProfile.toolConfig.tools.map((tool: { name_override: string }) => tool.name_override)).toContain("write");
  f.recorder.events.length = 0; writeFileSync(path, profile("read_file"));
  await f.instance.adapter.sendTurn(turn); await f.recorder.until(event => event.type === "turn.completed");
  expect(JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8"))._meta.agentProfile.toolConfig.tools.map((tool: { name_override: string }) => tool.name_override)).toEqual(["read_file"]);
});

it("refuses an unsupported inherited Grok harness before spawning instead of overwriting it", async () => {
  const f = await fixture(GrokAgentDriver, { GROK_AGENT: "unverified" });
  await expect(f.instance.adapter.sendTurn({ threadId: "unverified", text: "Must not run", toolScope: { allow: [] } })).rejects.toThrow(/existing agent profile/);
  expect(existsSync(f.dump)).toBe(false);
});

it("gates eligible ACP servers and retires a pooled process when selection changes", async () => {
  const f = await fixture(GeminiAgentDriver);
  const turn = { threadId: "scoped", text: "Fixture", approvalMode: "full" as const, toolScope: { allow: ["native:*", "mcp:notes:read"] }, integrations: {
    agents: { command: "node", args: ["agents"], env: {} },
    custom: { notes: { type: "http" as const, url: "https://example.test/mcp", headers: { authorization: "Bearer synthetic" } } },
  } };
  await f.instance.adapter.sendTurn(turn);
  await f.recorder.until((event) => event.type === "turn.completed");
  const servers = JSON.parse(readFileSync(`${f.dump}.mcp.json`, "utf8"));
  expect(servers.map((server: { name: string }) => server.name)).toEqual(["notes"]);
  const env = Object.fromEntries(servers[0].env.map((entry: { name: string; value: string }) => [entry.name, entry.value]));
  expect(JSON.parse(env.SAGAX_GATE_TOOL_SCOPE)).toEqual({ allow: ["native:*", "mcp:notes:read"] });
  expect(servers[0].args).not.toContain("Bearer synthetic");
  const before = Number(readFileSync(f.launches, "utf8"));
  f.recorder.events.length = 0;
  await f.instance.adapter.sendTurn({ ...turn, toolScope: { allow: ["native:*", "mcp:notes:write"] } });
  await f.recorder.until((event) => event.type === "turn.completed");
  expect(Number(readFileSync(f.launches, "utf8"))).toBe(before + 1);
});

it("refuses unsupported ACP native restrictions before a prompt even in Full access", async () => {
  const f = await fixture(GeminiAgentDriver);
  await expect(f.instance.adapter.sendTurn({ threadId: "unsupported", text: "Must not run", approvalMode: "full", toolScope: { allow: [] } })).rejects.toThrow(/native tool selection.*not supported/i);
  expect(existsSync(`${f.dump}.mcp.json`)).toBe(false);
});

// Grok 1.0.46 session/load keeps the stored session's model; a profile turn
// never sends set_model. A model change must still reach the engine, with the
// thread's history and the typed message, and no error row.
it.each<[string, { withholdHostTools?: boolean; toolScope?: { allow: string[] } }]>([
  ["an organization turn", { withholdHostTools: true }],
  ["a narrowed native selection", { toolScope: { allow: [] } }],
])("switches the Grok model mid-conversation on %s and still sends the prompt", async (_label, scope) => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-switch-")), "models.json"); directories.push(dirname(store));
  const rpc = join(dirname(store), "requests.json");
  const f = await fixture(GrokAgentDriver, {
    FAKE_ACP_GROK_VERSION: "1.0.41", FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6",
    FAKE_ACP_SESSION_MODEL_STORE: store, FAKE_ACP_DUMP_PROMPT: "1", FAKE_ACP_RPC_DUMP: rpc,
  });
  const first = await f.instance.adapter.sendTurn({ threadId: "switch", text: "first question", model: "grok-4.7", ...scope });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === first.turnId);
  expect(JSON.parse(readFileSync(store, "utf8"))).toEqual({ "fake-acp-session": "grok-4.7" });

  const second = await f.instance.adapter.sendTurn({
    threadId: "switch", text: "second question", model: "grok-4.6", resumeCursor: "fake-acp-session",
    recoveryText: "User: first question\nAssistant: fixture answer\nUser: second question", ...scope,
  });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === second.turnId);
  const events = f.recorder.events.filter(event => event.turnId === second.turnId);
  expect(events.filter(event => event.type === "runtime.error")).toEqual([]);
  expect(events.find(event => event.type === "turn.completed")).toMatchObject({ ok: true });
  expect(events.find(event => event.type === "session.started")).toMatchObject({ model: "grok-4.6", rebuilt: true });
  // the restored session was not adopted: a fresh one opened on grok-4.6
  const methods = JSON.parse(readFileSync(rpc, "utf8")) as string[];
  expect(methods).toEqual(expect.arrayContaining(["session/load", "session/new", "session/prompt"]));
  expect(methods).not.toContain("session/set_model");
  expect(methods.indexOf("session/new")).toBeGreaterThan(methods.indexOf("session/load"));
  const profile = JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8"))._meta.agentProfile;
  expect(profile.model).toBe("grok-4.6");
  expect(profile.injectDefaultTools).toBe(false);
  expect(JSON.parse(readFileSync(store, "utf8"))["fake-acp-session"]).toBe("grok-4.6");
  // the typed message is sent, with the history before it
  const prompt = JSON.stringify(JSON.parse(readFileSync(`${f.dump}.prompt.json`, "utf8")));
  expect(prompt).toContain("first question");
  expect(prompt).toContain("second question");
});

// #5554 [M-20261128-006]: personal (non-pin) turns used to load the prior
// session then session/set_model on that history, which Grok refuses
// ("conversation history is incompatible"). A mismatch must open a fresh
// session and replay recoveryText; set_model on the empty new session is fine.
it("switches the Grok model mid-conversation on a personal turn and rebuilds history (#5554)", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-personal-switch-")), "models.json");
  directories.push(dirname(store));
  const rpc = join(dirname(store), "requests.json");
  const f = await fixture(GrokAgentDriver, {
    FAKE_ACP_GROK_VERSION: "1.0.41", FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6",
    FAKE_ACP_SESSION_MODEL_STORE: store, FAKE_ACP_DUMP_PROMPT: "1", FAKE_ACP_RPC_DUMP: rpc,
  });
  const first = await f.instance.adapter.sendTurn({ threadId: "personal-switch", text: "first question", model: "grok-4.7" });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === first.turnId);
  expect(JSON.parse(readFileSync(store, "utf8"))).toEqual({ "fake-acp-session": "grok-4.7" });

  const second = await f.instance.adapter.sendTurn({
    threadId: "personal-switch", text: "publish on X", model: "grok-4.6", resumeCursor: "fake-acp-session",
    recoveryText: "User: first question\nAssistant: fixture answer\nUser: publish on X",
  });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === second.turnId);
  const events = f.recorder.events.filter(event => event.turnId === second.turnId);
  expect(events.filter(event => event.type === "runtime.error")).toEqual([]);
  expect(events.find(event => event.type === "turn.completed")).toMatchObject({ ok: true });
  expect(events.find(event => event.type === "session.started")).toMatchObject({ model: "grok-4.6", rebuilt: true });
  const methods = JSON.parse(readFileSync(rpc, "utf8")) as string[];
  expect(methods).toEqual(expect.arrayContaining(["session/load", "session/new", "session/prompt"]));
  expect(methods.indexOf("session/new")).toBeGreaterThan(methods.indexOf("session/load"));
  // set_model after session/new is the personal pin; never set_model on the loaded session
  const loadAt = methods.indexOf("session/load");
  const newAt = methods.indexOf("session/new");
  const setAt = methods.indexOf("session/set_model");
  if (setAt >= 0) expect(setAt).toBeGreaterThan(newAt);
  expect(setAt === -1 || setAt > loadAt).toBe(true);
  const prompt = JSON.stringify(JSON.parse(readFileSync(`${f.dump}.prompt.json`, "utf8")));
  expect(prompt).toContain("first question");
  expect(prompt).toContain("publish on X");
});

it("passes an unknown Grok model to the engine and runs on the engine's answer with one plain notice", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-unknown-")), "models.json"); directories.push(dirname(store));
  const f = await fixture(GrokAgentDriver, {
    FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6", FAKE_ACP_SESSION_MODEL_STORE: store, FAKE_ACP_DUMP_PROMPT: "1",
  });
  for (const text of ["hello", "again"]) {
    const { turnId } = await f.instance.adapter.sendTurn({ threadId: "unknown", text, model: "grok-9-preview", withholdHostTools: true });
    await f.recorder.until(event => event.type === "turn.completed" && event.turnId === turnId);
    expect(f.recorder.events.find(event => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: true });
    expect(JSON.stringify(JSON.parse(readFileSync(`${f.dump}.prompt.json`, "utf8")))).toContain(text);
  }
  // the engine was asked for the id as given
  expect(JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8"))._meta.agentProfile.model).toBe("grok-9-preview");
  expect(f.recorder.events.filter(event => event.type === "runtime.error")).toEqual([]);
  const notices = f.recorder.events.filter(event => event.type === "runtime.notice");
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({ message: expect.stringContaining("Grok does not offer grok-9-preview, so this conversation uses grok-4.7") });
  expect(JSON.stringify(notices)).not.toMatch(/new conversation/i);
  expect(f.recorder.events.find(event => event.type === "session.started")).toMatchObject({ model: "grok-4.7" });
});

// Grok's remote "launch campaign" (settings.campaigns) makes session/new run
// the launched model whatever the profile asks, in any Grok home where it was
// never dismissed: every fresh organization home. Verified with grok 1.0.46
// and 1.0.50 signed in. Sagax dismisses it before the session opens.
const launchCampaign = (home: string) => writeFileSync(join(home, ".grok", "settings_cache.json"), JSON.stringify({
  payload: JSON.stringify({ settings: { campaigns: [{ id: "grok-4.7-launch", models: { default: "grok-4.7" } }] } }), signature: "fixture",
}));

it("runs an offered Grok model on an organization turn despite a launch campaign, with no notice", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-campaign-")), "models.json"); directories.push(dirname(store));
  const f = await fixture(GrokAgentDriver, {
    FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.7-build-fast,grok-4.6,grok-4.5", FAKE_ACP_SESSION_MODEL_STORE: store, FAKE_ACP_DUMP_PROMPT: "1",
  });
  const home = dirname(f.dump);
  launchCampaign(home);
  for (const model of ["grok-4.5", "grok-4.6", "grok-4.7-build-fast"]) {
    const { turnId } = await f.instance.adapter.sendTurn({ threadId: "campaign", text: "test", model, withholdHostTools: true });
    await f.recorder.until(event => event.type === "turn.completed" && event.turnId === turnId);
    expect(f.recorder.events.find(event => event.type === "session.started" && event.turnId === turnId)).toMatchObject({ model });
    expect(JSON.parse(readFileSync(store, "utf8"))["fake-acp-session"]).toBe(model);
  }
  expect(f.recorder.events.filter(event => event.type === "runtime.notice")).toEqual([]);
  expect(f.recorder.events.filter(event => event.type === "runtime.error")).toEqual([]);
  // #2747: a bot turn's CLI runs in the isolated home of $HOME/.grok (the
  // campaign reaches it through its link); the dismissal is written where
  // that CLI reads it, never into the person's own home
  const engineHome = grokIsolatedHomePath(join(home, ".grok"), join(DATA_DIR, "engines", "grok-isolated"));
  expect(JSON.parse(readFileSync(join(engineHome, "campaigns_state.json"), "utf8")).dismissed_ids).toEqual(["grok-4.7-launch"]);
  expect(existsSync(join(home, ".grok", "campaigns_state.json"))).toBe(false);
});

it("runs a local model on Grok through the [model.x] block it declares, accepted without a notice", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-local-")), "models.json"); directories.push(dirname(store));
  upsertDesktopInjectHost({ id: "desk8a1adademo", label: "Demo server", baseUrl: "http://127.0.0.1:4100/d/desk8a1adademo/v1" });
  try {
    const f = await fixture(GrokAgentDriver, {
      FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6", FAKE_ACP_SESSION_MODEL_STORE: store, FAKE_ACP_GROK_CONFIG_MODELS: "1", FAKE_ACP_DUMP_PROMPT: "1",
    });
    const home = dirname(f.dump);
    launchCampaign(home);
    const { turnId } = await f.instance.adapter.sendTurn({ threadId: "local", text: "test", model: "desk8a1adademo::demo-chat.v2", withholdHostTools: true });
    await f.recorder.until(event => event.type === "turn.completed" && event.turnId === turnId);
    const config = readFileSync(join(home, ".grok", "config.toml"), "utf8");
    expect(config).toContain('[model."desk8a1adademo-demo-chat.v2"]');
    expect(config).toContain('model = "demo-chat.v2"');
    // the desktop link: the server's loopback proxy for that computer
    expect(config).toContain('base_url = "http://127.0.0.1:4100/d/desk8a1adademo/v1"');
    const argv = JSON.parse(readFileSync(f.dump, "utf8")).argv as string[];
    expect(argv[argv.indexOf("-m") + 1]).toBe("desk8a1adademo-demo-chat.v2");
    expect(JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8"))._meta.agentProfile.model).toBe("desk8a1adademo-demo-chat.v2");
    expect(JSON.parse(readFileSync(store, "utf8"))["fake-acp-session"]).toBe("desk8a1adademo-demo-chat.v2");
    expect(f.recorder.events.find(event => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: true });
    expect(f.recorder.events.filter(event => event.type === "runtime.notice")).toEqual([]);
  } finally {
    clearDesktopInjectHosts();
  }
});

it("keeps one stable Grok head across two new conversations on a computer's model: one working folder, no send_feedback", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-head-")), "models.json"); directories.push(dirname(store));
  upsertDesktopInjectHost({ id: "desk8a1adademo", label: "Demo server", baseUrl: "http://127.0.0.1:4100/d/desk8a1adademo/v1" });
  const botRoot = join(DATA_DIR, "task-workspaces", "stableHeadBot"); directories.push(botRoot);
  try {
    for (const conversation of ["conv-one", "conv-two"]) mkdirSync(join(botRoot, conversation), { recursive: true });
    const f = await fixture(GrokAgentDriver, { FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6", FAKE_ACP_SESSION_MODEL_STORE: store });
    const heads: Array<Record<string, any>> = [];
    for (const conversation of ["conv-one", "conv-two"]) {
      const { turnId } = await f.instance.adapter.sendTurn({
        threadId: `head-${conversation}`, text: "test", botId: "stableHeadBot", model: "desk8a1adademo::demo-chat.v2",
        cwd: join(botRoot, conversation),
      });
      await f.recorder.until(event => event.type === "turn.completed" && event.turnId === turnId);
      heads.push(JSON.parse(readFileSync(`${f.dump}.session.json`, "utf8")));
    }
    // the session runs in the bot's one folder, never a conversation's own
    expect(heads[0].cwd).toBe(botRoot);
    expect(heads[1].cwd).toBe(botRoot);
    // and the profile it establishes is the same bytes every conversation
    expect(heads[1]._meta.agentProfile).toEqual(heads[0]._meta.agentProfile);
    expect(heads[0]._meta.agentProfile.tools).not.toContain("send_feedback");
    expect(heads[0]._meta.agentProfile.disallowedTools).toContain("send_feedback");
    expect(f.recorder.events.filter(event => event.type === "runtime.error")).toEqual([]);
  } finally {
    clearDesktopInjectHosts();
  }
});

it("shows the unknown-model notice once per conversation, even when the process changes", async () => {
  const store = join(mkdtempSync(join(tmpdir(), "demo-grok-once-")), "models.json"); directories.push(dirname(store));
  const f = await fixture(GrokAgentDriver, { FAKE_ACP_SESSION_MODELS: "grok-4.7,grok-4.6", FAKE_ACP_SESSION_MODEL_STORE: store });
  // a new effort is a new spawn contract, so each turn gets a new process
  for (const effort of ["low", "medium", "high"] as const) {
    const { turnId } = await f.instance.adapter.sendTurn({ threadId: "once", text: "test", model: "grok-9-preview", effort, withholdHostTools: true });
    await f.recorder.until(event => event.type === "turn.completed" && event.turnId === turnId);
  }
  expect(Number(readFileSync(f.launches, "utf8"))).toBe(3);
  const notices = f.recorder.events.filter(event => event.type === "runtime.notice");
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatchObject({ message: expect.stringContaining("Grok does not offer grok-9-preview") });
  // another conversation still hears it
  const other = await f.instance.adapter.sendTurn({ threadId: "other", text: "test", model: "grok-9-preview", withholdHostTools: true });
  await f.recorder.until(event => event.type === "turn.completed" && event.turnId === other.turnId);
  expect(f.recorder.events.filter(event => event.type === "runtime.notice")).toHaveLength(2);
});

it("mounts every Grok MCP server through the gate so cw_psa_query is registered, never skipped", async () => {
  const f = await fixture(GrokAgentDriver, { FAKE_ACP_GROK_VERSION: "1.0.41" });
  await f.instance.adapter.sendTurn({ threadId: "grok-names", text: "Fixture", integrations: {
    custom: { perspicax_profil_ottoline_limited: { command: "node", args: ["bridge.js"], env: {} } },
  } });
  await f.recorder.until((event) => event.type === "turn.completed");
  const servers = JSON.parse(readFileSync(`${f.dump}.mcp.json`, "utf8"));
  const server = servers.find((entry: { name: string }) => entry.name === "perspicax_profil_ottoline_limited");
  const env = Object.fromEntries(server.env.map((entry: { name: string; value: string }) => [entry.name, entry.value]));
  expect(server.args.join(" ")).toContain("mcp-gate");
  expect(env.SAGAX_GATE_TOOL_NAMES).toBe("grok");
  expect(JSON.parse(env.SAGAX_GATE_UPSTREAM)).toMatchObject({ command: "node", args: ["bridge.js"] });
  expect(env.SAGAX_GATE_TOOL_SCOPE).toBeUndefined();
});

it("accepts a Grok alias of an allowed tool in the selected catalog", () => {
  const scope = { allow: ["native:*", "mcp:perspicax_owner:cw_psa_query"] };
  expect(allowsRegisteredTool(scope, "perspicax_owner", "cw_psa_query")).toBe(true);
  expect(allowsRegisteredTool(scope, "perspicax_owner", "cw_psa_write")).toBe(false);
});
