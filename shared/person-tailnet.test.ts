// The rules of #5795: which addresses belong to a person's tailnet, and what
// their bots may reach while their node is or is not connected. These are the
// rules the guard at add time and the guard at mount time both read, so a
// tailnet host cannot be allowed in one place and refused in the other.
import { describe, expect, it } from "vitest";

import {
  classifyPersonTailnetOutput,
  emptyPersonTailnetView,
  explainPersonTailnetFailure,
  isTailnetAddress,
  isTailnetHost,
  personTailnetRefusal,
  tailnetCredentialHint,
  tailnetHostOf,
} from "./person-tailnet.ts";

describe("tailnet addresses", () => {
  it("reads the two ranges Tailscale hands its nodes", () => {
    for (const address of ["100.64.0.1", "100.64.5.9", "100.127.255.254", "100.100.100.100"]) {
      expect(isTailnetAddress(address)).toBe(true);
    }
    for (const address of ["fd7a:115c:a1e0:1:2:3:4:5", "FD7A:115C:A1E0::1", "fd7a:115c:a1e0::"]) {
      expect(isTailnetAddress(address)).toBe(true);
    }
  });

  it("keeps every other private and public range out", () => {
    // 100.128/9 is the next block over, and the office LANs, loopback and the
    // internet are not a tailnet: the private-address guard stays for them.
    for (const address of ["100.128.0.1", "100.63.255.255", "10.0.0.5", "192.168.4.20", "172.16.0.1", "127.0.0.1", "169.254.1.1", "8.8.8.8", "157.166.226.25"]) {
      expect(isTailnetAddress(address)).toBe(false);
    }
    for (const address of ["fd7a:115c:a1e1::1", "fd00::1", "fe80::1", "::1", "2606:4700:4700::1111"]) {
      expect(isTailnetAddress(address)).toBe(false);
    }
  });

  it("refuses a malformed address rather than guessing", () => {
    for (const address of ["100.64", "100.64.0.0/10", "999.1.1.1", "fd7a:115c:a1e0", "not an address", ""]) {
      expect(isTailnetAddress(address)).toBe(false);
    }
  });
});

describe("tailnet hosts", () => {
  it("takes a MagicDNS name as its own", () => {
    for (const host of ["study-nas.tail12345.ts.net", "plex.tailabc.ts.net.", "STUDY-NAS.TailX.TS.NET"]) {
      expect(isTailnetHost(host)).toBe(true);
    }
    // a bare suffix, or a name that only contains it, is not a tailnet host
    for (const host of ["ts.net", ".ts.net", "example.com", "tailscale.com", "myts.net", ""]) {
      expect(isTailnetHost(host)).toBe(false);
    }
  });

  it("takes an address the same way, brackets and all", () => {
    expect(isTailnetHost("100.64.9.9")).toBe(true);
    expect(isTailnetHost("[fd7a:115c:a1e0::12]")).toBe(true);
    expect(isTailnetHost("10.4.4.4")).toBe(false);
    expect(isTailnetHost("mcp.example.com")).toBe(false);
  });

  it("names the tailnet host of a URL, and nothing for the rest", () => {
    expect(tailnetHostOf("http://study-nas.tailx.ts.net:8301/mcp")).toBe("study-nas.tailx.ts.net");
    expect(tailnetHostOf("https://100.64.9.9:8443/sse")).toBe("100.64.9.9");
    expect(tailnetHostOf("https://mcp.example.com/mcp")).toBeNull();
    expect(tailnetHostOf("not a url")).toBeNull();
  });
});

describe("what a person's bots may reach", () => {
  it("sends a tailnet address through their own node, and only theirs", () => {
    // No node: the server has no way in, and another person's node is never
    // this one's (isolation between persons).
    expect(personTailnetRefusal("http://study-nas.tailx.ts.net:8301/mcp", false))
      .toMatch(/connect your tailnet/i);
    expect(personTailnetRefusal("http://study-nas.tailx.ts.net:8301/mcp", true)).toBeNull();
    expect(personTailnetRefusal("http://100.64.9.9:8301/mcp", true)).toBeNull();
  });

  it("says nothing about an address that is not on a tailnet", () => {
    // The private-address guard is what answers for the office LANs, the
    // loopback and the public internet, exactly as before.
    for (const url of ["http://10.0.0.5:8080/mcp", "http://127.0.0.1:3000/mcp", "https://mcp.example.com/mcp", "https://100.128.0.1/mcp"]) {
      expect(personTailnetRefusal(url, false)).toBeNull();
      expect(personTailnetRefusal(url, true)).toBeNull();
    }
  });

  it("never puts a credential in what a person reads", () => {
    expect(tailnetCredentialHint("tskey-auth-abc123XYZ9")).toBe("XYZ9");
    expect(tailnetCredentialHint("abc")).toBe("saved");
    const view = emptyPersonTailnetView();
    expect(JSON.stringify(view)).not.toContain("tskey");
    expect(view.proxied).toBe(false);
  });

  it("reads Tailscale's words into a closed set of reasons", () => {
    expect(classifyPersonTailnetOutput("invalid auth key")).toBe("bad-key");
    expect(classifyPersonTailnetOutput("auth key expired")).toBe("bad-key");
    expect(classifyPersonTailnetOutput("device tagged with tag:sagax is not permitted by the acl")).toBe("needs-approval");
    expect(classifyPersonTailnetOutput("failed to connect to local tailscaled")).toBe("not-running");
    expect(classifyPersonTailnetOutput("something nobody predicted tskey-auth-SECRETVALUE")).toBe("unknown");
    // The reason never carries the line it came from, so a key cannot ride out.
    for (const reason of ["bad-key", "needs-approval", "not-running", "no-tailnet", "unknown"] as const) {
      expect(explainPersonTailnetFailure(reason)).not.toContain("SECRETVALUE");
      expect(explainPersonTailnetFailure(reason).length).toBeGreaterThan(20);
    }
    expect(explainPersonTailnetFailure("not-installed")).toMatch(/not installed/i);
  });
});
