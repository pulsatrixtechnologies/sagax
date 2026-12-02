// The pure half of the rule of where one person's own MCP server may live:
// which addresses a tailnet handed out, which names are its MagicDNS names,
// and the fact that one person's answer is never another person's.
// Every name here is an example, never a real host.
import { describe, expect, it } from "vitest";

import {
  isTailnetAddress,
  isTailnetHostname,
  personalHostCheckKey,
  TAILNET_V4,
  TAILNET_V6,
  TS_NET_SUFFIX,
  urlHost,
  urlOnTailnet,
} from "./personal-mcp-path.ts";

describe("the ranges a tailnet hands out", () => {
  it("keeps the published ranges, so the rule and Tailscale cannot drift", () => {
    expect(TAILNET_V4).toBe("100.64.0.0/10");
    expect(TAILNET_V6).toBe("fd7a:115c:a1e0::/48");
    expect(TS_NET_SUFFIX).toBe(".ts.net");
  });

  it("reads both ends of both ranges", () => {
    for (const address of ["100.64.0.0", "100.64.0.1", "100.127.255.255", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0:ffff:ffff:ffff:ffff:ffff"]) {
      expect(isTailnetAddress(address), address).toBe(true);
    }
  });

  it("refuses the ranges next door, and every other private one", () => {
    for (const address of ["100.63.255.255", "100.128.0.0", "10.0.0.5", "192.168.1.10", "172.16.0.1", "127.0.0.1", "::1", "169.254.169.254", "fd7a:115c:a1e1::1", "fd00::1", "2001:db8::1", "example.com", ""]) {
      expect(isTailnetAddress(address), address).toBe(false);
    }
  });

  // The answer comes from the one rule the phone transport uses, so a mapped
  // address of the tailnet range is a tailnet address here too: written the
  // other way it would fall through as a foreign private address and the
  // person would be told their own network is somebody else's.
  it("reads a mapped IPv4 address inside an IPv6 one", () => {
    expect(isTailnetAddress("::ffff:100.64.9.9")).toBe(true);
    expect(isTailnetAddress("::ffff:100.127.255.255")).toBe(true);
    expect(isTailnetAddress("::ffff:127.0.0.1")).toBe(false);
    expect(isTailnetAddress("::ffff:10.0.0.5")).toBe(false);
  });
});

describe("a MagicDNS name", () => {
  it("reads the names of a tailnet", () => {
    for (const name of ["workstation.example.ts.net", "mcp-1.example.ts.net", "a.ts.net", "Workstation.Example.TS.NET", "workstation.example.ts.net."]) {
      expect(isTailnetHostname(name), name).toBe(true);
    }
  });

  it("refuses the bare zone and a name that only sounds like one", () => {
    for (const name of ["ts.net", ".ts.net", "notats.net", "ts.net.example.com", "workstation.example.com", ""]) {
      expect(isTailnetHostname(name), name).toBe(false);
    }
  });
});

describe("the address a person saved", () => {
  it("reads its host, port and brackets aside", () => {
    expect(urlHost("http://workstation.example.ts.net:9001/mcp")).toBe("workstation.example.ts.net");
    expect(urlHost("https://[fd7a:115c:a1e0::5]:8443/mcp")).toBe("fd7a:115c:a1e0::5");
    expect(urlHost("https://Example.COM/MCP")).toBe("example.com");
    expect(urlHost("workstation.example.ts.net")).toBe("");
    expect(urlHost("")).toBe("");
  });

  it("says it lives on a tailnet from its text alone", () => {
    expect(urlOnTailnet("http://workstation.example.ts.net:9001/mcp")).toBe(true);
    expect(urlOnTailnet("https://workstation.example.ts.net/mcp")).toBe(true);
    expect(urlOnTailnet("http://100.64.9.9:9001/mcp")).toBe(true);
    expect(urlOnTailnet("http://[fd7a:115c:a1e0::9]/mcp")).toBe(true);
    expect(urlOnTailnet("https://mcp.example.com/mcp")).toBe(false);
    expect(urlOnTailnet("http://10.0.0.5:9001/mcp")).toBe(false);
    expect(urlOnTailnet("http://localhost:9001/mcp")).toBe(false);
  });
});

describe("one person's own answer", () => {
  const url = "http://workstation.example.ts.net:9001/mcp";

  it("is keyed by the person, so a shared cache cannot carry one person's network to another", () => {
    expect(personalHostCheckKey("pr_ada", url)).not.toBe(personalHostCheckKey("pr_nimbus", url));
    expect(personalHostCheckKey("pr_ada", url)).toBe(personalHostCheckKey("pr_ada", url));
    expect(personalHostCheckKey("PR_Ada ", url)).toBe(personalHostCheckKey("pr_ada", url));
  });

  it("keeps its own entry for an address with no person (a plugin's own server)", () => {
    expect(personalHostCheckKey(undefined, url)).toBe(personalHostCheckKey(null, url));
    expect(personalHostCheckKey(null, url)).not.toBe(personalHostCheckKey("pr_ada", url));
    // a person id and the separator never merge into one key
    expect(personalHostCheckKey("pr_ada", url)).not.toBe(personalHostCheckKey("pr_ad", `a${url}`));
  });
});
