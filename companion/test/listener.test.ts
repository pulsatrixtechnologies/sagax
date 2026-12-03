import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";

import { searchPath, tailscaleCandidates } from "../src/listener.ts";

describe("tailscaleCandidates", () => {
  it("includes the standard Windows install locations", () => {
    const candidates = tailscaleCandidates();
    expect(candidates).toContain("C:\\Program Files\\Tailscale\\tailscale.exe");
    expect(candidates).toContain("C:\\Program Files (x86)\\Tailscale\\tailscale.exe");
  });

  it("keeps absolute CLI candidates in lookup order with bare PATH last, never the macOS app", () => {
    expect(tailscaleCandidates()).toEqual([
      "/opt/homebrew/bin/tailscale",
      "/usr/local/bin/tailscale",
      "/usr/bin/tailscale",
      "/run/current-system/sw/bin/tailscale",
      "C:\\Program Files\\Tailscale\\tailscale.exe",
      "C:\\Program Files (x86)\\Tailscale\\tailscale.exe",
      "tailscale",
    ]);
    expect(tailscaleCandidates().join("\n")).not.toMatch(/Tailscale\.app/);
  });
});

describe("searchPath", () => {
  it("joins PATH with fallback directories using the platform delimiter", () => {
    const before = process.env.PATH;
    process.env.PATH = "/my/bin";
    try {
      const result = searchPath();
      expect(result).toBe(
        ["/my/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter),
      );
      expect(result).toContain(delimiter);
    } finally {
      if (before === undefined) {
        delete process.env.PATH;
      } else {
        process.env.PATH = before;
      }
    }
  });
});
