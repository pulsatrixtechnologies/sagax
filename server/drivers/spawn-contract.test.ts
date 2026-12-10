// Why a pooled engine process was relaunched: the changed fields of its
// spawn contract by name, never their values; and a call's per-turn tokens
// left out of the contract (server/drivers/spawn-contract.ts).
import { describe, expect, it } from "vitest";

import { readFileSync, statSync } from "node:fs";

import { contractChanges, modelOnlyChange, perspicaxTokenFile, sandboxTokenFile, switchesCover, turnFiles, turnSwitches, warmPerspicaxEnv, warmSandboxEnv, withoutTurnTokens } from "./spawn-contract.ts";

describe("spawn contract", () => {
  it("names the fields that changed, never their values", () => {
    const before = { args: ["-p"], mcpServers: { agents: { env: { SAGAX_COMMS_TOKEN: "secret-one", SAGAX_BOT_ID: "b" } } }, model: "a" };
    const after = { args: ["-p"], mcpServers: { agents: { env: { SAGAX_COMMS_TOKEN: "secret-two", SAGAX_BOT_ID: "b" } } }, model: "b" };
    const changes = contractChanges(before, after);
    expect(changes).toEqual(["mcpServers.agents.env.SAGAX_COMMS_TOKEN", "model"]);
    expect(changes.join(" ")).not.toContain("secret");
    expect(contractChanges(before, structuredClone(before))).toEqual([]);
    expect(contractChanges({ a: 1, b: 2, c: 3 }, { a: 2, b: 3, c: 4 }, 2)).toHaveLength(2);
  });

  it("says when the model is all that changed, so the live process can be moved to it", () => {
    const launch = (model: string, more: Record<string, unknown> = {}) => ({ args: ["-p", "--effort", "low", "--model", model], system: "s", model, cwd: "/w", ...more });
    expect(modelOnlyChange(launch("fast"), launch("strong"))).toBe("strong");
    // the same model, another difference beside the model, or a side without a model: a relaunch
    expect(modelOnlyChange(launch("fast"), launch("fast"))).toBeNull();
    expect(modelOnlyChange(launch("fast"), launch("strong", { system: "other" }))).toBeNull();
    expect(modelOnlyChange(launch("fast"), launch("strong", { cwd: "/elsewhere" }))).toBeNull();
    expect(modelOnlyChange({ args: ["-p"], model: null }, launch("strong"))).toBeNull();
    expect(modelOnlyChange(launch("fast"), { args: ["-p"], model: null })).toBeNull();
    // the changed argument must be the value of --model, on both sides
    expect(modelOnlyChange({ args: ["-p", "--effort", "low"], model: "fast" }, { args: ["-p", "--effort", "high"], model: "strong" })).toBeNull();
    expect(modelOnlyChange(undefined, launch("strong"))).toBeNull();
  });

  it("masks a turn token so two turns of one call make the same contract", () => {
    const turn = (token: string) => ({ agents: { command: "node", env: { SAGAX_COMMS_TOKEN: token, SAGAX_COMMS_TOKEN_FILE: "/x" } }, ogb: { command: "node" } });
    expect(JSON.stringify(withoutTurnTokens(turn("one")))).toBe(JSON.stringify(withoutTurnTokens(turn("two"))));
    expect(JSON.stringify(withoutTurnTokens(turn("one")))).not.toContain("one");
    // the original is left as it was (it is what the process is given)
    const servers = turn("one");
    withoutTurnTokens(servers);
    expect(servers.agents.env.SAGAX_COMMS_TOKEN).toBe("one");
  });

  // A personal server on the person's tailnet carries its route key in its
  // headers. The key is the conversation's, the same at every turn while it
  // lives, so it is part of the contract like any header of theirs: the same key
  // keeps a warm process, and a key that was replaced launches the engine again
  // with the new one. A mask here would leave a warm process holding a key that
  // opens nothing, for as long as it stays warm.
  it("keeps the tailnet route key in the contract, so no process outlives its key", () => {
    const turn = (key: string) => ({ lab: { type: "http", url: "http://127.0.0.1:4100/0123456789abcdef0123456789abcdef", headers: { Authorization: "Bearer theirs", "x-sagax-route-key": key } } });
    expect(JSON.stringify(withoutTurnTokens(turn("k1")))).toBe(JSON.stringify(withoutTurnTokens(turn("k1"))));
    expect(contractChanges(withoutTurnTokens(turn("k1")), withoutTurnTokens(turn("k2")))).toEqual(["lab.headers.x-sagax-route-key"]);
  });

  it("masks the turn depth and the agents switches, and says when a live process covers a turn", () => {
    const servers = (depth: string, route: string, files = true) => ({ agents: { env: {
      SAGAX_COMMS_TOKEN: `x${depth}`, SAGAX_TURN_DEPTH: depth, SAGAX_ROUTE_MESSAGES: route, SAGAX_OWN_THREAD_CREATION: route,
      ...(files ? { SAGAX_COMMS_TOKEN_FILE: "/t", SAGAX_TURN_DEPTH_FILE: "/t.depth" } : {}),
    } }, other: { env: { SAGAX_COMMS_TOKEN: "kept" } } });
    expect(JSON.stringify(withoutTurnTokens(servers("0", "1")))).toBe(JSON.stringify(withoutTurnTokens(servers("1", "0"))));
    // no files written (a full disk): the values stay in the contract
    expect(JSON.stringify(withoutTurnTokens(servers("0", "1", false)))).not.toBe(JSON.stringify(withoutTurnTokens(servers("1", "0", false))));
    // only the agents server is masked
    expect((withoutTurnTokens(servers("0", "1")).other as { env: Record<string, string> }).env.SAGAX_COMMS_TOKEN).toBe("kept");
    const launched = turnSwitches(servers("0", "1"));
    expect(switchesCover(launched, turnSwitches(servers("1", "0")))).toBe(true);
    expect(switchesCover(turnSwitches(servers("1", "0")), launched)).toBe(false);
    expect(switchesCover(undefined, turnSwitches({}))).toBe(true);
  });

  it("keeps a pre-warmed process across turns for the Perspicax account bridge: the capability rides a file", () => {
    const thread = `th-${process.pid}-${Date.now()}`;
    const bridge = (token: string) => ({ command: "node", args: ["bridge"], env: { SAGAX_PERSPICAX_TOKEN: token, SAGAX_THREAD_ID: thread } });
    const warm = { px: { ...bridge("warm-cap"), env: warmPerspicaxEnv(thread, "bot1", bridge("warm-cap").env) } };
    const file = perspicaxTokenFile(thread, "bot1");
    expect(warm.px.env.SAGAX_PERSPICAX_TOKEN_FILE).toBe(file);
    expect(readFileSync(file, "utf8")).toBe("warm-cap");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const turn = { px: { ...bridge("turn-cap"), env: warmPerspicaxEnv(thread, "bot1", bridge("turn-cap").env) } };
    // the same contract: the warm process is the one the turn takes
    expect(JSON.stringify(withoutTurnTokens(warm))).toBe(JSON.stringify(withoutTurnTokens(turn)));
    expect(JSON.stringify(withoutTurnTokens(turn))).not.toContain("cap");
    // the file now holds this turn's capability, which the bridge reads per frame
    expect(readFileSync(file, "utf8")).toBe("turn-cap");
    expect(turnFiles(turn)).toEqual([file]);
    // another bot, another file
    expect(perspicaxTokenFile(thread, "bot2")).not.toBe(file);
    // without a file the value stays in the contract (a relaunch, never a stale capability)
    expect(JSON.stringify(withoutTurnTokens({ px: bridge("one") }))).not.toBe(JSON.stringify(withoutTurnTokens({ px: bridge("two") })));
  });

  it("masks the agents turn values behind the tool gate, and reads the switches through it", () => {
    const inner = (token: string, hop: string) => ({ SAGAX_COMMS_TOKEN: token, SAGAX_COMMS_TOKEN_FILE: "/t", SAGAX_TURN_DEPTH: hop, SAGAX_TURN_DEPTH_FILE: "/t.depth", SAGAX_PEER_HOP: hop, SAGAX_ROUTE_MESSAGES: hop === "1" ? "0" : "1" });
    const gated = (token: string, hop: string) => ({ agents: { command: "node", env: { SAGAX_GATE_NAME: "agents", SAGAX_GATE_UPSTREAM: JSON.stringify({ command: "node", args: ["agents.js"], env: inner(token, hop) }) } } });
    expect(JSON.stringify(withoutTurnTokens(gated("one", "0")))).toBe(JSON.stringify(withoutTurnTokens(gated("two", "1"))));
    expect(JSON.stringify(withoutTurnTokens(gated("one", "0")))).not.toContain("one");
    const config = (token: string) => ({ agents: { env: { SAGAX_GATE_CONFIG_abc: JSON.stringify({ SAGAX_GATE_UPSTREAM: JSON.stringify({ command: "node", env: inner(token, "0") }) }) } } });
    expect(JSON.stringify(withoutTurnTokens(config("one")))).toBe(JSON.stringify(withoutTurnTokens(config("two"))));
    expect(turnSwitches(gated("x", "0"))).toMatchObject({ SAGAX_ROUTE_MESSAGES: true, SAGAX_PEER_TOOLS: true });
    expect(turnFiles(gated("x", "0"))).toEqual(["/t", "/t.depth"]);
    // a person's process serves a teammate's reply; never the other way round
    expect(switchesCover(turnSwitches(gated("x", "0")), turnSwitches(gated("y", "1")))).toBe(true);
    expect(switchesCover(turnSwitches(gated("x", "1")), turnSwitches(gated("y", "0")))).toBe(false);
  });

  it("keeps a process across turns for a relayed stdio server: the capability rides a file (#5976)", () => {
    const thread = `th-stdio-${process.pid}-${Date.now()}`;
    const relayed = (token: string) => ({
      command: "node",
      args: ["user-sandbox-proxy.js"],
      env: { SAGAX_SANDBOX_TOKEN: token, SAGAX_TOOL_SERVER: "sagax-stdio", SAGAX_HARNESS_URL: "http://127.0.0.1:1" },
    });
    const warm = { "demo-server": { ...relayed("cap-one"), env: warmSandboxEnv(thread, "bot1", "demo-server", relayed("cap-one").env) } };
    const file = sandboxTokenFile(thread, "bot1", "demo-server");
    expect(warm["demo-server"].env.SAGAX_SANDBOX_TOKEN_FILE).toBe(file);
    expect(readFileSync(file, "utf8")).toBe("cap-one");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const turn = { "demo-server": { ...relayed("cap-two"), env: warmSandboxEnv(thread, "bot1", "demo-server", relayed("cap-two").env) } };
    expect(JSON.stringify(withoutTurnTokens(warm))).toBe(JSON.stringify(withoutTurnTokens(turn)));
    expect(JSON.stringify(withoutTurnTokens(turn))).not.toContain("cap-");
    expect(readFileSync(file, "utf8")).toBe("cap-two");
    expect(turnFiles(turn)).toEqual([file]);
    // another server name, another file (isolation between mounts)
    expect(sandboxTokenFile(thread, "bot1", "other-server")).not.toBe(file);
    // without a file the value stays in the contract (a relaunch, never a stale capability)
    expect(JSON.stringify(withoutTurnTokens({ "demo-server": relayed("one") }))).not.toBe(JSON.stringify(withoutTurnTokens({ "demo-server": relayed("two") })));
  });

  it("masks a relayed stdio capability behind the tool gate (#5976)", () => {
    const file = "/t/demo.sandbox";
    const gated = (token: string) => ({
      "demo-server": {
        command: "node",
        env: {
          SAGAX_GATE_NAME: "demo-server",
          SAGAX_GATE_UPSTREAM: JSON.stringify({
            command: "node",
            args: ["user-sandbox-proxy.js"],
            env: { SAGAX_SANDBOX_TOKEN: token, SAGAX_SANDBOX_TOKEN_FILE: file, SAGAX_TOOL_SERVER: "sagax-stdio" },
          }),
        },
      },
    });
    expect(JSON.stringify(withoutTurnTokens(gated("cap-a")))).toBe(JSON.stringify(withoutTurnTokens(gated("cap-b"))));
    expect(JSON.stringify(withoutTurnTokens(gated("cap-a")))).not.toContain("cap-a");
    expect(turnFiles(gated("cap-a"))).toEqual([file]);
  });

  // D-20261210-015: the switches that only take tools away are covered on
  // Claude, not compared: a card reply or a teammate's turn without
  // select_computer or skill_manage reuses the person's process.
  it("covers the tool-removing switches on request and keeps every other value", () => {
    const agents = (select: string, phone: string, voice = "0") => ({ agents: { env: {
      SAGAX_COMMS_TOKEN: "t", SAGAX_COMMS_TOKEN_FILE: "/f", SAGAX_SELECT_COMPUTER: select, SAGAX_SKILL_AUTHORING_ENABLED: select,
      SAGAX_CLAIMS: select, SAGAX_GROK_BRIDGE: select, SAGAX_PHONE_TOOLS: phone, SAGAX_VOICE_CALL: voice,
    } } });
    const covered = (servers: Record<string, unknown>) => JSON.stringify(withoutTurnTokens(servers, { coveredSwitches: true }));
    expect(covered(agents("0", "camera"))).toBe(covered(agents("1", "camera,location")));
    // a call adds tools and takes others away: never covered
    expect(covered(agents("1", "camera", "1"))).not.toBe(covered(agents("1", "camera", "0")));
    // other drivers keep comparing them
    expect(JSON.stringify(withoutTurnTokens(agents("0", "camera")))).not.toBe(JSON.stringify(withoutTurnTokens(agents("1", "camera"))));
    const launched = turnSwitches(agents("1", "camera,location"));
    expect(switchesCover(launched, turnSwitches(agents("0", "camera")))).toBe(true);
    expect(switchesCover(turnSwitches(agents("0", "camera")), launched)).toBe(false);
    expect(switchesCover(launched, turnSwitches(agents("1", "camera,contacts")))).toBe(false);
  });
});
