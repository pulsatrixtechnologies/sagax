// The path a person chose for one of their own MCP servers (#9928): the port of
// a computer they enrolled for remote access, or their private network. What
// each path accepts, what it refuses, and that a choice never opens anything
// else. Example names and addresses only.
import { describe, expect, it } from "vitest";

import { personalMcpPathOf, urlOnPrivateNetwork, type PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { listingOf, parsePersonalMcpInput, personalMcpAddressAnswer } from "./person-connections.ts";
import { personalHostCheckKey, personalMcpRoute } from "./personal-mcp-path.ts";

const HOST_ID = `h_${"a".repeat(32)}`;
const ENROLLED: PersonalMcpVia = { path: "enrolled", hostId: HOST_ID };
const NETWORK: PersonalMcpVia = { path: "network" };
const LOCAL = "http://127.0.0.1:3000/mcp";
const LAN = "http://192.168.1.20:3000/mcp";
const code = (input: unknown): string => {
  try { parsePersonalMcpInput(input); return "ok"; } catch (error) { return (error as { code: string }).code; }
};

describe("the addresses of a private network", () => {
  it("holds the private ranges and the names only a local network answers", () => {
    for (const host of ["10.0.0.5", "172.16.4.2", "172.31.255.1", "192.168.1.20", "[fd12:3456:789a::5]", "nas.local", "nas.lan", "nas.home.arpa", "nas"]) {
      expect(urlOnPrivateNetwork(`http://${host}:3000/mcp`), host).toBe(true);
    }
  });

  it("holds nothing else: this machine, link-local, metadata, a tailnet, the internet", () => {
    for (const host of ["127.0.0.1", "localhost", "a.localhost", "[::1]", "0.0.0.0", "[::]", "169.254.169.254", "[fe80::1]", "metadata.google.internal", "100.64.9.9", "[fd7a:115c:a1e0::5]", "172.32.0.1", "11.0.0.1", "[::ffff:10.0.0.5]", "example.com", "workstation.example.ts.net"]) {
      expect(urlOnPrivateNetwork(`http://${host}:3000/mcp`), host).toBe(false);
    }
    expect(urlOnPrivateNetwork("not an address")).toBe(false);
  });

  it("proposes the path an address reads as, for the form", () => {
    expect(personalMcpPathOf("https://mcp.example.com/mcp")).toBe("public");
    expect(personalMcpPathOf(LOCAL)).toBe("computer");
    expect(personalMcpPathOf("http://[::1]:3000/mcp")).toBe("computer");
    expect(personalMcpPathOf("http://[::ffff:127.0.0.1]:3000/mcp")).toBe("computer");
    expect(personalMcpPathOf("http://[::ffff:7fff:ffff]:3000/mcp")).toBe("computer");
    expect(personalMcpPathOf("https://[::ffff:128.0.0.1]/mcp")).toBe("public");
    expect(personalMcpPathOf(LAN)).toBe("network");
    expect(personalMcpPathOf("http://workstation.example.ts.net:9001/mcp")).toBe("network");
    expect(personalMcpPathOf("")).toBe("public");
  });
});

describe("what each chosen path may save", () => {
  it("an enrolled computer: a port of that computer, over http", () => {
    const { server } = parsePersonalMcpInput({ name: "lab", url: LOCAL, via: ENROLLED });
    expect(server).toMatchObject({ kind: "remote", url: LOCAL, via: ENROLLED });
    expect(code({ name: "lab", url: LAN, via: ENROLLED })).toBe("enrolled_address");
    expect(code({ name: "lab", url: "https://mcp.example.com/mcp", via: ENROLLED })).toBe("enrolled_address");
    expect(code({ name: "lab", url: "https://127.0.0.1:3000/mcp", via: ENROLLED })).toBe("https_on_computer");
    expect(code({ name: "lab", url: LOCAL, via: { path: "enrolled", hostId: "studio" } })).toBe("invalid_server");
    // one call at a time goes through that computer's tunnel: an event stream
    // that stays open would hold it for good
    expect(code({ name: "lab", url: LOCAL, type: "sse", via: ENROLLED })).toBe("sse_on_enrolled");
  });

  it("the private network: its addresses only, http or https", () => {
    expect(parsePersonalMcpInput({ name: "nas", url: LAN, via: NETWORK }).server).toMatchObject({ url: LAN, via: NETWORK });
    expect(code({ name: "nas", url: "https://nas.home.arpa/mcp", via: NETWORK })).toBe("ok");
    for (const url of ["http://169.254.169.254/mcp", "http://example.com/mcp", "http://127.0.0.1:3000/mcp", "http://metadata.google.internal/mcp"]) {
      expect(code({ name: "nas", url, via: NETWORK }), url).toBe("network_address");
    }
  });

  it("a Tailscale address is not one of an enrolled computer: refused, never saved on another path", () => {
    for (const url of ["http://desk.example.ts.net:3000/mcp", "https://desk.example.ts.net/mcp", `http://${[100, 64, 0, 7].join(".")}:3000/mcp`]) {
      expect(code({ name: "lab", url, via: ENROLLED }), url).toBe("enrolled_address");
    }
  });

  it("a Tailscale address chosen as the private network keeps its own path", () => {
    const { server } = parsePersonalMcpInput({ name: "lab", url: "http://workstation.example.ts.net:9001/mcp", via: NETWORK });
    expect(server).not.toHaveProperty("via");
  });

  it("neither path signs in with OAuth: this server cannot open that sign-in", () => {
    expect(code({ name: "lab", url: LOCAL, auth: "oauth", via: ENROLLED })).toBe("oauth_on_path");
    expect(code({ name: "nas", url: LAN, auth: "oauth", via: NETWORK })).toBe("oauth_on_path");
  });

  it("without a choice a private address stays refused, as before", () => {
    expect(code({ name: "nas", url: LAN })).toBe("https_required");
    const { server } = parsePersonalMcpInput({ name: "desk", url: LOCAL, via: null });
    expect(server).not.toHaveProperty("via");
  });

  it("the person's list says which path was chosen", () => {
    const { server } = parsePersonalMcpInput({ name: "lab", url: LOCAL, via: ENROLLED });
    expect(listingOf("lab", server)).toMatchObject({ via: ENROLLED, ownComputer: false, tailnet: false });
  });
});

describe("the address check of a chosen path", () => {
  const answer = (url: string, options: Parameters<typeof personalMcpAddressAnswer>[1]) => personalMcpAddressAnswer(url, { personal: true, lookup: async () => { throw new Error("no name is asked of this host"); }, ...options });

  it("goes down the chosen path while it is open, and says why when it is not", async () => {
    expect(await answer(LOCAL, { via: ENROLLED, pathState: true })).toEqual({ route: "enrolled", refusal: null });
    expect(await answer(LAN, { via: NETWORK, pathState: true })).toEqual({ route: "network", refusal: null });
    expect((await answer(LOCAL, { via: ENROLLED, pathState: "enrolled_off" })).refusal?.reason).toBe("enrolled_off");
    expect((await answer(LAN, { via: NETWORK, pathState: "network_computer_off" })).refusal?.reason).toBe("network_computer_off");
    expect((await answer(LAN, { via: NETWORK, pathState: "network_routing_off" })).refusal?.reason).toBe("network_routing_off");
    // nobody answered for the path: closed, never open
    expect((await answer(LOCAL, { via: ENROLLED })).refusal?.reason).toBe("enrolled_off");
    expect((await answer(LAN, { via: NETWORK })).refusal?.reason).toBe("network_computer_off");
  });

  it("a stored choice that does not fit its address opens nothing", async () => {
    for (const url of ["http://169.254.169.254/mcp", "http://127.0.0.1:3000/mcp"]) {
      const got = await answer(url, { via: NETWORK, pathState: true });
      expect(got.route, url).not.toBe("network");
      expect(got.refusal, url).not.toBeNull();
    }
    const elsewhere = await answer("https://10.0.0.5/mcp", { via: ENROLLED, pathState: true });
    expect(elsewhere).toMatchObject({ route: "host", refusal: { reason: "private_address" } });
  });

  it("is an answer for a person's own server only", async () => {
    expect((await answer(LAN, { via: NETWORK, pathState: true, personal: false })).refusal?.reason).toBe("private_address");
    expect((await answer(LOCAL, { via: ENROLLED, pathState: true, personal: false })).refusal?.reason).toBe("private_address");
  });

  it("one address by two paths is two answers", () => {
    expect(personalMcpRoute(LOCAL, { tailnet: false })).toBe("computer");
    expect(personalMcpRoute(LOCAL, { tailnet: false, via: ENROLLED })).toBe("enrolled");
    const other: PersonalMcpVia = { path: "enrolled", hostId: `h_${"b".repeat(32)}` };
    expect(new Set([personalHostCheckKey("pr_ada", LOCAL), personalHostCheckKey("pr_ada", LOCAL, ENROLLED), personalHostCheckKey("pr_ada", LOCAL, other), personalHostCheckKey("pr_nimbus", LOCAL, ENROLLED)]).size).toBe(4);
  });
});
