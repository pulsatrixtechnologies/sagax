// The mount's address check, answered per person: the same Tailscale address
// is reachable in the turn of the person whose network it is and refused in
// another person's, on the same server, in the same minute. Example names only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { AUTH_KEY_PREFIX } from "../../shared/bot-tailscale.ts";
import { BotTailscaleService, botTailscaleScope } from "../bots/bot-tailscale.ts";
import type { SandboxTailscaleExec } from "../bots/bot-tailscale-sandbox.ts";
import { attachTailnetRoute, closeTailnetRoute } from "../people/personal-mcp-route.ts";
import { createPersonalHostAnswerCached, createPersonalHostRefusalCached, personalHostRefusalReasonCached } from "./personalHostRefusalCached.ts";

const FUNNEL_URL = "https://box.example.ts.net/mcp";
const TAILNET_URL = "http://workstation.example.ts.net:9001/mcp";
/** what the check remembers for one person and address, and for how long */
type HostChecks = Map<string, { at: number; route: string; refused: boolean; reason: string | null; dialable?: boolean; address?: string }>;
const dirs: string[] = [];
afterEach(async () => {
  await closeTailnetRoute();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sagax-host-refusal-"));
  dirs.push(dir);
  return dir;
}

/** One person's bot computer, on their own tailnet. */
async function joinTailnet(dataDir: string, principalId: string): Promise<void> {
  const exec: SandboxTailscaleExec = {
    async exec(input) {
      if (input.argv[1] === "status") {
        return {
          exitCode: 0,
          stderr: "",
          stdout: JSON.stringify({ BackendState: "Running", Self: { HostName: "workstation", DNSName: "workstation.example.ts.net", TailscaleIPs: ["100.64.9.9"] } }),
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
  const service = new BotTailscaleService(dataDir, { sandboxExecFor: async () => exec });
  const scope = botTailscaleScope(true, principalId)!;
  await service.setup(scope, { mode: "authKey", authKey: `${AUTH_KEY_PREFIX}ephemeral1` });
  await service.join(scope, { computerId: `sandbox:${principalId}`, keyKind: "ephemeral" });
}

/** `checks`: what this launch remembers of its answers, so a test can read the
 * reason back the way a screen does. Whether the launch can dial at all is the
 * route's own state (`routeAttached` below), not a field of the host.
 * `desktopConnected`: whose own computer answers through its own desktop
 * tunnel right now. */
function host(dataDir: string, checks: HostChecks = new Map(), options: { desktopConnected?: string[]; desktopOutdated?: string[]; networkOff?: string[] } = {}) {
  return {
    IDENTITY: { kind: "perspicax" },
    DATA_DIR: dataDir,
    ...(options.desktopConnected ? { desktopTunnels: {
      connected: (principalId: string) => options.desktopConnected!.includes(principalId),
      // the app on their computer opens a port of its own for its person
      opensOwnMcp: (principalId: string) => options.desktopConnected!.includes(principalId) && !options.desktopOutdated?.includes(principalId),
    } } : {}),
    // each person's own option "Route traffic through this computer"
    workplacePreference: (principalId: string) => ({ network: options.networkOff?.includes(principalId) ? "off" : "all" }),
    personalHostChecks: checks,
  };
}

async function withFakeResolver() {
  // Test setup already loaded the address check with the real resolver.
  vi.resetModules();
  vi.doMock("node:dns/promises", async (original) => ({
    ...(await original<typeof import("node:dns/promises")>()),
    lookup: async (name: string) => {
      if (name === "box.example.ts.net") return [{ address: "140.82.112.21", family: 4 }];
      throw new Error("no such name");
    },
  }));
  try {
    return {
      fresh: await import("./personalHostRefusalCached.ts"),
      freshRoute: await import("../people/personal-mcp-route.ts"),
    };
  } finally {
    vi.doUnmock("node:dns/promises");
  }
}

/** This launch can dial a tailnet address: the route is attached, as it is at
 * boot for an install that has server environments (server/index.ts). A launch
 * without it keeps every tailnet address out of the turns. No call is dialed in
 * this file: only the mount's answer is asked here. */
function routeAttached(): void {
  attachTailnetRoute({ dial: async () => { throw new Error("no call is dialed in this file"); } });
}

describe("personalHostRefusalCached", () => {
  it("takes the tailnet address for its person and refuses it for another", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    routeAttached();
    const check = createPersonalHostRefusalCached(() => host(dir));
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
    // the cached answer is that person's own, not the first one written
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
  });

  it("never takes anyone's network for a server with no person (a plugin's own)", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const { fresh, freshRoute } = await withFakeResolver();
    freshRoute.attachTailnetRoute({ dial: async () => { throw new Error("no call is dialed in this file"); } });
    const check = fresh.createPersonalHostRefusalCached(() => host(dir));
    expect(await check(TAILNET_URL)).toBe(true);
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
  });

  it("answers the same for every person off the tailnet: public in, private out", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const check = createPersonalHostRefusalCached(() => host(dir));
    // a literal address: no name to resolve, so the check never needs DNS
    expect(await check("https://140.82.112.21/mcp", "pr_ada")).toBe(false);
    expect(await check("https://140.82.112.21/mcp", "pr_nimbus")).toBe(false);
    for (const principal of ["pr_ada", "pr_nimbus"]) {
      expect(await check("https://127.0.0.1:9001/mcp", principal), principal).toBe(true);
      expect(await check("http://10.0.0.5:9001/mcp", principal), principal).toBe(true);
    }
  });

  it("refuses a tailnet address for a person with nothing stored", async () => {
    const check = createPersonalHostRefusalCached(() => host(tempDir()));
    routeAttached();
    expect(await check(TAILNET_URL, "pr_ada")).toBe(true);
  });

  // The reason of a refusal travels with it, because the three facts are three
  // different things for the person to fix: their network is off, this launch
  // has no path into it yet, or the address is private to this server. A
  // tailnet address never reads as the last one.
  it("keeps the reason of each refusal, so a tailnet address is never called a private address", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const noPath: HostChecks = new Map();
    const onPath: HostChecks = new Map();
    const noPathCheck = createPersonalHostRefusalCached(() => host(dir, noPath));
    const onPathCheck = createPersonalHostRefusalCached(() => host(dir, onPath));
    const reasonOn = (checks: HostChecks, principal: string, url: string) => personalHostRefusalReasonCached({ personalHostChecks: checks }, principal, url);

    // their network is up, this launch cannot dial it yet
    expect(await noPathCheck(TAILNET_URL, "pr_ada")).toBe(true);
    expect(reasonOn(noPath, "pr_ada", TAILNET_URL)).toBe("route_not_ready");
    // the path opens, as it does at boot for an install with server environments
    routeAttached();
    // their node is not on that network: another reason, still not a private address
    expect(await onPathCheck(TAILNET_URL, "pr_nimbus")).toBe(true);
    expect(reasonOn(onPath, "pr_nimbus", TAILNET_URL)).toBe("tailnet_off");
    // an address private to this server keeps its own word
    expect(await onPathCheck("https://10.0.0.5:9001/mcp", "pr_ada")).toBe(true);
    expect(reasonOn(onPath, "pr_ada", "https://10.0.0.5:9001/mcp")).toBe("private_address");
    // and a port on their own computer while it is away says that, through the
    // same cache
    expect(await onPathCheck("http://127.0.0.1:9001/mcp", "pr_ada")).toBe(true);
    expect(reasonOn(onPath, "pr_ada", "http://127.0.0.1:9001/mcp")).toBe("computer_off");
    // an address that mounts, and one nobody has asked about, have nothing to say
    expect(await onPathCheck(TAILNET_URL, "pr_ada")).toBe(false);
    expect(reasonOn(onPath, "pr_ada", TAILNET_URL)).toBeUndefined();
    expect(reasonOn(onPath, "pr_ada", "http://laptop.example.ts.net:9002/mcp")).toBeUndefined();
  });

  // The path into their network is what makes a tailnet address mountable:
  // until a launch has it, the address is saved and stays out of every turn,
  // even the turn of the person whose network is up.
  it("keeps a tailnet address out of every turn while this launch has no path to it", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const check = createPersonalHostRefusalCached(() => host(dir));
    for (const principal of ["pr_ada", "pr_nimbus"]) {
      expect(await check(TAILNET_URL, principal), principal).toBe(true);
    }
    // a public address mounts either way, route or no route
    for (const principal of ["pr_ada", "pr_nimbus"]) {
      expect(await check("https://140.82.112.21/mcp", principal), principal).toBe(false);
    }
  });

  // A launch can look at the address before its path into their network is up.
  // The refusal that only said "no path yet" must not then sit in the cache for
  // the five minutes an answer is kept: the person's node was up the whole
  // time, and their server would stay out of their turns on a stale fact.
  it("mounts a tailnet address the minute this launch gets a path to it", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const checks: HostChecks = new Map();
    const check = createPersonalHostRefusalCached(() => host(dir, checks));
    const reason = (principal: string, url = TAILNET_URL) => personalHostRefusalReasonCached({ personalHostChecks: checks }, principal, url);

    expect(await check(TAILNET_URL, "pr_ada")).toBe(true);
    expect(reason("pr_ada")).toBe("route_not_ready");
    // their node is not on that network: another reason, and the mount would
    // answer the same way with a path, so a path arriving changes nothing
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
    expect(reason("pr_nimbus")).toBe("tailnet_off");
    // the path arrives, as it does at boot: the next look answers again, in the
    // same minute, and the person whose node was up gets their server
    routeAttached();
    expect(await check(TAILNET_URL, "pr_ada")).toBe(false);
    expect(reason("pr_ada")).toBeUndefined();
    expect(await check(TAILNET_URL, "pr_nimbus")).toBe(true);
    expect(reason("pr_nimbus")).toBe("tailnet_off");
  });

  // This rule without the route (or an install with no server environments): a
  // person whose node is connected and who saved a public address under ts.net
  // (a Tailscale Funnel) before this rule keeps it. The host dials it as it
  // always did, because no path into their network exists to take it instead.
  // The day a path exists, the same address goes through their node, at once.
  it("keeps a public ts.net address mounted for a person whose node is connected while no path exists", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    const checks: HostChecks = new Map();
    const { fresh, freshRoute } = await withFakeResolver();
    const answer = fresh.createPersonalHostAnswerCached(() => host(dir, checks));
    expect(await answer(FUNNEL_URL, "pr_ada")).toEqual({ route: "host", refused: false, reason: null, address: "140.82.112.21" });
    // a person with no node of theirs reads the same public address the same way
    expect(await answer(FUNNEL_URL, "pr_nimbus")).toEqual({ route: "host", refused: false, reason: null, address: "140.82.112.21" });
    // a machine of their network is still left out: the host never dials it
    expect(await answer(TAILNET_URL, "pr_ada")).toEqual({ route: "host", refused: true, reason: "route_not_ready" });
    expect(await answer("http://100.64.9.9:9001/mcp", "pr_ada")).toEqual({ route: "tailnet", refused: true, reason: "route_not_ready" });
    // the path arrives: the kept answer is asked again, not served for five minutes
    freshRoute.attachTailnetRoute({ dial: async () => { throw new Error("no call is dialed in this file"); } });
    expect(await answer(FUNNEL_URL, "pr_ada")).toEqual({ route: "tailnet", refused: false, reason: null });
    expect(await answer(FUNNEL_URL, "pr_nimbus")).toEqual({ route: "host", refused: false, reason: null, address: "140.82.112.21" });
    await freshRoute.closeTailnetRoute();
  });

  // The mount takes the route from the answer of the check, never from a second
  // reading of the address: one evaluation says both where the call goes and
  // whether it may.
  it("carries the route its check chose with every answer, cached or not", async () => {
    const dir = tempDir();
    await joinTailnet(dir, "pr_ada");
    routeAttached();
    const answer = createPersonalHostAnswerCached(() => host(dir));
    expect(await answer(TAILNET_URL, "pr_ada")).toEqual({ route: "tailnet", refused: false, reason: null });
    expect(await answer(TAILNET_URL, "pr_ada")).toEqual({ route: "tailnet", refused: false, reason: null });
    // no node of theirs: the host would dial it, and http never goes in the clear
    expect(await answer(TAILNET_URL, "pr_nimbus")).toEqual({ route: "host", refused: true, reason: "tailnet_off" });
    expect(await answer("https://140.82.112.21/mcp", "pr_ada")).toEqual({ route: "host", refused: false, reason: null, address: "140.82.112.21" });
    // loopback written as such is their computer, which is not connected here
    expect(await answer("http://127.0.0.1:9001/mcp", "pr_ada")).toEqual({ route: "computer", refused: true, reason: "computer_off" });
    expect(await answer("https://10.0.0.5:9001/mcp", "pr_ada")).toEqual({ route: "host", refused: true, reason: "private_address" });
  });
});

// A name the check let through at a public address, which answers a private one
// a minute later (DNS rebinding): for the five minutes its answer is kept for
// that person, the mount gets the address checked and the name is not asked
// again; another person's check is their own; once the five minutes are over
// the name is asked again and refused, with no address to connect to.
describe("personalHostAnswerCached and a name that changes its answer", () => {
  it("keeps the address it let through with its answer, five minutes per person", async () => {
    const asked: string[] = [];
    vi.resetModules();
    vi.doMock("node:dns/promises", async (original) => ({
      ...(await original<typeof import("node:dns/promises")>()),
      lookup: async (name: string) => {
        asked.push(name);
        return [{ address: asked.length === 1 ? "140.82.112.21" : "10.0.0.5", family: 4 }];
      },
    }));
    let fresh: typeof import("./personalHostRefusalCached.ts");
    try {
      fresh = await import("./personalHostRefusalCached.ts");
    } finally {
      vi.doUnmock("node:dns/promises");
    }
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const server = host(tempDir());
      const answer = fresh.createPersonalHostAnswerCached(() => server);
      const url = "https://flips.example/mcp";
      expect(await answer(url, "pr_ada")).toEqual({ route: "host", refused: false, reason: null, address: "140.82.112.21" });
      now.mockReturnValue(1_000_000 + 4 * 60_000);
      expect(await answer(url, "pr_ada")).toEqual({ route: "host", refused: false, reason: null, address: "140.82.112.21" });
      expect(asked).toEqual(["flips.example"]);
      expect(await answer(url, "pr_nimbus")).toEqual({ route: "host", refused: true, reason: "private_address" });
      now.mockReturnValue(1_000_000 + 5 * 60_000 + 1);
      expect(await answer(url, "pr_ada")).toEqual({ route: "host", refused: true, reason: "private_address" });
      expect(asked).toEqual(["flips.example", "flips.example", "flips.example"]);
    } finally {
      now.mockRestore();
      vi.resetModules();
    }
  });
});

// The other private path of the same mount check: a port on the person's own
// computer, answered by their own desktop tunnel. Example addresses only.
describe("personalHostRefusalCached on the person's own computer", () => {
  const LOCAL_URL = "http://127.0.0.1:3000/mcp";

  it("takes that port for the person whose computer is connected, and not for another", async () => {
    const check = createPersonalHostRefusalCached(() => host(tempDir(), new Map(), { desktopConnected: ["pr_ada"] }));
    expect(await check(LOCAL_URL, "pr_ada")).toBe(false);
    expect(await check(LOCAL_URL, "pr_nimbus")).toBe(true);
    // and never for a server with no person (a plugin's own)
    expect(await check(LOCAL_URL)).toBe(true);
  });

  // Their computer is a live fact, not a cached look at one: a machine that
  // came back is used in the next turn, and one that left stops being mounted.
  it("answers again every time, so a computer that came back is mounted at once", async () => {
    const connected: string[] = [];
    const check = createPersonalHostRefusalCached(() => host(tempDir(), new Map(), { desktopConnected: connected }));
    expect(await check(LOCAL_URL, "pr_ada")).toBe(true);
    connected.push("pr_ada");
    expect(await check(LOCAL_URL, "pr_ada")).toBe(false);
    connected.length = 0;
    expect(await check(LOCAL_URL, "pr_ada")).toBe(true);
  });

  // One channel for why an address is out of the turns: the answer for their
  // computer goes through the same detail function and the same cache as a
  // tailnet one, so their rows read `computer_off` and never a bare no.
  it("stores the reason of each answer, and the next answer replaces it", async () => {
    const connected: string[] = [];
    const checks: HostChecks = new Map();
    const check = createPersonalHostRefusalCached(() => host(tempDir(), checks, { desktopConnected: connected }));
    const reason = (principal: string) => personalHostRefusalReasonCached({ personalHostChecks: checks }, principal, LOCAL_URL);
    expect(reason("pr_ada")).toBeUndefined();
    expect(await check(LOCAL_URL, "pr_ada")).toBe(true);
    expect(reason("pr_ada")).toBe("computer_off");
    connected.push("pr_ada");
    expect(await check(LOCAL_URL, "pr_ada")).toBe(false);
    expect(reason("pr_ada")).toBeUndefined();
    // another person's computer is never their answer
    expect(await check(LOCAL_URL, "pr_nimbus")).toBe(true);
    expect(reason("pr_nimbus")).toBe("computer_off");
    expect(reason("pr_ada")).toBeUndefined();
  });

  // Three facts about their computer, three things to do: start Sagax there,
  // turn "Route traffic through this computer" on, update the app. Each is the
  // person's own: another person's option or app changes nothing for them.
  it("tells a computer that routes no traffic, and an app too old, from a computer that is away", async () => {
    const checks: HostChecks = new Map();
    const options = { desktopConnected: ["pr_ada", "pr_nimbus"], networkOff: ["pr_ada"], desktopOutdated: [] as string[] };
    const answer = createPersonalHostAnswerCached(() => host(tempDir(), checks, options));
    expect(await answer(LOCAL_URL, "pr_ada")).toEqual({ route: "computer", refused: true, reason: "computer_network_off" });
    expect(await answer(LOCAL_URL, "pr_nimbus")).toEqual({ route: "computer", refused: false, reason: null });
    // they turn the option on: the next look answers, nothing is kept
    options.networkOff = [];
    expect(await answer(LOCAL_URL, "pr_ada")).toEqual({ route: "computer", refused: false, reason: null });
    options.desktopOutdated = ["pr_nimbus"];
    expect(await answer(LOCAL_URL, "pr_nimbus")).toEqual({ route: "computer", refused: true, reason: "computer_outdated" });
    expect(await answer(LOCAL_URL, "pr_ada")).toEqual({ route: "computer", refused: false, reason: null });
    expect(personalHostRefusalReasonCached({ personalHostChecks: checks }, "pr_nimbus", LOCAL_URL)).toBe("computer_outdated");
  });
});
