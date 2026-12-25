import { describe, expect, it } from "vitest";

import {
  AUTO_COMPUTER_MCP_NAME,
  AUTO_COMPUTER_RULES,
  COMPUTER_SELECT_TOOL,
  autoComputerGuidance,
  autoComputerReason,
  autoComputerToolRefusal,
  autoComputerUnavailable,
  autoStartLine,
  autoStartTarget,
  pinnedWorkspaceStart,
  workspaceStart,
  parseAutoComputerTarget,
  selectAutoComputer,
  MAX_AUTO_COMPUTER_SWITCHES,
  type AutoComputerState,
} from "./auto-computer.ts";
import type { TurnComputer } from "./device-choice.ts";
import { AUTO_COMPUTER_SERVER, computerSelectTarget } from "../../shared/execution-target.ts";
import { PROXIED_TOOL_SERVERS } from "../user-sandbox-proxy.ts";
import { parseWorkspaceLine, workspaceLineName } from "../../shared/workspace-line.ts";

const auto = (over: Partial<AutoComputerState> = {}): AutoComputerState => ({
  auto: true, selected: "cloud", routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true, ...over,
});

describe("computer_select availability", () => {
  it("is served by its own proxied tool server, named like the UI reads it", () => {
    expect(AUTO_COMPUTER_MCP_NAME).toBe(AUTO_COMPUTER_SERVER);
    expect(PROXIED_TOOL_SERVERS[AUTO_COMPUTER_MCP_NAME].endpoint).toBe("/api/internal/workplace/mcp");
    expect(COMPUTER_SELECT_TOOL.inputSchema.properties.target.enum).toEqual(["this_computer", "browser", "cloud", "local_vm"]);
  });

  it("lists what is available when called without a target", () => {
    const answer = selectAutoComputer(auto(), {}, true);
    expect(answer.ok).toBe(true);
    expect(answer.text).toContain("this_computer, browser, cloud, local_vm");
    expect(answer.changed).toBeUndefined();
  });

  it("keeps a bot order on Auto and refuses a place the order left out", () => {
    const state = auto({ places: ["this_computer", "local_vm"], selected: "local_vm" });
    expect(selectAutoComputer(state, { target: "this_computer" }, true)).toMatchObject({ ok: true, target: "this_computer", changed: true });
    const cloud = selectAutoComputer(state, { target: "cloud" }, true);
    expect(cloud.ok).toBe(false);
    expect(cloud.text).toContain("does not include");
    const browser = selectAutoComputer(state, { target: "browser" }, true);
    expect(browser.ok).toBe(false);
    const listed = selectAutoComputer(state, {}, true);
    expect(listed.ok).toBe(true);
    expect(listed.text).toContain("this_computer, local_vm");
    expect(listed.text).not.toContain("browser");
    expect(listed.text).not.toContain("cloud");
    const guidance = autoComputerGuidance(state, true);
    expect(guidance).toContain("available now: this_computer, local_vm");
    expect(guidance).not.toContain("cloud");
  });

  it("refuses to switch a fixed Works on and names the setting", () => {
    for (const [fixed, label] of [["cloud", "Cloud (server environment)"], ["vm", "Local VM"], ["local", "This computer"], ["browser", "Browser"], ["off", "Off"]] as const) {
      const answer = selectAutoComputer(auto({ auto: false, fixed, selected: null }), { target: "this_computer" }, true);
      expect(answer.ok).toBe(false);
      expect(answer.text).toContain(`fixed to ${label}`);
      expect(answer.target).toBeUndefined();
    }
  });

  it("answers a fixed Cloud asked for the cloud with where it already works, not a refusal", () => {
    const answer = selectAutoComputer(auto({ auto: false, fixed: "cloud", selected: null }), { target: "cloud" }, true);
    expect(answer).toMatchObject({ ok: true, target: "cloud", changed: false });
    expect(answer.text).toContain("You already work on the cloud");
    expect(selectAutoComputer(auto({ auto: false, fixed: "local", selected: null }), { target: "cloud" }, true).ok).toBe(false);
  });

  it("refuses this_computer and local_vm when the desktop app is not connected", () => {
    for (const target of ["this_computer", "local_vm"]) {
      const notMounted = selectAutoComputer(auto({ desktopMounted: false }), { target }, false);
      expect(notMounted.ok).toBe(false);
      expect(notMounted.text).toContain("not connected");
      expect(notMounted.text).toContain("You still work on the cloud");
      // mounted at turn start, then the app closed
      expect(selectAutoComputer(auto(), { target }, false).ok).toBe(false);
    }
  });

  it("refuses cloud when the server environment is not enabled", () => {
    const answer = selectAutoComputer(auto({ sandboxConfigured: false, selected: null }), { target: "cloud" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("not enabled");
  });

  it("routines use the owner's computer only when allowed and connected", () => {
    expect(selectAutoComputer(auto({ routine: true }), { target: "this_computer" }, true)).toMatchObject({ ok: true, target: "this_computer", changed: true });
    expect(selectAutoComputer(auto({ routine: true, desktopMounted: false }), { target: "this_computer" }, false).ok).toBe(false);
  });

  it("refuses a third move in one turn and tells the bot to finish where it is (#2736)", () => {
    // QA 2026-11-07: one turn bounced between the server environment, the cloud computer and the Mac.
    expect(MAX_AUTO_COMPUTER_SWITCHES).toBe(2);
    expect(selectAutoComputer(auto({ switches: 1 }), { target: "this_computer" }, true)).toMatchObject({ ok: true, changed: true });
    const third = selectAutoComputer(auto({ selected: "this_computer", switches: 2 }), { target: "cloud" }, true);
    expect(third.ok).toBe(false);
    expect(third.changed).toBeUndefined();
    expect(third.text).toContain("Stay on their own computer");
    expect(third.text).toContain("in their language");
    // staying, or asking where it is, is never a move
    expect(selectAutoComputer(auto({ selected: "this_computer", switches: 2 }), { target: "this_computer" }, true).ok).toBe(true);
    expect(selectAutoComputer(auto({ switches: 2 }), {}, true).ok).toBe(true);
    expect(AUTO_COMPUTER_RULES).toContain("at most two moves per turn");
  });

  it("rejects unknown targets and accepts common spellings", () => {
    expect(selectAutoComputer(auto(), { target: "mars" }, true).ok).toBe(false);
    expect(parseAutoComputerTarget("Local VM")).toBe("local_vm");
    expect(parseAutoComputerTarget("this-computer")).toBe("this_computer");
    expect(parseAutoComputerTarget("server")).toBe("cloud");
    expect(parseAutoComputerTarget("computer")).toBe("this_computer");
    expect(parseAutoComputerTarget("Navigateur")).toBe("browser");
  });

  it("reports a change only when the place changes, with the previous one", () => {
    expect(selectAutoComputer(auto(), { target: "this_computer" }, true)).toMatchObject({ ok: true, target: "this_computer", from: "cloud", changed: true });
    expect(selectAutoComputer(auto({ selected: "this_computer" }), { target: "this_computer" }, true)).toMatchObject({ ok: true, changed: false });
  });

  it("keeps the audit reason to one short line", () => {
    expect(autoComputerReason("  files\n on her   Mac ")).toBe("files on her Mac");
    expect(autoComputerReason("x".repeat(500))).toHaveLength(200);
    expect(autoComputerReason(42)).toBe("");
  });
});

describe("switching routes the next tool calls", () => {
  it("follows each selection in turn, mid-task", () => {
    let state = auto();
    const run = (server: "sagax-environment" | "sagax-desktop", tool = "run_command") => autoComputerToolRefusal(state.selected, server, tool);
    // starts in the cloud
    expect(run("sagax-environment")).toBeNull();
    expect(run("sagax-desktop")).toContain("computer_select");
    // the person said "sur mon Mac"
    const toMac = selectAutoComputer(state, { target: "this_computer", reason: "files on her Mac" }, true);
    state = { ...state, selected: toMac.target! };
    expect(run("sagax-desktop")).toBeNull();
    expect(run("sagax-desktop", "local_vm")).toBeNull();
    expect(run("sagax-environment")).toContain("target cloud");
    // isolated work: only the Local VM tool
    state = { ...state, selected: selectAutoComputer(state, { target: "local_vm" }, true).target! };
    expect(run("sagax-desktop", "local_vm")).toBeNull();
    expect(run("sagax-desktop", "run_command")).toContain("local_vm tool");
    expect(run("sagax-desktop", "computer_use")).toContain("local_vm tool");
    expect(run("sagax-environment")).not.toBeNull();
    // back to the cloud for the scraping
    state = { ...state, selected: selectAutoComputer(state, { target: "cloud" }, true).target! };
    expect(run("sagax-environment")).toBeNull();
    expect(run("sagax-desktop")).not.toBeNull();
  });

  it("refuses everything before a first choice when nothing was selected", () => {
    expect(autoComputerToolRefusal(null, "sagax-environment", "run_command")).toContain("computer_select");
    expect(autoComputerToolRefusal(null, "sagax-desktop", "run_command")).toContain("computer_select");
  });
});

describe("Auto guidance (prompt fixture)", () => {
  // The standing rules ride in the system prompt (volatile "workplace"
  // section); each message carries only the short per-turn line.
  const text = AUTO_COMPUTER_RULES;
  const line = autoComputerGuidance(auto(), true);

  it("names the tool, the start place and what is available", () => {
    expect(line).toMatch(/^<workplace>This bot's Workspace is Auto/);
    expect(line).toContain("computer_select");
    expect(line).toContain("This turn starts on the cloud (their server environment); available now: this_computer, browser, cloud, local_vm.");
    expect(line.endsWith("</workplace>")).toBe(true);
    expect(text).toMatch(/^This bot's Workspace is Auto/);
    expect(text).toContain("switch again mid-task");
    expect(text).toContain("point_at_control when listed");
    expect(text).toContain("point at it with move_cursor, never a text-only answer");
    expect(text).toContain("Report the display only if drawing was confirmed");
  });

  it("keeps the per-message line short and free of the rules (2026-10-20 perf parity)", () => {
    expect(line.length).toBeLessThan(260);
    expect(line).not.toContain("this_computer: anything");
    expect(text).not.toContain("This turn starts on");
    expect(text).toContain("Each message's <workplace> line says where that turn starts");
  });

  it("routes the person's own machine, isolated work and heavy work", () => {
    expect(text).toMatch(/this_computer: .*files.*apps.*local network.*USB.*camera.*Docker.*localhost/);
    expect(text).toMatch(/local_vm: isolated/);
    expect(text).toMatch(/browser: pure web work/);
    expect(text).toMatch(/cloud: work that must keep running while the person is away .*routine.*offline or asleep.*long job/);
    // M-20261207-063: the person's computer first, a routine's included
    expect(text).toContain("each new message starts over from the default (the place the person picked in the Computer menu; else the person's computer when it is connected, for a routine when it may work there unattended; else the cloud)");
    expect(text).toContain("Routines may call computer_select for this_computer or local_vm using the owner's computer execution access");
    expect(text).toMatch(/Sub-agents: start_thread .* and create_agent take a workspace too/);
  });

  it("lets the person's explicit words win, in French and English", () => {
    for (const phrase of ["\"sur mon Mac\"", "\"localement\"", "\"on my computer\"", "\"locally\""]) {
      expect(text).toMatch(new RegExp(`${phrase}[^;]*mean this_computer`));
    }
    expect(text).toMatch(/"dans une VM", "in a VM" mean local_vm/);
    expect(text).toMatch(/"dans le cloud", "in the cloud", "sur le serveur", "on the server", "dans ton sandbox", "dans ton bac à sable", "in your sandbox" mean cloud/);
    expect(text).toContain("say why (the tool's answer) instead of quietly working elsewhere");
  });

  it("lists only what can be reached", () => {
    expect(autoComputerGuidance(auto({ desktopMounted: false }), false)).toContain("available now: browser, cloud.");
    expect(autoComputerGuidance(auto({ desktopMounted: false, browserAvailable: false }), false)).toContain("available now: cloud.");
    expect(autoComputerGuidance(auto({ sandboxConfigured: false, selected: null }), true)).toContain("This turn starts on no computer; available now: this_computer, browser, local_vm.");
  });

  it("does not send the bot to computer_select for connector tools or to confirm where it already is", () => {
    expect(text).toContain("Connector and Sagax tools (ConnectWise, Pulsatrix memory and flow, agents, search, other MCP servers) run on the server wherever you are: they need no computer and no computer_select.");
    expect(text).toContain("Call computer_select only when a step needs a place other than the one you are on (not to confirm it); pick the place once and finish there: at most two moves per turn");
    expect(text).not.toContain("Select before the first tool call");
    expect(text).not.toContain("Prefer the cloud");
    expect(text).toContain("Never work around a refusal");
  });

  it("rides the volatile half of the system prompt, never the stable one", async () => {
    const { buildSystemPrompt } = await import("../system-prompt.ts");
    const built = buildSystemPrompt("persona", "", [{ id: "workplace", label: "Workspace", text: `\n${AUTO_COMPUTER_RULES}` }]);
    expect(built.stable).not.toContain("This bot's Workspace is Auto");
    expect(built.volatile).toContain("This bot's Workspace is Auto");
    expect(built.volatileSections.map((section) => section.id)).toContain("workplace");
  });

  it("has no long dashes", () => {
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(line).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("the transcript chip", () => {
  it("reads the chosen place from a computer_select call", () => {
    expect(computerSelectTarget("mcp__sagax-computer__computer_select", JSON.stringify({ target: "this_computer", reason: "x" }))).toBe("this_computer");
    expect(computerSelectTarget("sagax-computer__computer_select", "{\"target\": \"cloud\"}")).toBe("cloud");
    expect(computerSelectTarget("mcp__sagax-computer__computer_select", "{}")).toBeNull();
    expect(computerSelectTarget("mcp__sagax-desktop__run_command", "{\"target\":\"cloud\"}")).toBeNull();
  });
});

describe("the browser as a place (per task)", () => {
  it("switches to the browser for pure web work and back", () => {
    const toBrowser = selectAutoComputer(auto({ selected: "this_computer" }), { target: "browser", reason: "read a public page" }, true);
    expect(toBrowser).toMatchObject({ ok: true, target: "browser", from: "this_computer", changed: true });
    expect(toBrowser.text).toContain("built-in browser tools");
    // the shell and desktop tools wait for a switch back
    expect(autoComputerToolRefusal("browser", "sagax-desktop", "run_command")).toContain("built-in browser");
    expect(autoComputerToolRefusal("browser", "sagax-environment", "run_command")).toContain("built-in browser");
    expect(selectAutoComputer(auto({ selected: "browser" }), { target: "this_computer" }, true)).toMatchObject({ ok: true, target: "this_computer", changed: true });
  });

  it("refuses the browser when it is turned off for the bot", () => {
    const answer = selectAutoComputer(auto({ browserAvailable: false }), { target: "browser" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("not available");
    expect(answer.text).toContain("You still work on the cloud");
  });

  it("reads a browser switch for the transcript chip", () => {
    expect(computerSelectTarget("mcp__sagax-computer__computer_select", "{\"target\":\"browser\"}")).toBe("browser");
  });
});

describe("where an Auto turn starts (Owner 2026-10-15)", () => {
  const base = { routine: false, personAsked: true, desktopConnected: true, sandboxConfigured: true, browserAvailable: true };
  // a person whose organization server has no environment for them yet
  const noServerEnv = { ...base, sandboxConfigured: false };

  // M-20261207-063 (replaces #2670's server environment first): the person's
  // own computer always comes first; the cloud only when it is not available.
  it("starts on the person's computer when it is connected, their server environment or not (M-20261207-063)", () => {
    expect(autoStartTarget(base)).toEqual({ target: "this_computer", wanted: "this_computer", fallback: null });
    // not connected (app closed, signed out, asleep, or Never allow): the cloud, as the default and not as a fallback
    expect(autoStartTarget({ ...base, desktopConnected: false })).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
    // their explicit words or a pinned place still win
    expect(autoStartTarget({ ...base, wanted: "cloud" })).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
  });

  it("follows a saved order, and leaves today's rule when the order is absent (D-20261207-056)", () => {
    const routine = { ...base, routine: true, personAsked: false, desktopUnattended: false };
    expect(autoStartTarget({ ...routine, order: { first: "this_computer" } }).target).toBe("this_computer");
    expect(autoStartTarget({ ...base, order: { first: "cloud" } }).target).toBe("cloud");
    expect(autoStartTarget({ ...base, wanted: "local_vm", order: { first: "cloud" } }).target).toBe("local_vm");
    expect(autoStartTarget(routine).target).toBe("cloud");
  });

  it("starts on a Local VM a closed selection names, and stops when that selection has nothing usable", () => {
    expect(autoStartTarget({ ...base, order: { first: "local_vm", only: true } }).target).toBe("local_vm");
    expect(autoStartTarget({ ...base, desktopConnected: false, order: { first: "local_vm", only: true } }).target).toBe("local_vm");
    expect(autoStartTarget({ ...base, order: { first: null, only: true } }).target).toBeNull();
    expect(autoStartTarget({ ...noServerEnv, desktopConnected: false, order: { first: null, only: true } }).target).toBeNull();
    expect(autoStartTarget({ ...base, order: { first: null } }).target).toBe("this_computer");
  });

  it("defaults to the person's computer when it is connected and they have no server environment", () => {
    expect(autoStartTarget(noServerEnv)).toEqual({ target: "this_computer", wanted: "this_computer", fallback: null });
  });

  it("falls back, and says why, when the computer is offline", () => {
    expect(autoStartTarget({ ...base, wanted: "this_computer", desktopConnected: false })).toEqual({ target: "cloud", wanted: "this_computer", fallback: "offline" });
    // no cloud either: the browser, then nothing
    expect(autoStartTarget({ ...noServerEnv, desktopConnected: false }).target).toBe("browser");
    expect(autoStartTarget({ ...noServerEnv, desktopConnected: false, browserAvailable: false }).target).toBeNull();
  });

  it("gives a sub-agent its own workspace, and never one that is not allowed", () => {
    expect(autoStartTarget({ ...base, wanted: "cloud" })).toMatchObject({ target: "cloud", fallback: null });
    expect(autoStartTarget({ ...base, wanted: "local_vm" })).toMatchObject({ target: "local_vm", fallback: null });
    expect(autoStartTarget({ ...base, wanted: "browser" })).toMatchObject({ target: "browser", fallback: null });
    // the Local VM lives on their computer: offline means the cloud
    expect(autoStartTarget({ ...base, wanted: "local_vm", desktopConnected: false })).toEqual({ target: "cloud", wanted: "local_vm", fallback: "offline" });
    // the browser turned off for the bot: their computer instead
    expect(autoStartTarget({ ...base, wanted: "browser", browserAvailable: false })).toEqual({ target: "this_computer", wanted: "browser", fallback: "unavailable" });
  });

  it("starts a routine on the person's computer when it may work there unattended, else in the cloud (M-20261207-063)", () => {
    const routine = { ...base, routine: true, personAsked: false };
    // the Mac is online and at Always allow: there
    expect(autoStartTarget(routine)).toEqual({ target: "this_computer", wanted: "this_computer", fallback: null });
    expect(autoStartTarget({ ...routine, desktopUnattended: true })).toEqual({ target: "this_computer", wanted: "this_computer", fallback: null });
    // at Ask every time nobody would answer the card of a run at night: the cloud
    expect(autoStartTarget({ ...routine, desktopUnattended: false })).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
    // offline (a computer off at night): never tried, the cloud by default
    expect(autoStartTarget({ ...routine, desktopConnected: false })).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
    // explicit this_computer with permission, online
    expect(autoStartTarget({ ...routine, wanted: "this_computer" })).toEqual({
      target: "this_computer", wanted: "this_computer", fallback: null,
    });
    // explicit this_computer with permission, offline: fall back and say so
    expect(autoStartTarget({ ...routine, wanted: "this_computer", desktopConnected: false })).toEqual({
      target: "cloud", wanted: "this_computer", fallback: "offline",
    });
  });

  it("never reaches a computer nobody asked for", () => {
    // a turn no person and no routine asked for: the cloud, never their computer
    expect(autoStartTarget({ ...base, personAsked: false })).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
    const elsewhere = autoStartTarget({ ...noServerEnv, personAsked: false });
    expect(elsewhere.target).not.toBe("this_computer");
    expect(elsewhere.fallback).toBe("unavailable");
  });
});

describe("the thread line", () => {
  it("says the place when it changes, and the fallback once", () => {
    // no server environment: the computer is the default (#2670)
    const onComputer = autoStartTarget({ routine: false, personAsked: true, desktopConnected: true, sandboxConfigured: false, browserAvailable: true });
    expect(autoStartLine(onComputer, null, false)).toEqual({ target: "this_computer" });
    expect(autoStartLine(onComputer, "this_computer", false)).toBeNull();
    // the computer was asked for (pinned) but is offline: the cloud, with the reason
    const offline = autoStartTarget({ wanted: "this_computer", routine: false, personAsked: true, desktopConnected: false, sandboxConfigured: true, browserAvailable: true });
    expect(autoStartLine(offline, "this_computer", false)).toEqual({ target: "cloud", fallback: { wanted: "this_computer", reason: "offline" } });
    // still offline next turn: nothing new to say
    expect(autoStartLine(offline, "cloud", false)).toBeNull();
    // a sub-agent sent somewhere it cannot go always says so
    expect(autoStartLine(offline, "cloud", true)).not.toBeNull();
  });

  it("round-trips through the stored activity name", () => {
    const line = { target: "cloud" as const, fallback: { wanted: "this_computer" as const, reason: "offline" as const } };
    expect(workspaceLineName(line)).toBe("notice: Workspace: moved to the cloud: your computer is offline");
    expect(parseWorkspaceLine(workspaceLineName(line))).toEqual(line);
    expect(workspaceLineName({ target: "browser" })).toBe("notice: Workspace: In the browser");
    expect(parseWorkspaceLine(workspaceLineName({ target: "local_vm" }))).toEqual({ target: "local_vm" });
    expect(parseWorkspaceLine("notice: something else")).toBeNull();
  });
});

describe("a place pinned from the Computer menu (#2576)", () => {
  it("is where Auto starts, not a lock: an explicit request elsewhere can still switch", () => {
    expect(pinnedWorkspaceStart({ auto: false, fixed: "local" }, false)).toBe("this_computer");
    expect(pinnedWorkspaceStart({ auto: false, fixed: "vm" }, false)).toBe("local_vm");
    expect(pinnedWorkspaceStart({ auto: false, fixed: "cloud" }, false)).toBe("cloud");
    // Pinned on their computer, the person asks for the sandbox: the turn
    // starts on their computer and computer_select reaches the cloud.
    const start = autoStartTarget({
      wanted: pinnedWorkspaceStart({ auto: false, fixed: "local" }, false),
      routine: false, personAsked: true, desktopConnected: true, sandboxConfigured: true, browserAvailable: true,
    });
    expect(start).toEqual({ target: "this_computer", wanted: "this_computer", fallback: null });
    const state = { auto: true, selected: start.target, routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true };
    expect(autoComputerUnavailable(state, "cloud", true)).toBeNull();
  });

  it("stays fixed when the bot or the turn forces the place, or no computer was chosen", () => {
    expect(pinnedWorkspaceStart({ auto: false, fixed: "cloud" }, true)).toBeNull();
    expect(pinnedWorkspaceStart({ auto: false, fixed: "off" }, false)).toBeNull();
    expect(pinnedWorkspaceStart({ auto: false, fixed: "browser" }, false)).toBeNull();
    expect(pinnedWorkspaceStart({ auto: true }, false)).toBeNull();
  });

  it("M-20261119-034: the bot's own Cloud is where it starts, not a lock; a forced cloud and the bot's other places stay fixed", () => {
    const notPinned = { forced: false, pinned: false };
    expect(workspaceStart({ auto: false, fixed: "cloud" }, notPinned)).toBe("cloud");
    expect(workspaceStart({ auto: false, fixed: "cloud" }, { forced: true, pinned: false })).toBeNull();
    for (const fixed of ["local", "vm", "browser", "off"] as const) expect(workspaceStart({ auto: false, fixed }, notPinned)).toBeNull();
    expect(workspaceStart({ auto: true }, notPinned)).toBeNull();
    // a conversation pin keeps #2576
    expect(workspaceStart({ auto: false, fixed: "local" }, { forced: false, pinned: true })).toBe("this_computer");
    expect(workspaceStart({ auto: false, fixed: "cloud" }, { forced: true, pinned: true })).toBeNull();
  });

  it("M-20261119-034: a Cloud bot's turn, person-asked or a routine (#4858), reaches the person's connected computer with computer_select", () => {
    for (const routine of [false, true]) {
      const start = autoStartTarget({
        wanted: workspaceStart({ auto: false, fixed: "cloud" }, { forced: false, pinned: false }),
        routine, personAsked: !routine, desktopConnected: true, sandboxConfigured: true, browserAvailable: true,
      });
      expect(start).toEqual({ target: "cloud", wanted: "cloud", fallback: null });
      const state = auto({ selected: start.target, routine });
      expect(autoComputerToolRefusal(state.selected, "sagax-desktop", "read_file")).toContain("computer_select with target this_computer");
      const moved = selectAutoComputer(state, { target: "this_computer", reason: "the file is on the Mac" }, true);
      expect(moved).toMatchObject({ ok: true, target: "this_computer", from: "cloud", changed: true });
      expect(autoComputerToolRefusal("this_computer", "sagax-desktop", "read_file")).toBeNull();
      expect(autoComputerToolRefusal("this_computer", "sagax-desktop", "run_command")).toBeNull();
      // their computer offline: said, never worked around
      expect(selectAutoComputer(auto({ routine, desktopMounted: false }), { target: "this_computer" }, false).ok).toBe(false);
    }
  });

  it("tells the bot the menu is a starting place and maps sandbox words to the cloud", () => {
    expect(AUTO_COMPUTER_RULES).toContain("without asking the person to change the menu");
    expect(AUTO_COMPUTER_RULES).toContain("\"dans ton sandbox\"");
  });

  it("sends live-state questions to the direct state tool, never the shell", () => {
    expect(AUTO_COMPUTER_RULES).toContain("host_health");
    expect(AUTO_COMPUTER_RULES).toMatch(/Never read state through a shell/);
  });

  // QA c2 G5 (#2670): host_health reports failures and latency, never a
  // product version; the rule that said "host_health ... and its versions"
  // sent a bot through nine tool searches. Versions come from each
  // product's own health endpoint.
  it("names where product versions come from, and puts the person's computer first (M-20261207-063)", () => {
    expect(AUTO_COMPUTER_RULES).toMatch(/\/api\/health/);
    expect(AUTO_COMPUTER_RULES).toMatch(/\/healthz/);
    expect(AUTO_COMPUTER_RULES).not.toMatch(/host_health for the Pulsatrix host and its versions/);
    expect(AUTO_COMPUTER_RULES).not.toMatch(/with their computer connected or not/);
    expect(AUTO_COMPUTER_RULES).toMatch(/when their computer is connected, the turn starts there/);
    expect(AUTO_COMPUTER_RULES).toMatch(/Never run a shell or fetch_url to look something up that a connector can read/);
  });
});

// M-20261129-036: a person with several Sagax installs has several computers.
// Their words name one of them, and the turn must work on that machine, not on
// whichever desktop connected last.
describe("computer_select names the person's own computer", () => {
  const mac: TurnComputer = { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" };
  const pc: TurnComputer = { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "always" };
  const asleep: TurnComputer = { key: "portable-dada", name: "Portable d'Ada", platform: "macos", online: false, access: "always" };
  const withComputers = (over: Partial<AutoComputerState> = {}): AutoComputerState =>
    auto({ computers: [mac, pc, asleep], ...over });

  it("offers the machine as well as the place", () => {
    expect(COMPUTER_SELECT_TOOL.inputSchema.properties.computer).toBeTruthy();
    expect(COMPUTER_SELECT_TOOL.description).toContain("mon Mac");
  });

  it("moves the turn onto the computer their words named, from the cloud", () => {
    const answer = selectAutoComputer(withComputers({ selected: "cloud" }), { computer: "mon Mac", reason: "leurs notes" }, true);
    expect(answer.ok).toBe(true);
    expect(answer.target).toBe("this_computer");
    expect(answer.device).toBe(mac.key);
    expect(answer.deviceChanged).toBe(true);
    expect(answer.changed).toBe(true);
    expect(answer.text).toContain("Mac mini d'Ada");
  });

  it("keeps their Local VM when the turn works in one, on the machine they named", () => {
    const answer = selectAutoComputer(withComputers({ selected: "local_vm" }), { computer: "le portable" }, true);
    expect(answer.ok).toBe(true);
    expect(answer.target).toBe("local_vm");
    expect(answer.device).toBe(asleep.key);
    expect(answer.changed).toBe(false);
  });

  it("changes machine without changing place, and spends no move", () => {
    const answer = selectAutoComputer(withComputers({ selected: "this_computer", device: mac.key }), { computer: "le PC de Nimbus" }, true);
    expect(answer.ok).toBe(true);
    expect(answer.device).toBe(pc.key);
    expect(answer.deviceChanged).toBe(true);
    expect(answer.changed).toBe(false);
    expect(answer.text).toContain("PC de Nimbus");
  });

  it("says when the computer they named sleeps, instead of working on another one", () => {
    const answer = selectAutoComputer(withComputers({ selected: "this_computer", device: mac.key }), { computer: "mon portable" }, true);
    expect(answer.ok).toBe(true);
    expect(answer.device).toBe(asleep.key);
    expect(answer.text).toMatch(/Portable d'Ada is not connected right now/);
    expect(answer.text).toMatch(/do not work on another of their computers/);
  });

  it("says the offline sentence once, in the language of the person", () => {
    // The place refusal and the tool answer are the same sentence, and it
    // speaks the person's language (#2762).
    const place = autoComputerUnavailable(withComputers({ selected: "this_computer", device: asleep.key, language: "fr" }), "this_computer", true);
    expect(place).toContain("Portable d'Ada n'est pas connecté");
    const answer = selectAutoComputer(withComputers({ selected: "this_computer", device: mac.key, language: "fr" }), { computer: "mon portable" }, true);
    // one sentence, not three: the answer carries the refusal word for word
    expect(answer.text).toContain(place!);
    expect(answer.text).not.toContain("is not connected right now");
  });

  it("keeps refusing their own computer while the machine they named is offline", () => {
    const reason = autoComputerUnavailable(withComputers({ selected: "this_computer", device: asleep.key }), "this_computer", true);
    expect(reason).toContain("Portable d'Ada is not connected right now");
    expect(autoComputerUnavailable(withComputers({ selected: "this_computer", device: mac.key }), "this_computer", true)).toBeNull();
  });

  it("refuses a name that is not one of theirs, and lists their real names", () => {
    const answer = selectAutoComputer(withComputers(), { computer: "la tour grise" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("PC de Nimbus");
    expect(answer.text).toContain("You still work on");
  });

  // #8613: a place name lands on the right tool. A name that is a host, not
  // one of their computers, is refused with the tool that works on hosts.
  it("points a host name at host_computer, with the host's real name", () => {
    const answer = selectAutoComputer(withComputers({ hosts: [{ name: "Studio-Server", online: true }] }), { computer: "Studio-Server" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("host_computer");
    expect(answer.text).toContain("Studio-Server");
  });

  it("refuses an ambiguous host name with the hosts' real names", () => {
    const answer = selectAutoComputer(withComputers({ hosts: [{ name: "Studio Laptop" }, { name: "Studio Laptop 2", online: false }] }), { computer: "Studio Laptop" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("more than one host");
    expect(answer.text).toContain("Studio Laptop 2 (offline)");
  });

  it("refuses a name that could be two of their computers", () => {
    const two: TurnComputer[] = [mac, { key: "studio-du-mac", name: "Mac du studio", platform: "macos", online: true, access: "always" }];
    const answer = selectAutoComputer(auto({ computers: two }), { computer: "mon Mac" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("more than one");
  });

  it("shows their computers, and the one this turn is on, when asked with no arguments", () => {
    const answer = selectAutoComputer(withComputers({ device: mac.key }), {}, true);
    expect(answer.ok).toBe(true);
    expect(answer.text).toContain("(Mac mini d'Ada)");
    expect(answer.text).toContain("Their computers:");
    expect(answer.text).toContain("Portable d'Ada (macos, not connected, always allow)");
    // #8612: the listing carries the one id of each computer.
    expect(answer.text).toContain("mac-mini-dada Mac mini d'Ada");
    expect(answer.device).toBe(mac.key);
  });

  it("does not list their computers when they only have one", () => {
    const answer = selectAutoComputer(auto({ computers: [mac] }), {}, true);
    expect(answer.text).not.toContain("Their computers:");
  });

  it("lets a fixed Workspace be told which of their computers to use", () => {
    const fixed: AutoComputerState = {
      auto: false, fixed: "local", selected: "this_computer", routine: false, sandboxConfigured: true,
      desktopMounted: true, computers: [mac, pc],
    };
    const answer = selectAutoComputer(fixed, { computer: "mon Mac" }, true);
    expect(answer.ok).toBe(true);
    expect(answer.device).toBe(mac.key);
    expect(answer.text).toContain("fixed to This computer");
  });

  it("still refuses a third move of place, and says what the machine it named is doing", () => {
    const answer = selectAutoComputer(withComputers({ selected: "browser", switches: MAX_AUTO_COMPUTER_SWITCHES }), { computer: "mon Mac" }, true);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("Mac mini d'Ada");
  });

  it("names their computers in the per-message line, without claiming a place", () => {
    // Their words name a machine; the place stays whatever Auto started on
    // (here the cloud), so the line must not say the turn is on their computer already.
    const line = autoComputerGuidance(withComputers({ device: pc.key, selected: "cloud" }), true);
    expect(line).toContain("Their computers:");
    expect(line).toContain("their words named PC de Nimbus");
    expect(line).not.toContain("this turn works on");
  });

  it("tells the bot to take the computer their words name, with no magic phrase", () => {
    expect(AUTO_COMPUTER_RULES).toContain("sur mon Mac");
    expect(AUTO_COMPUTER_RULES).toContain("pass its name as computer");
    expect(AUTO_COMPUTER_RULES).toContain("never claim a switch you did not make");
  });
});
