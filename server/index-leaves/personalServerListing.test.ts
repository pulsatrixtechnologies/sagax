// What the person's own server list answers per row (#5802 rule lot): the
// sign-in state, and, for an address the mount leaves out of the turns, the
// reason of that answer (`pathState`) read from the same check the turn makes.
// Their row never says "connected" for a server no turn can dial. Example
// addresses only.
import { describe, expect, it } from "vitest";

import { listingOf, type PersonalMcpServer } from "../people/person-connections.ts";
import { personalHostCheckKey } from "../people/personal-mcp-path.ts";
import { createPersonalServerListing } from "./personalServerListing.ts";

const TAILNET_URL = "http://workstation.example.ts.net:9001/mcp";
const PUBLIC_URL = "https://mcp.example.com/mcp";
const PRINCIPAL = "pr_ada";

type Answer = { route?: "tailnet" | "computer" | "host"; refused: boolean; reason: string | null };

/** `refused`: the mount's cached answer for the tailnet address, with its reason
 * and the route it takes (their node unless said otherwise). */
function host(servers: Record<string, PersonalMcpServer>, answer?: Answer, url = TAILNET_URL) {
  const checks = new Map<string, { at: number; route: string; refused: boolean; reason: string | null }>();
  const full = answer ? { route: url === TAILNET_URL ? "tailnet" : "computer", ...answer } : undefined;
  if (full) checks.set(personalHostCheckKey(PRINCIPAL, url), { at: Date.now(), ...full });
  const h: Record<string, any> = {
    IDENTITY: { kind: "perspicax" },
    userSandbox: true,
    personalHostChecks: checks,
    personGithub: () => undefined,
    personConnections: {
      servers: () => servers,
      list: () => Object.entries(servers).map(([name, server]) => listingOf(name, server)),
    },
    // the mount's own check: the answer is already in `personalHostChecks`
    personalHostAnswerCached: async () => full ?? { route: "host", refused: false, reason: null },
  };
  return h;
}

const remote = (url: string): PersonalMcpServer => ({ kind: "remote", type: "http", url, auth: "none", enabled: true, addedAt: 1 });

/** one person's list, as their screen gets it */
const listed = async (servers: Record<string, PersonalMcpServer>, answer?: Answer, url?: string): Promise<Array<Record<string, any>>> =>
  createPersonalServerListing(() => host(servers, answer, url))(PRINCIPAL);

describe("personalServerListing", () => {
  it("answers a tailnet row left out of the turns with the reason, not with connected", async () => {
    const list = await listed({ lab: remote(TAILNET_URL) }, { refused: true, reason: "route_not_ready" });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "lab", tailnet: true, pathState: "route_not_ready", authState: "ready" });
    // their address, and the path it takes, are still named to them
    expect(list[0]?.url).toBe(TAILNET_URL);
  });

  it("says their network is off when that is the answer, and nothing at all when the mount takes it", async () => {
    const off = await listed({ lab: remote(TAILNET_URL) }, { refused: true, reason: "tailnet_off" });
    expect(off[0]).toMatchObject({ pathState: "tailnet_off" });
    const open = await listed({ lab: remote(TAILNET_URL) }, { refused: false, reason: null });
    expect(open[0]).toMatchObject({ tailnet: true, authState: "ready" });
    expect(open[0]?.pathState).toBeUndefined();
  });

  // Their computer away is the same channel as their network off: one path
  // state with its reason, never a sign-in state of its own.
  it("answers a row on their own computer that is away with the reason, its sign-in state untouched", async () => {
    const LOCAL_URL = "http://127.0.0.1:3000/mcp";
    const away = await listed({ desk: remote(LOCAL_URL) }, { refused: true, reason: "computer_off" }, LOCAL_URL);
    expect(away[0]).toMatchObject({ name: "desk", ownComputer: true, tailnet: false, pathState: "computer_off", authState: "ready" });
    const back = await listed({ desk: remote(LOCAL_URL) }, { refused: false, reason: null }, LOCAL_URL);
    expect(back[0]).toMatchObject({ ownComputer: true, authState: "ready" });
    expect(back[0]?.pathState).toBeUndefined();
  });

  it("says nothing about the path for a server the check never refuses", async () => {
    const list = await listed({
      tools: remote(PUBLIC_URL),
      cmd: { kind: "stdio", command: "npx", args: [], env: {}, runsIn: "environment", enabled: true, addedAt: 1 },
    }, { refused: true, reason: "route_not_ready" });
    expect(list.find((row) => row.name === "tools")).toMatchObject({ tailnet: false, authState: "ready" });
    expect(list.find((row) => row.name === "tools")?.pathState).toBeUndefined();
    // a command server has no address to check
    expect(list.find((row) => row.name === "cmd")).toMatchObject({ kind: "stdio", authState: "ready" });
    expect(list.find((row) => row.name === "cmd")?.pathState).toBeUndefined();
  });

  // A public name under ts.net (a Tailscale Funnel) saved by someone with no
  // node of their own is a public address, as it always was: their row does not
  // say it goes through their network, and nothing blocks it.
  it("names a public ts.net address with no node as the public address it is", async () => {
    const list = await listed({ lab: remote(TAILNET_URL) }, { route: "host", refused: false, reason: null });
    expect(list[0]).toMatchObject({ tailnet: false, authState: "ready" });
    expect(list[0]?.pathState).toBeUndefined();
  });
});
