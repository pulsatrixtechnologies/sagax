// #3392: a remote MCP server a person adds in their own connections with an
// address on GitHub (api.githubcopilot.com) and auth "none" mounted with no
// Authorization header, so the remote server refused the handshake. It now
// follows the rule of a plugin's GitHub server (#3385): it carries the GitHub
// connection of the turn's person, and a person without one gets no server
// and the turn's line that says so (githubWithheldPrompt).
import { afterEach, describe, expect, it } from "vitest";
import { attachTailnetRoute, closeTailnetRoute, ROUTE_KEY_HEADER } from "../people/personal-mcp-route.ts";
import { createMountPersonalMcp } from "./mountPersonalMcp.ts";
import { personalMcpPrecheck } from "../turns/turn-mounts.ts";
import type { GithubConnection, PersonalMcpServer } from "../people/person-connections.ts";

const GITHUB_URL = "https://api.githubcopilot.com/mcp/";
const now = Date.now();
const connection = (token: string): GithubConnection => ({ token, login: "someone", via: "token", connectedAt: now });
const remote = (url: string, extra: Partial<PersonalMcpServer> = {}): PersonalMcpServer =>
  ({ kind: "remote", type: "http", url, auth: "none", enabled: true, addedAt: now, ...extra }) as PersonalMcpServer;

/** The address check's answer for one person and address: the route the mount
 * takes and the refusal with its reason. A bare boolean is a refusal (or not) of
 * an address the host dials. */
type Answer = { route: "tailnet" | "computer" | "host"; refused: boolean; reason: string | null; address?: string };
type Check = (url: string, principal?: string) => Promise<boolean | Answer>;
const asAnswer = (value: boolean | Answer): Answer => typeof value === "boolean" ? { route: "host", refused: value, reason: value ? "private_address" : null } : value;

/** One shared bot; each person has their own servers and GitHub connection. */
function host(people: Record<string, { servers: Record<string, PersonalMcpServer>; github?: GithubConnection }>, refusal?: Check) {
  return {
    IDENTITY: { kind: "perspicax" },
    personConnections: { servers: (person: string) => people[person]?.servers ?? {} },
    personGithub: (person: string) => people[person]?.github,
    orgCapabilities: { claimedNames: () => new Set<string>() },
    userSandbox: {},
    personalHostAnswerCached: async (url: string, principal?: string) => asAnswer(refusal ? await refusal(url, principal) : false),
  };
}

/** `ownComputerMcp`: the turn's engine gets the egress proxy (every engine but
 * the chat engines today, server/contracts.ts). */
async function mount(people: Parameters<typeof host>[0], principal: string, refusal?: Check, onComputer?: boolean, extra: Record<string, unknown> = { egressProxy: {} }, ownComputerMcp = true) {
  const integrations: { custom?: Record<string, any> } = {};
  const result = await createMountPersonalMcp(() => ({ ...host(people, refusal), ...extra }))(integrations, { botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal, ownComputerMcp, ...(onComputer !== undefined ? { onComputer } : {}) });
  return { custom: integrations.custom ?? {}, withheld: (result?.githubWithheld ?? []) as string[], leftOut: (result?.leftOut ?? []) as Array<{ name: string; reason: string }> };
}

describe("a person's own remote server on a GitHub address goes as the turn's person (#3392)", () => {
  it("auth none: the mount carries the person's GitHub connection", async () => {
    const { custom, withheld } = await mount({ a: { servers: { copilot: remote(GITHUB_URL) }, github: connection("gho_personA") } }, "a");
    expect(withheld).toEqual([]);
    expect(custom.copilot).toEqual({ type: "http", url: GITHUB_URL, headers: { Authorization: "Bearer gho_personA" } });
  });

  it("a person without a GitHub connection gets no server, and the turn says so", async () => {
    const { custom, withheld } = await mount({ a: { servers: { copilot: remote(GITHUB_URL) } } }, "a");
    expect(custom.copilot).toBeUndefined();
    expect(withheld).toEqual(["copilot"]);
  });

  it("isolation: a second person's turn on the same bot uses that person's connection or none, never the first one's", async () => {
    const people = {
      a: { servers: { copilot: remote(GITHUB_URL) }, github: connection("gho_personA") },
      b: { servers: { copilot: remote(GITHUB_URL) }, github: connection("gho_personB") },
      c: { servers: { copilot: remote(GITHUB_URL) } },
    };
    expect((await mount(people, "b")).custom.copilot.headers).toEqual({ Authorization: "Bearer gho_personB" });
    const third = await mount(people, "c");
    expect(third.custom.copilot).toBeUndefined();
    expect(JSON.stringify(third)).not.toContain("gho_person");
  });

  it("an address off GitHub with auth none goes as it was saved", async () => {
    const { custom } = await mount({ a: { servers: { tools: remote("https://tools.example.com/mcp") }, github: connection("gho_personA") } }, "a");
    expect(custom.tools.headers).toEqual({});
  });

  it("the capabilities list says the same: to connect GitHub without a connection", () => {
    const check = (github?: GithubConnection) => personalMcpPrecheck("copilot", remote(GITHUB_URL), { taken: () => false, hasEnvironment: true, github });
    expect(check(undefined)).toEqual({ skip: "needs_github" });
    expect(check(connection("gho_personA"))).toEqual({ mount: "remote", headers: { Authorization: "Bearer gho_personA" } });
  });
});

describe("a person's own stdio server waits on warm then joins (#5976)", () => {
  const stdio = (command = "npx"): PersonalMcpServer =>
    ({ kind: "stdio", command, args: ["-y", "demo"], env: {}, runsIn: "environment", enabled: true, addedAt: now }) as PersonalMcpServer;

  it("turn 1 waits then mounts once kept; a late warm is listed as starting", async () => {
    const kept = new Map<string, boolean>();
    const warmed: string[] = [];
    const waits: number[] = [];
    const host = {
      IDENTITY: { kind: "perspicax" },
      personConnections: { servers: () => ({ tools: stdio() }) },
      personGithub: () => undefined,
      orgCapabilities: { claimedNames: () => new Set<string>() },
      userSandbox: {},
      personalHostAnswerCached: async () => ({ route: "host", refused: false, reason: null }),
      personalStdioIntegration: () => ({ command: "proxy", args: [], env: {} }),
      stdioRelay: {
        startFailed: () => false,
        hasKept: (_p: string, _b: string, name: string) => kept.get(name) === true,
        warm: (input: { server: string }) => { warmed.push(input.server); },
        waitKept: async (_p: string, _b: string, name: string, _s: unknown, budget: number) => {
          waits.push(budget);
          if (kept.get(name)) return true;
          kept.set(name, true);
          return true;
        },
      },
    };
    const integrations: { custom?: Record<string, unknown> } = {};
    const first = await createMountPersonalMcp(() => host)(integrations, {
      botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "a",
    });
    expect(warmed).toEqual(["tools"]);
    expect(waits[0]).toBeGreaterThan(0);
    expect(integrations.custom?.tools).toBeTruthy();
    expect(first.starting).toEqual([]);

    kept.delete("tools");
    host.stdioRelay.waitKept = async (_p: string, _b: string, _n: string, _s: unknown, budget: number) => {
      waits.push(budget);
      return false;
    };
    const integrations2: { custom?: Record<string, unknown> } = {};
    const second = await createMountPersonalMcp(() => host)(integrations2, {
      botId: "b1", threadId: "t1", generation: "g2", customMcp: true, principal: "a",
    });
    expect(integrations2.custom?.tools).toBeUndefined();
    expect(second.starting).toEqual(["tools"]);
    // shared deadline only (#5976): one wait per pending server, no grace
    expect(waits.length).toBe(2);
  });

  it("an unattended turn waits only the shared deadline, with no extra grace (#5976)", async () => {
    const waits: number[] = [];
    const started = Date.now();
    const deadlineAt = started + 80;
    const host = {
      IDENTITY: { kind: "perspicax" },
      personConnections: { servers: () => ({ tools: stdio() }) },
      personGithub: () => undefined,
      orgCapabilities: { claimedNames: () => new Set<string>() },
      userSandbox: {},
      personalHostAnswerCached: async () => ({ route: "host", refused: false, reason: null }),
      personalStdioIntegration: () => ({ command: "proxy", args: [], env: {} }),
      stdioRelay: {
        startFailed: () => false,
        hasKept: () => false,
        warm: () => undefined,
        waitKept: async (_p: string, _b: string, _n: string, _s: unknown, budget: number) => {
          waits.push(budget);
          await new Promise((resolve) => setTimeout(resolve, Math.min(budget, 20)));
          return false;
        },
      },
    };
    const integrations: { custom?: Record<string, unknown> } = {};
    const result = await createMountPersonalMcp(() => host)(integrations, {
      botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "a",
      unattended: true, deadlineAt,
    });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeLessThanOrEqual(80);
    expect(Date.now() - started).toBeLessThan(500);
    expect(integrations.custom?.tools).toBeUndefined();
    expect(result.starting).toEqual(["tools"]);
  });

  // #6000: three servers warmed then awaited once, not 1.5 s each in series.
  // All warm rows must come before the first wait (a warm+wait loop would
  // still pass a filter-only assertion).
  it("starts every warm first then waits once on a shared deadline (#6000)", async () => {
    const order: string[] = [];
    const kept = new Map<string, boolean>();
    const host = {
      IDENTITY: { kind: "perspicax" },
      personConnections: {
        servers: () => ({ a: stdio("a"), b: stdio("b"), c: stdio("c") }),
      },
      personGithub: () => undefined,
      orgCapabilities: { claimedNames: () => new Set<string>() },
      userSandbox: {},
      personalHostAnswerCached: async () => ({ route: "host", refused: false, reason: null }),
      personalStdioIntegration: (_b: string, _t: string, _g: string, _p: string, name: string) => ({ command: "proxy", args: [name], env: {} }),
      stdioRelay: {
        startFailed: () => false,
        hasKept: (_p: string, _b: string, name: string) => kept.get(name) === true,
        warm: (input: { server: string }) => { order.push(`warm:${input.server}`); },
        waitKept: async (_p: string, _b: string, name: string, _s: unknown, budget: number) => {
          order.push(`wait:${name}:${budget}`);
          await new Promise((resolve) => setTimeout(resolve, 30));
          kept.set(name, true);
          return true;
        },
      },
    };
    const integrations: { custom?: Record<string, unknown> } = {};
    const started = Date.now();
    await createMountPersonalMcp(() => host)(integrations, {
      botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "a",
    });
    const elapsed = Date.now() - started;
    const firstWait = order.findIndex((row) => row.startsWith("wait:"));
    expect(firstWait).toBe(3);
    expect(order.slice(0, firstWait)).toEqual(["warm:a", "warm:b", "warm:c"]);
    expect(order.filter((row) => row.startsWith("wait:")).length).toBe(3);
    // shared deadline: three 30 ms waits in parallel finish near 30 ms, not 90
    expect(elapsed).toBeLessThan(200);
    expect(Object.keys(integrations.custom ?? {}).sort()).toEqual(["a", "b", "c"]);
  });
});

// A personal server inside one person's Tailscale network: its address is
// private to that person, so the mount asks the address check about the turn's
// person and never about the server as a whole, and what an engine is handed is
// a path of this machine, never their address. Example names only.
const TAILNET_URL = "http://workstation.example.ts.net:9001/mcp";

describe("a personal server on the turn's person's tailnet mounts for that person only", () => {
  const people = { a: { servers: { lab: remote(TAILNET_URL) } }, b: { servers: { lab: remote(TAILNET_URL) } } };

  afterEach(async () => { await closeTailnetRoute(); });

  it("asks the address check with the turn's person, and mounts a path of this machine", async () => {
    const asked: Array<[string, string | undefined]> = [];
    // the person whose own network answers: a's node takes it, b has none
    const refusal: Check = async (url, principal) => {
      asked.push([url, principal]);
      return principal === "a" ? { route: "tailnet", refused: false, reason: null } : { route: "host", refused: true, reason: "tailnet_off" };
    };
    // the route of this launch: only the mount's address is asked here, no call is dialed
    attachTailnetRoute({ dial: async () => { throw new Error("no call is dialed in this file"); } });
    const mounted = await mount(people, "a", refusal);
    expect(mounted.custom.lab).toMatchObject({ type: "http" });
    expect(mounted.custom.lab.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/);
    // with its person's route key for this conversation, in the headers, never in the url
    expect(mounted.custom.lab.headers[ROUTE_KEY_HEADER]).toMatch(/^[0-9a-f]{32}$/);
    // their own address stays in their store: an engine never holds it
    expect(JSON.stringify(mounted.custom)).not.toContain("workstation");
    const other = await mount(people, "b", refusal);
    expect(other.custom.lab).toBeUndefined();
    expect(other.leftOut).toEqual([{ name: "lab", reason: "tailnet_off" }]);
    expect(asked).toEqual([[TAILNET_URL, "a"], [TAILNET_URL, "b"]]);
  });

  // An engine kept warm between turns is launched once, and holds what that
  // launch handed it. So every turn of one conversation is handed the same
  // server, key included: its launch contract never changes, and the key the
  // engine holds is the key the route still honours. Another conversation, on
  // another engine, holds a key of its own.
  it("hands every turn of a conversation the same mount, so a warm engine keeps a key that works", async () => {
    attachTailnetRoute({ dial: async () => { throw new Error("no call is dialed in this file"); } });
    const allowed: Check = async () => ({ route: "tailnet", refused: false, reason: null });
    const turn = async (threadId: string, generation: string) => {
      const integrations: { custom?: Record<string, any> } = {};
      await createMountPersonalMcp(() => host(people, allowed))(integrations, { botId: "b1", threadId, generation, customMcp: true, principal: "a" });
      return integrations.custom?.lab;
    };
    const first = await turn("t1", "g1");
    for (let later = 2; later <= 40; later++) expect(await turn("t1", `g${later}`), `turn ${later}`).toEqual(first);
    const elsewhere = await turn("t2", "g1");
    expect(elsewhere.url).toBe(first.url);
    expect(elsewhere.headers[ROUTE_KEY_HEADER]).not.toBe(first.headers[ROUTE_KEY_HEADER]);
  });

  it("mounts no tailnet server at all when this launch has no path into their network", async () => {
    // nothing attached: even an address check that says yes cannot hand an engine
    // an address this host cannot join, and the host never dials it itself
    const result = await mount(people, "a", async () => ({ route: "tailnet", refused: false, reason: null }));
    expect(result.custom.lab).toBeUndefined();
    expect(result.leftOut).toEqual([{ name: "lab", reason: "route_not_ready" }]);
  });

  // One list says which servers the address check left out and why; the turn's
  // MCP section words it (customMcpPrompt), so no server is left out in silence.
  it("returns every server the address check left out, with its reason", async () => {
    const mixed = { a: { servers: { lab: remote(TAILNET_URL), lan: remote("https://internal.example/mcp"), docs: remote("https://docs.example.com/mcp") } } };
    const refusal: Check = async (url) => url === TAILNET_URL
      ? { route: "tailnet", refused: true, reason: "route_not_ready" }
      : url.includes("internal") ? { route: "host", refused: true, reason: null } : false;
    const result = await mount(mixed, "a", refusal);
    expect(Object.keys(result.custom)).toEqual(["docs"]);
    // a refusal no reason covers keeps the word its row has: private
    expect(result.leftOut).toEqual([{ name: "lab", reason: "route_not_ready" }, { name: "lan", reason: "private_address" }]);
  });

  // A public address under ts.net (a Tailscale Funnel) the check keeps on the
  // host's route, because no path into their network exists on this launch: it
  // mounts as it was saved, as it did before this rule.
  it("mounts a public ts.net address the check keeps on the host's route, as it was saved", async () => {
    const funnel = { a: { servers: { box: remote("https://box.example.ts.net/mcp") } } };
    const result = await mount(funnel, "a", async () => ({ route: "host", refused: false, reason: null }));
    expect(result.custom.box).toEqual({ type: "http", url: "https://box.example.ts.net/mcp", headers: {} });
    expect(result.leftOut).toEqual([]);
  });

  it("keeps a public address mounted for both, so only the tailnet answers differ", async () => {
    const both = { a: { servers: { docs: remote("https://docs.example.com/mcp") } }, b: { servers: { docs: remote("https://docs.example.com/mcp") } } };
    const asked: Array<[string, string | undefined]> = [];
    const refusal = async (url: string, principal?: string) => { asked.push([url, principal]); return false; };
    expect((await mount(both, "a", refusal)).custom.docs).toMatchObject({ url: "https://docs.example.com/mcp" });
    expect((await mount(both, "b", refusal)).custom.docs).toMatchObject({ url: "https://docs.example.com/mcp" });
    expect(asked.map(([url]) => url)).toEqual(["https://docs.example.com/mcp", "https://docs.example.com/mcp"]);
  });
});

// The other private path of the same mount: a port on the person's own computer.
// Their desktop tunnel answers it, and only a turn whose network leaves from
// that computer has a tunnel (its Workspace fixed there; an Auto turn has no
// proxy). Example addresses only.
const LOCAL_URL = "http://127.0.0.1:3000/mcp";
const PERSON_LOCAL_URL = "http://person-local.sagax.invalid.:3000/mcp";
/** the address check's answer for a port on their computer, while it is connected */
const onTheirComputer: Check = async () => ({ route: "computer", refused: false, reason: null });

describe("a personal server on the person's own computer mounts only on their computer", () => {
  const people = { a: { servers: { lab: remote(LOCAL_URL) } } };

  it("a turn working on that computer gets it, under the name their tunnel answers", async () => {
    const { custom, leftOut } = await mount(people, "a", onTheirComputer, true);
    expect(custom.lab).toMatchObject({ type: "http", url: PERSON_LOCAL_URL });
    expect(leftOut).toEqual([]);
  });

  // The list reads ready while their computer is connected, so a turn that
  // leaves the server out says why, in the one list of the turn's MCP section.
  it("a turn not working on that computer gets nothing, and names the server it left out", async () => {
    const { custom, leftOut } = await mount(people, "a", onTheirComputer, false);
    expect(custom.lab).toBeUndefined();
    expect(leftOut).toEqual([{ name: "lab", reason: "computer_only" }]);
  });

  // The name it is mounted under answers only through this turn's egress
  // proxy: an engine that never gets that proxy would fail at every call, so
  // its turns leave the server out and say why, wherever the turn works, and
  // no port of their computer is opened for it.
  it("an engine that cannot reach their computer gets nothing, and names the server it left out", async () => {
    const said: number[][] = [];
    const egressProxy = { ownComputerPorts: (_thread: string, _person: string, _bot: string, ports: number[]) => { said.push([...ports]); } };
    for (const onComputer of [true, false]) {
      const { custom, leftOut } = await mount(people, "a", onTheirComputer, onComputer, { egressProxy }, false);
      expect(custom.lab).toBeUndefined();
      expect(leftOut).toEqual([{ name: "lab", reason: "computer_engine" }]);
    }
    expect(said).toEqual([[], []]);
    // an address the host dials itself is not the engine's business
    const docs = await mount({ a: { servers: { docs: remote("https://docs.example.com/mcp") } } }, "a", async () => false, true, { egressProxy }, false);
    expect(docs.custom.docs).toMatchObject({ url: "https://docs.example.com/mcp" });
    expect(docs.leftOut).toEqual([]);
  });

  // A turn on their computer has a way out only through this server's egress
  // proxy (turnNetworkProxy gives none without one): no proxy, no mount.
  it("a turn on that computer gets nothing either when this server has no egress proxy", async () => {
    const { custom, leftOut } = await mount(people, "a", onTheirComputer, true, {});
    expect(custom.lab).toBeUndefined();
    expect(leftOut).toEqual([{ name: "lab", reason: "computer_only" }]);
  });

  // Their computer away is the address check's own reason (`computer_off`,
  // read by their rows too), said once in the same list.
  it("a computer that is away is the address check's answer, said with its reason", async () => {
    const asked: string[] = [];
    const refusal: Check = async (url) => { asked.push(url); return { route: "computer", refused: true, reason: "computer_off" }; };
    const { custom, leftOut } = await mount(people, "a", refusal, false);
    expect(custom.lab).toBeUndefined();
    expect(asked).toEqual([LOCAL_URL]);
    expect(leftOut).toEqual([{ name: "lab", reason: "computer_off" }]);
  });

  // The egress proxy asks their desktop for a port of its own only when this
  // turn mounted a server of theirs on it: the mount says which ports, for this
  // person, this thread and this bot, and says an empty list when it mounted
  // none, so nothing stays open from the turn before.
  it("tells the egress proxy which ports of their computer this turn mounted, and only those", async () => {
    const said: Array<[string, string, string, number[]]> = [];
    const egressProxy = { ownComputerPorts: (threadId: string, person: string, botId: string, ports: number[]) => { said.push([threadId, person, botId, [...ports]]); } };
    const several = { a: { servers: { lab: remote(LOCAL_URL), notes: remote("http://localhost:4100/mcp"), plain: remote("http://[::1]/mcp"), docs: remote("https://docs.example.com/mcp") } } };
    const byRoute: Check = async (url) => url.startsWith("https://") ? false : { route: "computer", refused: false, reason: null };
    await mount(several, "a", byRoute, true, { egressProxy });
    // a turn that does not work on that computer mounts none of them
    await mount(several, "a", byRoute, false, { egressProxy });
    // nor does one whose address check refuses them (their option is off)
    await mount(several, "a", async (url) => url.startsWith("https://") ? false : { route: "computer", refused: true, reason: "computer_network_off" }, true, { egressProxy });
    expect(said).toEqual([["t1", "a", "b1", [3000, 4100, 80]], ["t1", "a", "b1", []], ["t1", "a", "b1", []]]);
  });

  // A turn that returns before reading their servers (an engine that takes no
  // custom servers, a list it cannot read) says the empty list all the same.
  it("says an empty list of ports when the mount returns early", async () => {
    const said: number[][] = [];
    const egressProxy = { ownComputerPorts: (_thread: string, _person: string, _bot: string, ports: number[]) => { said.push([...ports]); } };
    const base = host(people, onTheirComputer);
    const unreadable = { ...base, egressProxy, personConnections: { servers: () => { throw new Error("unreadable"); } } };
    const turn = { botId: "b1", threadId: "t1", generation: "g1", principal: "a", onComputer: true, ownComputerMcp: true };
    await createMountPersonalMcp(() => ({ ...base, egressProxy }))({}, { ...turn, customMcp: false });
    await createMountPersonalMcp(() => unreadable)({}, { ...turn, customMcp: true });
    expect(said).toEqual([[], []]);
  });

  it("names each state of their computer the address check answers", async () => {
    for (const reason of ["computer_off", "computer_network_off", "computer_outdated"]) {
      const { custom, leftOut } = await mount(people, "a", async () => ({ route: "computer", refused: true, reason }), true);
      expect(custom.lab, reason).toBeUndefined();
      expect(leftOut, reason).toEqual([{ name: "lab", reason }]);
    }
  });

  it("asks no place at all for an address the host can dial itself", async () => {
    const both = { a: { servers: { docs: remote("https://docs.example.com/mcp") } } };
    const { custom, leftOut } = await mount(both, "a", async () => false, false);
    expect(custom.docs).toMatchObject({ url: "https://docs.example.com/mcp" });
    expect(leftOut).toEqual([]);
  });

  // The engine would bypass a proxy for 127.0.0.1 and dial its own machine, so
  // the name is swapped only for that route: every other address is handed over
  // exactly as the person wrote it, and a lab (whose answer is always the
  // host's route) dials even a loopback one as written.
  it("keeps every other address as saved", async () => {
    const people = { a: { servers: { docs: remote("https://docs.example.com/mcp"), lab: remote(LOCAL_URL) } } };
    const { custom } = await mount(people, "a", async () => false, true);
    expect(custom.docs).toMatchObject({ url: "https://docs.example.com/mcp" });
    expect(custom.lab).toMatchObject({ url: LOCAL_URL });
  });
});

// The address check let a name through at one public address: the mount hands
// that address with the server, so the connection goes there and never to a
// second answer of the name (server/mcp/mcp-gate-config.ts mounts it through
// Sagax's own client). Each person's mount carries their own check's address;
// a lab's answer, with no address, mounts the server as written.
it("hands the address the check let through with the server, per person", async () => {
  const people = { a: { servers: { docs: remote("https://docs.example.com/mcp") } }, b: { servers: { docs: remote("https://docs.example.com/mcp") } } };
  const checked: Check = async (_url, principal) => ({ route: "host", refused: false, reason: null, address: principal === "a" ? "140.82.112.21" : "140.82.112.22" });
  expect((await mount(people, "a", checked)).custom.docs).toEqual({ type: "http", url: "https://docs.example.com/mcp", headers: {}, address: "140.82.112.21" });
  expect((await mount(people, "b", checked)).custom.docs).toEqual({ type: "http", url: "https://docs.example.com/mcp", headers: {}, address: "140.82.112.22" });
  expect((await mount(people, "a", async () => false)).custom.docs).toEqual({ type: "http", url: "https://docs.example.com/mcp", headers: {} });
});

it("mounts only the speaking person's wait and leaves other connectors on the global wait", async () => {
  const services = { ada: { servers: {
    nimbus: remote("https://nimbus.example/mcp", { callTimeoutMinutes: 8 }),
    atlas: remote("https://atlas.example/mcp"),
  } } };
  const integrations = {};
  await createMountPersonalMcp(() => host(services))(integrations, { botId: "b1", threadId: "t1", generation: "g1", customMcp: true, principal: "ada" });
  expect(integrations).toMatchObject({ customTimeouts: { nimbus: 480000 } });
  expect(integrations).not.toHaveProperty("customTimeouts.atlas");
});
