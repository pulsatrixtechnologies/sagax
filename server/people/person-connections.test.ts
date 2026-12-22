import { createCipheriv } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CredentialVault } from "../vault/credential-vault.ts";
import { BotCapabilityStore } from "../bots/bot-capability-store.ts";
import { personalMcpRoute } from "./personal-mcp-path.ts";
import { migrateCapabilitiesStores } from "../capabilities/capabilities-store-migration.ts";
import { InstallationCapabilityStore } from "../capabilities/installation-capability-store.ts";
import { GithubConnect } from "../github/github-connect.ts";
import { listingOf, parsePersonalMcpInput, personalAuthHeaders, personalMcpAddressAnswer, personalMcpHostRefusal, personalMcpHostRefusalDetail, personalMcpInputFromAgent, PERSONAL_MCP_LOCAL_NETWORK_REFUSAL, PERSONAL_MCP_LOCAL_OUTDATED_REFUSAL, PERSONAL_MCP_LOCAL_REFUSAL, PERSONAL_MCP_TAILNET_REFUSAL, PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, PersonConnections, PersonConnectionsError, principalDir } from "./person-connections.ts";
import { PrincipalDirError } from "./principal-dir.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const key = { kind: "key" as const, key: Buffer.alloc(32, 7) };

function store() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-person-"));
  dirs.push(dir);
  return { dir, connections: new PersonConnections(dir, () => key) };
}

function legacyFile(dir: string, principalId: string, document: unknown): string {
  const iv = Buffer.alloc(12, 5);
  const cipher = createCipheriv("aes-256-gcm", key.key, iv);
  cipher.setAAD(Buffer.from("sagax person-connections v1"));
  const data = Buffer.concat([cipher.update(JSON.stringify(document), "utf8"), cipher.final()]);
  const folder = principalDir(dir, principalId);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "connections.enc");
  writeFileSync(file, JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") }));
  return file;
}

describe("parsePersonalMcpInput", () => {
  it("takes a remote server with a token, OAuth or the GitHub connection", () => {
    expect(parsePersonalMcpInput({ name: "github", url: "https://api.githubcopilot.com/mcp/", auth: "github" }, 1).server)
      .toEqual({ kind: "remote", type: "http", url: "https://api.githubcopilot.com/mcp/", auth: "github", enabled: true, addedAt: 1 });
    expect(parsePersonalMcpInput({ name: "docs", url: "https://docs.example.com/mcp", token: "abc" }, 1).server).toMatchObject({ auth: "token", token: "abc" });
    expect(parsePersonalMcpInput({ name: "notion", url: "https://mcp.notion.com/mcp", auth: "oauth" }, 1).server).toMatchObject({ auth: "oauth" });
  });
  it("takes a command that runs in the person's server environment", () => {
    expect(parsePersonalMcpInput({ name: "gh-local", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_TOKEN: "x" } }, 1).server)
      .toEqual({ kind: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_TOKEN: "x" }, runsIn: "environment", enabled: true, addedAt: 1 });
  });
  it("refuses http, credentials in the URL, reserved names and Sagax variables", () => {
    for (const bad of [
      { name: "a", url: "http://example.com/mcp" },
      { name: "a", url: "https://u:p@example.com/mcp" },
      { name: "agents", url: "https://example.com/mcp" },
      { name: "a", url: "https://example.com/mcp", auth: "token" },
      { name: "a", command: "npx", env: { SAGAX_SANDBOX_TOKEN: "x" } },
      { name: "A", url: "https://example.com/mcp" },
    ]) expect(() => parsePersonalMcpInput(bad), JSON.stringify(bad)).toThrow(PersonConnectionsError);
  });
});

describe("personalAuthHeaders", () => {
  it("sends a token as Bearer, the GitHub connection's token, or nothing", () => {
    const base = { kind: "remote" as const, type: "http" as const, url: "https://x.example/mcp", enabled: true, addedAt: 1 };
    expect(personalAuthHeaders({ ...base, auth: "token", token: "t1" }, undefined)).toEqual({ Authorization: "Bearer t1" });
    expect(personalAuthHeaders({ ...base, auth: "token", token: "Basic abc" }, undefined)).toEqual({ Authorization: "Basic abc" });
    expect(personalAuthHeaders({ ...base, auth: "token", token: "k", headerName: "X-API-Key" }, undefined)).toEqual({ "X-API-Key": "k" });
    expect(personalAuthHeaders({ ...base, auth: "github" }, { token: "gho_1", login: "owner", via: "device", connectedAt: 1 })).toEqual({ Authorization: "Bearer gho_1" });
    expect(personalAuthHeaders({ ...base, auth: "github" }, undefined)).toBeNull();
    expect(personalAuthHeaders({ ...base, auth: "none" }, undefined)).toEqual({});
  });
});

describe("PersonConnections", () => {
  it("keeps each person's servers and GitHub apart, encrypted, and lists no secret", () => {
    const { dir, connections } = store();
    connections.add("pr_a", "docs", parsePersonalMcpInput({ name: "docs", url: "https://docs.example.com/mcp", token: "secret-token-a" }).server);
    connections.setGithub("pr_a", { token: "gho_secret_a", login: "alice", via: "device", connectedAt: 1 });
    expect(connections.list("pr_b")).toEqual([]);
    expect(connections.github("pr_b")).toBeUndefined();
    const listed = connections.list("pr_a");
    expect(listed).toEqual([expect.objectContaining({ name: "docs", tokenConfigured: true, domain: "docs.example.com" })]);
    expect(JSON.stringify(listed)).not.toContain("secret-token-a");
    const onDisk = readFileSync(join(principalDir(dir, "pr_a"), "capabilities.enc"), "utf8");
    expect(onDisk).not.toContain("secret-token-a");
    expect(onDisk).not.toContain("gho_secret_a");
    // a second process with the same key reads it back
    const again = new PersonConnections(dir, () => key);
    expect(again.github("pr_a")?.login).toBe("alice");
    expect(again.servers("pr_a").docs).toMatchObject({ token: "secret-token-a" });
  });

  it("refuses a duplicate name, toggles and removes", () => {
    const { connections } = store();
    const server = parsePersonalMcpInput({ name: "docs", url: "https://docs.example.com/mcp" }).server;
    connections.add("pr_a", "docs", server);
    expect(() => connections.add("pr_a", "docs", server)).toThrow(PersonConnectionsError);
    connections.setEnabled("pr_a", "docs", false);
    expect(connections.list("pr_a")[0]).toMatchObject({ enabled: false });
    expect(connections.remove("pr_a", "docs")).toBe(true);
    expect(connections.remove("pr_a", "docs")).toBe(false);
  });

  it("never overwrites a file it cannot decrypt", () => {
    const { dir, connections } = store();
    connections.setGithub("pr_a", { token: "gho_1", login: "alice", via: "token", connectedAt: 1 });
    const wrong = new PersonConnections(dir, () => ({ kind: "key", key: Buffer.alloc(32, 9) }));
    expect(() => wrong.github("pr_a")).toThrow(PersonConnectionsError);
    expect(() => wrong.setGithub("pr_a", undefined)).toThrow(PersonConnectionsError);
    expect(new PersonConnections(dir, () => key).github("pr_a")?.login).toBe("alice");
  });

  it("migrates legacy connections once, preserving the original and removals across restarts", () => {
    const { dir, connections } = store();
    const old = legacyFile(dir, "pr_a", { version: 1, mcpServers: { docs: parsePersonalMcpInput({ name: "docs", url: "https://docs.example.com/mcp", token: "legacy-fixture" }).server }, github: { token: "github-fixture", login: "alice", via: "token", connectedAt: 1 } });
    const original = readFileSync(old, "utf8");
    expect(connections.list("pr_a")).toHaveLength(1);
    const migrated = join(principalDir(dir, "pr_a"), "capabilities.enc");
    expect(existsSync(migrated)).toBe(true);
    if (process.platform !== "win32") expect(statSync(migrated).mode & 0o777).toBe(0o600);
    expect(readFileSync(old, "utf8")).toBe(original);
    expect(readFileSync(migrated, "utf8")).not.toContain("legacy-fixture");
    expect(connections.read("pr_a")).toMatchObject({ version: 2, plugins: { version: 2, plugins: {} }, pluginValues: {}, assignedSkills: [] });
    connections.remove("pr_a", "docs");
    connections.setGithub("pr_a", undefined);
    const again = new PersonConnections(dir, () => key);
    expect(again.list("pr_a")).toEqual([]);
    expect(again.github("pr_a")).toBeUndefined();
    expect(readFileSync(old, "utf8")).toBe(original);
  });

  it("keeps a GitHub account sealed before the store move through the newer version's first start (#4155)", () => {
    // The older version sealed connections.enc; the newer version's start
    // (migrateCapabilitiesStores) runs over the same data folder before any read.
    const { dir } = store();
    legacyFile(dir, "pr_a", { version: 1, mcpServers: {}, github: { token: "github-fixture", login: "alice", via: "device", connectedAt: 1 } });
    migrateCapabilitiesStores({
      dataDir: dir,
      bots: new BotCapabilityStore(dir),
      installation: new InstallationCapabilityStore(dir, () => key),
      botIds: () => [],
      personIds: () => ["pr_a"],
    });
    const next = new PersonConnections(dir, () => key);
    expect(next.github("pr_a")).toMatchObject({ login: "alice", via: "device" });
    // Sealed again under the current format, and still there at the start after.
    expect(new PersonConnections(dir, () => key).github("pr_a")?.login).toBe("alice");
    next.setGithub("pr_a", { token: "github-fixture-2", login: "alice", via: "device", connectedAt: 2 });
    expect(new PersonConnections(dir, () => key).github("pr_a")?.connectedAt).toBe(2);
  });

  it("says a saved GitHub account it cannot read on a launch, never a plain not connected, and offers only what works (#4155)", async () => {
    const { dir, connections } = store();
    connections.setGithub("pr_a", { token: "github-fixture", login: "alice", via: "device", connectedAt: 1 });
    const connect = new GithubConnect({ clientId: () => "Iv1.test", save: () => undefined, fetch: (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch });
    // No key on this launch: the account is kept, nothing can be saved, so the status says so with no reconnect.
    const keyless = new PersonConnections(dir, () => ({ kind: "unavailable", reason: "The encrypted credential store could not be read on this launch." }));
    const noKey = keyless.readGithub("pr_a");
    expect(noKey).toEqual({ unreadable: "key" });
    expect(connect.status("pr_a", noKey.connection, noKey.unreadable)).toMatchObject({ state: "error", code: "store_unavailable" });
    expect(() => keyless.setGithub("pr_a", { token: "github-fixture-2", login: "alice", via: "device", connectedAt: 2 })).toThrow(PersonConnectionsError);
    expect(new PersonConnections(dir, () => key).github("pr_a")?.login).toBe("alice");
    // A person who never connected still reads as not connected.
    const empty = keyless.readGithub("pr_b");
    expect(connect.status("pr_b", empty.connection, empty.unreadable)).toEqual({ state: "none", deviceFlow: true });
    // Sealed under another key: Connect GitHub again works. The old store is kept beside, the new account saved.
    const other = new PersonConnections(dir, () => ({ kind: "key", key: Buffer.alloc(32, 9) }));
    const sealed = other.readGithub("pr_a");
    expect(sealed).toEqual({ unreadable: "sealed" });
    expect(connect.status("pr_a", sealed.connection, sealed.unreadable)).toMatchObject({ state: "error", code: "store_sealed" });
    // The action the status offers (here the pasted token; the device flow saves the same way).
    const again = new GithubConnect({ clientId: () => "Iv1.test", now: () => 3, save: (id, value) => other.setGithub(id, value), fetch: (async () => Response.json({ login: "alice" })) as unknown as typeof fetch });
    await again.connectWithToken("pr_a", "github-fixture-3");
    expect(again.status("pr_a", other.readGithub("pr_a").connection)).toMatchObject({ state: "connected", login: "alice" });
    expect(new PersonConnections(dir, () => ({ kind: "key", key: Buffer.alloc(32, 9) })).github("pr_a")?.connectedAt).toBe(3);
    const kept = readdirSync(principalDir(dir, "pr_a")).filter((name) => name.startsWith("capabilities.enc.unreadable-"));
    expect(kept).toHaveLength(1);
    // The kept copy still opens with its own key.
    writeFileSync(join(principalDir(dir, "pr_a"), "capabilities.enc"), readFileSync(join(principalDir(dir, "pr_a"), kept[0]!)));
    expect(new PersonConnections(dir, () => key).github("pr_a")?.connectedAt).toBe(1);
  });

  it("does not fall back to the legacy file when the new store is corrupt", () => {
    const { dir, connections } = store();
    const old = legacyFile(dir, "pr_a", { version: 1, mcpServers: {}, github: { token: "github-fixture", login: "alice", via: "token", connectedAt: 1 } });
    const current = join(principalDir(dir, "pr_a"), "capabilities.enc");
    writeFileSync(current, "broken-current-fixture");
    expect(() => connections.github("pr_a")).toThrow(PersonConnectionsError);
    expect(() => connections.setAssignedSkills("pr_a", ["docs"])).toThrow(PersonConnectionsError);
    expect(readFileSync(current, "utf8")).toBe("broken-current-fixture");
    expect(existsSync(old)).toBe(true);
  });

  it("keeps plugin state, configuration and skill references in the same encrypted personal store", () => {
    const { dir, connections } = store();
    const plugins = { version: 2 as const, plugins: { "docs@market": { name: "docs", marketplace: "market", enabled: true, installedAt: 1, updatedAt: 1, removed: [], declaredMcpServers: ["docs"] } } };
    connections.setPluginState("pr_a", plugins);
    connections.setPluginValues("pr_a", { "docs@market": { region: "fixture-region" } });
    connections.setAssignedSkills("pr_a", ["release-notes", "docs", "docs"]);
    connections.setGithub("pr_a", { token: "github-fixture", login: "alice", via: "token", connectedAt: 1 });
    const again = new PersonConnections(dir, () => key);
    expect(again.pluginState("pr_a")).toEqual(plugins);
    expect(again.pluginValues("pr_a")).toEqual({ "docs@market": { region: "fixture-region" } });
    expect(again.assignedSkills("pr_a")).toEqual(["docs", "release-notes"]);
    expect(again.read("pr_b")).toMatchObject({ plugins: { plugins: {} }, pluginValues: {}, assignedSkills: [] });
    const onDisk = readFileSync(join(principalDir(dir, "pr_a"), "capabilities.enc"), "utf8");
    expect(onDisk).not.toContain("fixture-region");
    expect(onDisk).not.toContain("github-fixture");
    expect(onDisk).not.toContain("docs@market");
    const detached = again.pluginState("pr_a");
    detached.plugins["docs@market"]!.enabled = false;
    expect(again.pluginState("pr_a").plugins["docs@market"]!.enabled).toBe(true);
  });

  it("refuses a person id that would leave the people folder", () => {
    expect(() => principalDir("/data", "../x")).toThrow(PrincipalDirError);
    expect(() => principalDir("/data", "..")).toThrow(PrincipalDirError);
  });
});

describe("personalMcpHostRefusal", () => {
  it("refuses private, loopback and metadata addresses, by literal or by name", async () => {
    const { personalMcpHostRefusal } = await import("./person-connections.ts");
    expect(await personalMcpHostRefusal("https://169.254.169.254/mcp")).toBeTruthy();
    expect(await personalMcpHostRefusal("https://127.0.0.1/mcp")).toBeTruthy();
    expect(await personalMcpHostRefusal("https://[::1]/mcp")).toBeTruthy();
    expect(await personalMcpHostRefusal("https://internal.example/mcp", { lookup: async () => [{ address: "10.0.0.5", family: 4 }] })).toBeTruthy();
    expect(await personalMcpHostRefusal("https://api.githubcopilot.com/mcp/", { lookup: async () => [{ address: "140.82.112.21", family: 4 }] })).toBeNull();
    expect(await personalMcpHostRefusal("http://127.0.0.1:9/mcp", { allowPrivate: true })).toBeNull();
  });

  // An address inside one person's Tailscale network is the one private address
  // their own bots may reach, and only while their own node is on it. Example
  // names and addresses only, never a real host.
  const noDns = async (): Promise<never> => { throw new Error("no such name"); };
  it("takes a tailnet address for the person whose network it is, and nobody else's", async () => {
    const tailnet = "http://workstation.example.ts.net:9001/mcp";
    expect(await personalMcpHostRefusal(tailnet, { tailnet: true, personal: true })).toBeNull();
    expect(await personalMcpHostRefusal(tailnet, { tailnet: false, personal: true })).toBe(PERSONAL_MCP_TAILNET_REFUSAL);
    expect(await personalMcpHostRefusal(tailnet, { personal: true })).toBe(PERSONAL_MCP_TAILNET_REFUSAL);
    // MagicDNS names are their node's to resolve: a lookup that fails on the
    // host is no evidence against them.
    expect(await personalMcpHostRefusal(tailnet, { tailnet: true, lookup: noDns })).toBeNull();
    expect(await personalMcpHostRefusal(tailnet, { tailnet: false, lookup: noDns })).toBe(PERSONAL_MCP_TAILNET_REFUSAL);
    expect(await personalMcpHostRefusal("http://100.64.9.9:9001/mcp", { tailnet: true })).toBeNull();
    expect(await personalMcpHostRefusal("http://100.64.9.9:9001/mcp")).toBe(PERSONAL_MCP_TAILNET_REFUSAL);
  });

  // Saving the address and mounting it are two answers: a mount also needs a
  // path into that network, and a launch without one keeps the server out of
  // the turn instead of handing it to an engine that cannot dial it.
  it("refuses to mount a tailnet address for a launch that cannot dial it", async () => {
    const tailnet = "http://workstation.example.ts.net:9001/mcp";
    // the person may save it: their network is connected, dialable is not asked
    expect(await personalMcpHostRefusal(tailnet, { tailnet: true })).toBeNull();
    expect(await personalMcpHostRefusal(tailnet, { tailnet: true, dialable: true })).toBeNull();
    expect(await personalMcpHostRefusal(tailnet, { tailnet: true, dialable: false, personal: true })).toBe(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL);
    expect(await personalMcpHostRefusal("http://100.64.9.9:9001/mcp", { tailnet: true, dialable: false, personal: true })).toBe(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL);
    // their network is the first question: no path is not the reason when they
    // have no node on it at all
    expect(await personalMcpHostRefusal(tailnet, { tailnet: false, dialable: false, personal: true })).toBe(PERSONAL_MCP_TAILNET_REFUSAL);
    // and the mount of a public address never asks the path
    const publicName = async () => [{ address: "140.82.112.21", family: 4 as const }];
    expect(await personalMcpHostRefusal("https://api.githubcopilot.com/mcp/", { dialable: false, lookup: publicName })).toBeNull();
  });

  // Each refusal carries which fact it is: their network off, no path into it
  // yet, an address private to this server. A screen words the reason, so it
  // never sends the person to fix the wrong thing. Example addresses only.
  it("carries the reason of each refusal", async () => {
    const tailnet = "http://workstation.example.ts.net:9001/mcp";
    expect((await personalMcpHostRefusalDetail(tailnet, { tailnet: true, dialable: false, personal: true }))?.reason).toBe("route_not_ready");
    expect((await personalMcpHostRefusalDetail(tailnet, { tailnet: false, personal: true }))?.reason).toBe("tailnet_off");
    // no node on that network is the reason before any path is asked
    expect((await personalMcpHostRefusalDetail("http://100.64.9.9:9001/mcp", { dialable: false }))?.reason).toBe("tailnet_off");
    expect((await personalMcpHostRefusalDetail("https://10.0.0.5:9001/mcp"))?.reason).toBe("private_address");
    // their own computer away is its own reason, never a private address
    expect((await personalMcpHostRefusalDetail("http://127.0.0.1:9001/mcp", { personal: true }))?.reason).toBe("computer_off");
    expect(await personalMcpHostRefusalDetail("http://127.0.0.1:9001/mcp", { ownComputer: true, personal: true })).toBeNull();
    // connected, and not to be asked: each state says what the person does
    for (const state of ["computer_off", "computer_network_off", "computer_outdated"] as const) {
      const refused = await personalMcpAddressAnswer("http://localhost:9001/mcp", { ownComputer: state, personal: true });
      expect(refused, state).toMatchObject({ route: "computer", refusal: { reason: state } });
    }
    expect((await personalMcpHostRefusal("http://127.0.0.1:9001/mcp", { ownComputer: "computer_network_off", personal: true }))).toBe(PERSONAL_MCP_LOCAL_NETWORK_REFUSAL);
    expect((await personalMcpHostRefusal("http://127.0.0.1:9001/mcp", { ownComputer: "computer_outdated", personal: true }))).toBe(PERSONAL_MCP_LOCAL_OUTDATED_REFUSAL);
    // for any caller that is not a person's own server, loopback is this host's
    expect((await personalMcpHostRefusalDetail("http://127.0.0.1:9001/mcp", { ownComputer: true }))?.reason).toBe("private_address");
    expect(await personalMcpHostRefusalDetail(tailnet, { tailnet: true, dialable: true })).toBeNull();
    // a name this server cannot resolve is none of the three
    expect((await personalMcpHostRefusalDetail("https://nowhere.example/mcp", { lookup: noDns }))?.reason).toBeNull();
  });

  // The exception for their network is granted by the TEXT of the address only.
  // An ordinary name is dialled by the Sagax host, so a DNS answer in a tailnet
  // range is the host's own neighbourhood (its own tailnet, a cloud's
  // carrier-grade NAT), never theirs: refused as private, node or no node, and
  // the route says the host would have dialled it.
  it("refuses an ordinary name whose DNS answers in a tailnet range, node or no node", async () => {
    const four = async () => [{ address: "100.64.9.9", family: 4 as const }];
    const six = async () => [{ address: "fd7a:115c:a1e0::9", family: 6 as const }];
    const mixed = async () => [{ address: "140.82.112.21", family: 4 as const }, { address: "100.64.9.9", family: 4 as const }];
    const mapped = async () => [{ address: "::ffff:100.64.9.9", family: 6 as const }];
    for (const [url, lookup] of [
      ["http://mcp.example.com:9001/mcp", four],
      ["https://mcp.example.com/mcp", six],
      ["https://mcp.example.com/mcp", mixed],
      ["https://mcp.example.com/mcp", mapped],
    ] as const) {
      for (const tailnet of [true, false]) {
        const answer = await personalMcpAddressAnswer(url, { tailnet, dialable: true, personal: true, lookup });
        expect(answer, `${url} ${tailnet}`).toMatchObject({ route: "host", refusal: { reason: "private_address" } });
      }
    }
    // a mapped address of another private range stays a private one too
    const mappedLan = async () => [{ address: "::ffff:10.0.0.5", family: 6 as const }];
    expect(await personalMcpHostRefusalDetail("https://internal.example/mcp", { tailnet: true, lookup: mappedLan })).toMatchObject({ reason: "private_address" });
  });

  // The check and the mount read one route: an address written as theirs goes
  // through their node, and nothing the host's DNS says can move it there.
  it("names the route the mount takes from the text of the address", async () => {
    expect(personalMcpRoute("http://workstation.example.ts.net:9001/mcp", { tailnet: true })).toBe("tailnet");
    expect(personalMcpRoute("http://100.64.9.9:9001/mcp", { tailnet: false })).toBe("tailnet");
    expect(personalMcpRoute("http://[fd7a:115c:a1e0::9]:9001/mcp", { tailnet: true })).toBe("tailnet");
    expect(personalMcpRoute("https://mcp.example.com/mcp", { tailnet: true })).toBe("host");
    expect(personalMcpRoute("https://box.example.ts.net/mcp", { tailnet: false })).toBe("host");
    expect((await personalMcpAddressAnswer("http://workstation.example.ts.net:9001/mcp", { tailnet: true, dialable: true })).route).toBe("tailnet");
  });

  // A public address under ts.net (a Tailscale Funnel) saved by someone with no
  // node of their own keeps working exactly as before this rule: a public
  // address, checked by the host's DNS and dialled by the host. Only a private
  // answer, or `http://`, sends them to connect their network.
  it("keeps a public ts.net address with no node of theirs a public address, as before", async () => {
    const funnel = "https://box.example.ts.net/mcp";
    const publicName = async () => [{ address: "140.82.112.21", family: 4 as const }];
    expect(await personalMcpAddressAnswer(funnel, { tailnet: false, dialable: false, personal: true, lookup: publicName })).toEqual({ route: "host", refusal: null, address: "140.82.112.21" });
    expect(await personalMcpAddressAnswer(funnel, { personal: true, lookup: publicName })).toEqual({ route: "host", refusal: null, address: "140.82.112.21" });
    // a plugin's own server and a public fetch ask the same question the same way
    expect(await personalMcpHostRefusal(funnel, { lookup: publicName })).toBeNull();
    // a name that does not resolve publicly, or resolves privately, is their network
    const tailnetName = async () => [{ address: "100.64.9.9", family: 4 as const }];
    expect((await personalMcpAddressAnswer(funnel, { personal: true, lookup: noDns })).refusal?.reason).toBe("tailnet_off");
    expect((await personalMcpAddressAnswer(funnel, { personal: true, lookup: tailnetName })).refusal?.reason).toBe("tailnet_off");
    // and http never goes from the host in the clear
    expect((await personalMcpAddressAnswer("http://box.example.ts.net/mcp", { personal: true, lookup: publicName })).refusal?.reason).toBe("tailnet_off");
    // once their node is connected, the same address goes through it
    expect(await personalMcpAddressAnswer(funnel, { tailnet: true, dialable: true, personal: true, lookup: publicName })).toEqual({ route: "tailnet", refusal: null });
  });

  // The same public address for a person whose node IS connected, on a launch
  // with no path into their network (this rule without the route, or an install
  // with no server environments): it stays on the host's route and mounts as it
  // did before this rule. A launch that cannot reach their network must never
  // take away a public address they already used. Only what the host may not
  // dial is left out, and the reason is the missing path, not their network.
  it("keeps a public ts.net address on the host's route while no path into their network exists", async () => {
    const funnel = "https://box.example.ts.net/mcp";
    const publicName = async () => [{ address: "140.82.112.21", family: 4 as const }];
    const tailnetName = async () => [{ address: "100.64.9.9", family: 4 as const }];
    expect(personalMcpRoute(funnel, { tailnet: true, dialable: false })).toBe("host");
    expect(await personalMcpAddressAnswer(funnel, { tailnet: true, dialable: false, personal: true, lookup: publicName })).toEqual({ route: "host", refusal: null, address: "140.82.112.21" });
    // a machine of their network (no public answer, or http): the host never
    // dials it, and the row says the path is what is missing
    for (const [url, lookup] of [[funnel, noDns], [funnel, tailnetName], ["http://box.example.ts.net/mcp", publicName]] as const) {
      expect(await personalMcpAddressAnswer(url, { tailnet: true, dialable: false, personal: true, lookup }), url).toMatchObject({ route: "host", refusal: { reason: "route_not_ready" } });
    }
    // an address in a tailnet range is never public: their node's or nobody's
    expect(personalMcpRoute("http://100.64.9.9:9001/mcp", { tailnet: true, dialable: false })).toBe("tailnet");
    // a person who saves it is not asked about the path (`dialable` left out)
    expect(personalMcpRoute(funnel, { tailnet: true })).toBe("tailnet");
  });

  it("keeps every other private address refused, node or no node", async () => {
    for (const url of ["https://127.0.0.1/mcp", "https://[::1]/mcp", "https://169.254.169.254/mcp", "https://10.0.0.5/mcp", "https://192.168.1.10/mcp", "http://localhost:9001/mcp", "https://172.16.0.1/mcp"]) {
      expect(await personalMcpHostRefusal(url, { tailnet: true, lookup: async () => [{ address: "127.0.0.1", family: 4 as const }] }), url).toBeTruthy();
    }
    const lan = async () => [{ address: "10.0.0.5", family: 4 as const }];
    expect(await personalMcpHostRefusal("https://internal.example/mcp", { tailnet: true, lookup: lan })).toBeTruthy();
    // and the public rule is untouched
    const publicName = async () => [{ address: "140.82.112.21", family: 4 as const }];
    expect(await personalMcpHostRefusal("https://api.githubcopilot.com/mcp/", { tailnet: true, lookup: publicName })).toBeNull();
  });
});

describe("a personal server saved on the person's tailnet", () => {
  const tailnetUrl = "http://workstation.example.ts.net:9001/mcp";

  it("saves http there, and still refuses http anywhere else", () => {
    expect(parsePersonalMcpInput({ name: "lab", url: tailnetUrl }, 1).server).toMatchObject({ kind: "remote", type: "http", url: tailnetUrl });
    expect(parsePersonalMcpInput({ name: "lab", url: "http://100.64.9.9:9001/mcp" }, 1).server).toMatchObject({ kind: "remote" });
    expect(parsePersonalMcpInput({ name: "lab", url: "https://workstation.example.ts.net/mcp" }, 1).server).toMatchObject({ kind: "remote" });
    // `http://` on the person's own computer is the other path that carries it
    // (inside their own desktop tunnel), so it is not in this list
    for (const bad of [{ name: "a", url: "http://example.com/mcp" }, { name: "a", url: "http://10.0.0.5:9001/mcp" }]) {
      expect(() => parsePersonalMcpInput(bad, 1), bad.url).toThrow(PersonConnectionsError);
    }
    // the scheme rule has its own code, which a screen words in its own language
    let refused: unknown;
    try { parsePersonalMcpInput({ name: "a", url: "http://example.com/mcp" }, 1); } catch (error) { refused = error; }
    expect(refused).toMatchObject({ code: "https_required" });
  });

  it("names the path the saved server takes, for the person's own list", () => {
    expect(listingOf("lab", parsePersonalMcpInput({ name: "lab", url: tailnetUrl }, 1).server))
      .toMatchObject({ tailnet: true, domain: "workstation.example.ts.net" });
    expect(listingOf("docs", parsePersonalMcpInput({ name: "docs", url: "https://docs.example.com/mcp" }, 1).server))
      .toMatchObject({ tailnet: false });
  });
});

// The same rule, answered for a port on the person's own computer: their own
// desktop tunnel is the route, so the answer is per person, and the address is
// never dialled from this host. Example addresses only.
describe("a personal server saved on the person's own computer", () => {
  const localUrl = "http://127.0.0.1:3000/mcp";
  const tailnetAddress = "http://100.64.9.9:9001/mcp";
  const lanName = async () => [{ address: "10.0.0.5", family: 4 as const }];

  it("saves http there, and still refuses http on any other private address", () => {
    for (const url of ["http://127.0.0.1:3000/mcp", "http://localhost:3000/mcp", "http://[::1]:3000/mcp"]) {
      expect(parsePersonalMcpInput({ name: "lab", url }, 1).server).toMatchObject({ kind: "remote", type: "http", url });
    }
    for (const bad of [{ name: "a", url: "http://10.0.0.5:3000/mcp" }, { name: "a", url: "http://192.168.1.10:3000/mcp" }, { name: "a", url: "http://169.254.169.254:3000/mcp" }]) {
      expect(() => parsePersonalMcpInput(bad, 1), bad.url).toThrow(PersonConnectionsError);
    }
  });

  it("takes that port for the person whose computer is connected, and nobody else's", async () => {
    expect(await personalMcpHostRefusal(localUrl, { personal: true })).toBe(PERSONAL_MCP_LOCAL_REFUSAL);
    expect(await personalMcpHostRefusal(localUrl, { ownComputer: false, personal: true })).toBe(PERSONAL_MCP_LOCAL_REFUSAL);
    expect(await personalMcpHostRefusal(localUrl, { ownComputer: true, personal: true })).toBeNull();
    expect(await personalMcpHostRefusal("http://[::1]:3000/mcp", { ownComputer: true, personal: true })).toBeNull();
    // the two private paths stay two questions: their computer open does not
    // take a LAN address, and their tailnet open does not take their loopback
    const lan = await personalMcpHostRefusal("http://internal.example/mcp", { ownComputer: true, tailnet: true, personal: true, lookup: lanName });
    expect(lan).toBeTruthy();
    expect(lan).not.toBe(PERSONAL_MCP_LOCAL_REFUSAL);
    expect(await personalMcpHostRefusal(tailnetAddress, { ownComputer: true, personal: true })).toBe(PERSONAL_MCP_TAILNET_REFUSAL);
  });

  // Only an address WRITTEN as loopback follows their tunnel: a name whose DNS
  // answers loopback is dialled by the host, so it is this host's own loopback,
  // refused as a private address even while their computer is connected.
  it("refuses a name whose DNS answers loopback, even with their computer connected", async () => {
    const loopbackName = async () => [{ address: "127.0.0.1", family: 4 as const }];
    const answer = await personalMcpAddressAnswer("http://dev.example.com:3000/mcp", { ownComputer: true, personal: true, lookup: loopbackName });
    expect(answer).toMatchObject({ route: "host", refusal: { reason: "private_address" } });
    const six = async () => [{ address: "::1", family: 6 as const }];
    expect((await personalMcpAddressAnswer("https://dev.example.com/mcp", { ownComputer: true, personal: true, lookup: six })).refusal?.reason).toBe("private_address");
    // the route of an address written as loopback is their computer
    expect((await personalMcpAddressAnswer(localUrl, { ownComputer: true, personal: true })).route).toBe("computer");
  });

  // Their computer is reached under a name no certificate names, so https can
  // never work there: it is refused when saved, with its own code.
  it("refuses https on their own computer, with its own code", () => {
    let refused: unknown;
    try { parsePersonalMcpInput({ name: "lab", url: "https://127.0.0.1:3000/mcp" }, 1); } catch (error) { refused = error; }
    expect(refused).toMatchObject({ code: "https_on_computer" });
    // a lab dials it as written
    expect(parsePersonalMcpInput({ name: "lab", url: "https://127.0.0.1:3000/mcp" }, 1, true).server).toMatchObject({ kind: "remote" });
  });

  it("asks no DNS for localhost, because the machine that answers it is the one calling", async () => {
    const noDns = async () => { throw new Error("the host's DNS has nothing to say about this machine"); };
    expect(await personalMcpHostRefusal("http://localhost:3000/mcp", { ownComputer: true, personal: true, lookup: noDns })).toBeNull();
    expect(await personalMcpHostRefusal("http://localhost:3000/mcp", { ownComputer: false, personal: true, lookup: noDns })).toBe(PERSONAL_MCP_LOCAL_REFUSAL);
  });

  it("names the path the saved server takes, for the person's own list", () => {
    expect(listingOf("lab", parsePersonalMcpInput({ name: "lab", url: localUrl }, 1).server))
      .toMatchObject({ ownComputer: true, tailnet: false, domain: "127.0.0.1" });
    expect(listingOf("lab", parsePersonalMcpInput({ name: "lab", url: tailnetAddress }, 1).server))
      .toMatchObject({ ownComputer: false, tailnet: true });
    expect(listingOf("docs", parsePersonalMcpInput({ name: "docs", url: "https://docs.example.com/mcp" }, 1).server))
      .toMatchObject({ ownComputer: false, tailnet: false });
  });
});

// 2026-10-28: add_mcp_server on an organization server adds to the person's
// own servers; what the bot sends becomes that list's own input
describe("personalMcpInputFromAgent", () => {
  it("maps a remote url, one header or OAuth, and a command in the person's environment", () => {
    expect(personalMcpInputFromAgent({ name: "notes", url: "https://mcp.example.com/mcp" })).toEqual({ name: "notes", url: "https://mcp.example.com/mcp", type: "http", auth: "none" });
    expect(personalMcpInputFromAgent({ name: "notes", url: "https://mcp.example.com/sse", type: "sse", headers: { "X-Api-Key": "k1" } }))
      .toEqual({ name: "notes", url: "https://mcp.example.com/sse", type: "sse", auth: "token", headerName: "X-Api-Key", token: "k1" });
    expect(personalMcpInputFromAgent({ name: "notes", url: "https://mcp.example.com/mcp", oauth: {} })).toMatchObject({ auth: "oauth" });
    expect(personalMcpInputFromAgent({ name: "files", command: "npx", args: ["-y", "server"], env: { A: "1" } }))
      .toEqual({ name: "files", command: "npx", args: ["-y", "server"], env: { A: "1" }, runsIn: "environment" });
    const parsed = parsePersonalMcpInput(personalMcpInputFromAgent({ name: "notes", url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer t" } }));
    expect(parsed.server).toMatchObject({ kind: "remote", auth: "token", headerName: "Authorization", token: "Bearer t" });
  });

  it("says why it cannot be one of the person's servers", () => {
    expect(personalMcpInputFromAgent({ name: "n", url: "https://a.example.com", headers: { A: "1", B: "2" } })).toMatch(/one header/);
    expect(personalMcpInputFromAgent({ name: "n", url: "https://a.example.com", oauth: { clientId: "c" } })).toMatch(/pre-registered/);
    expect(personalMcpInputFromAgent({ name: "n", url: "https://a.example.com", command: "x" })).toMatch(/not both/);
    expect(personalMcpInputFromAgent({ name: "n", command: "x", args: [1] })).toMatch(/args/);
    expect(personalMcpInputFromAgent(null)).toMatch(/url or a command/);
  });
});

/** A GitHub App with expiring user tokens (the default for a GitHub App):
 * each access token ends 8 hours after it is issued, a refresh token
 * (6 months, turned over at each use) renews it. */
function githubAppWithExpiringTokens(clock: { now: number }) {
  const live = new Map<string, number>();
  const refresh = new Set<string>();
  const refreshBodies: string[] = [];
  let issued = 0;
  const issue = () => {
    issued += 1;
    const token = `ghu_token_${issued}`;
    const refreshToken = `ghr_refresh_${issued}`;
    live.set(token, clock.now + 28_800_000);
    refresh.add(refreshToken);
    return { access_token: token, token_type: "bearer", scope: "", expires_in: 28_800, refresh_token: refreshToken, refresh_token_expires_in: 15_897_600 };
  };
  let polls = 0;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
    if (url === "https://github.com/login/device/code") {
      return Response.json({ device_code: "dev-app", user_code: "APPS-0001", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 });
    }
    if (url === "https://github.com/login/oauth/access_token") {
      if (body.get("grant_type") === "refresh_token") {
        refreshBodies.push(body.toString());
        const used = body.get("refresh_token") ?? "";
        if (!refresh.delete(used)) return Response.json({ error: "bad_refresh_token" });
        return Response.json(issue());
      }
      polls += 1;
      return Response.json(polls === 1 ? { error: "authorization_pending" } : issue());
    }
    if (url === "https://api.github.com/user") {
      const token = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
      const ends = live.get(token);
      if (ends === undefined || ends <= clock.now) return new Response("{}", { status: 401 });
      return Response.json({ login: "octo-app" });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetcher, refreshBodies };
}

describe("#4155: a GitHub App's expiring token survives the start of a newer version", () => {
  it("renews the token with the saved refresh token instead of showing the account as refused", async () => {
    const { dir, connections } = store();
    const clock = { now: Date.UTC(2026, 10, 13, 9) };
    const github = githubAppWithExpiringTokens(clock);
    const firstRun = new GithubConnect({
      clientId: () => "Iv1.orgapp", fetch: github.fetcher, now: () => clock.now, minIntervalMs: 5,
      save: (principalId, connection) => connections.setGithub(principalId, connection),
      current: (principalId) => connections.github(principalId),
    });
    await firstRun.startDeviceFlow("pr_a");
    await vi.waitFor(() => expect(connections.github("pr_a")).toBeTruthy(), { timeout: 5_000, interval: 10 });
    expect(connections.github("pr_a")).toMatchObject({ token: "ghu_token_1", refreshToken: "ghr_refresh_1", clientId: "Iv1.orgapp", expiresAt: clock.now + 28_800_000 });

    // The next version starts over the same data folder, 9 hours later.
    clock.now += 9 * 3_600_000;
    const restarted = new PersonConnections(dir, () => key);
    const nextRun = new GithubConnect({
      clientId: () => "Ov23li.builtin", fetch: github.fetcher, now: () => clock.now,
      save: (principalId, connection) => restarted.setGithub(principalId, connection),
      current: (principalId) => restarted.github(principalId),
    });
    const status = await nextRun.probeStatus("pr_a", restarted.github("pr_a"));
    expect(status).toMatchObject({ state: "connected", login: "octo-app" });
    // Renewed with the app the token belongs to, and no client secret.
    expect(github.refreshBodies).toEqual(["client_id=Iv1.orgapp&grant_type=refresh_token&refresh_token=ghr_refresh_1"]);
    // Saved: the start after this one reads the renewed token and refresh token.
    expect(new PersonConnections(dir, () => key).github("pr_a")).toMatchObject({ token: "ghu_token_2", refreshToken: "ghr_refresh_2", login: "octo-app" });
  });

  it("keeps an OAuth App's token, which does not expire, as it was saved", () => {
    const { dir, connections } = store();
    connections.setGithub("pr_a", { token: "gho_plain", login: "alice", via: "device", connectedAt: 1 });
    expect(new PersonConnections(dir, () => key).github("pr_a")).toEqual({ token: "gho_plain", login: "alice", via: "device", connectedAt: 1 });
  });
});

it("stores personal MCP pointers and resolves only the requested runtime copy", () => {
  const { dir } = store();
  const vault = new CredentialVault(dir, () => key);
  const reveal = vi.spyOn(vault, "reveal");
  const connections = new PersonConnections(dir, () => key, vault);
  const server = parsePersonalMcpInput({ name: "docs", url: "https://example.org", auth: "token", token: "demo" }, 1).server;
  connections.add("ada", "docs", server);
  const stored = connections.servers("ada").docs;
  if (stored.kind !== "remote") throw new Error("Expected remote");
  expect(stored.token).toMatch(/^vault:[0-9a-f]{24}$/);
  expect(reveal).not.toHaveBeenCalled();
  expect(connections.runtimeServer("ada", "docs")).toMatchObject({ token: "demo" });
  expect(reveal).toHaveBeenCalledWith("ada", stored.token?.slice(6), "apiKey");
  expect(connections.servers("ada").docs).toEqual(stored);
});

it("keeps whitespace in legacy command values across migration and restart", () => {
  const { dir } = store();
  const vault = new CredentialVault(dir, () => key);
  const env = { KEY: "  demo ", MODE: "vault:secret/data/app#token" };
  const server = parsePersonalMcpInput({ name: "notes", command: "node", env }, 1).server;
  legacyFile(dir, "ada", { version: 1, mcpServers: { notes: server } });
  const saved = new PersonConnections(dir, () => key, vault).servers("ada");
  expect(JSON.stringify(saved)).not.toContain("demo");
  const restarted = new PersonConnections(dir, () => key, vault);
  expect(restarted.runtimeServer("ada", "notes")).toMatchObject({ env });
  expect(restarted.servers("ada")).toEqual(saved);
});
