import { describe, expect, it } from "vitest";

import { stdioMcpStartFailureNotice, stdioMcpWarmUnattended } from "./stdio-mcp-warm-unattended.ts";

describe("stdioMcpWarmUnattended (#6000)", () => {
  it("a room routine is unattended", () => {
    expect(stdioMcpWarmUnattended({ roomRoutine: true })).toBe(true);
  });

  it("a routine or webhook is unattended", () => {
    expect(stdioMcpWarmUnattended({ automationSource: "routine" })).toBe(true);
    expect(stdioMcpWarmUnattended({ automationSource: "webhook" })).toBe(true);
  });

  it("a bot-to-bot ask uses the short budget even when marked unattended", () => {
    expect(stdioMcpWarmUnattended({ unattended: true, peerAsk: { botId: "a", name: "A" } })).toBe(false);
  });

  it("a plain person turn is attended", () => {
    expect(stdioMcpWarmUnattended({})).toBe(false);
    expect(stdioMcpWarmUnattended({ unattended: true })).toBe(true);
  });
});

describe("stdioMcpStartFailureNotice (#6000)", () => {
  it("English only for an English person", () => {
    const notice = stdioMcpStartFailureNotice("notes", "exited", "en");
    expect(notice.name).toContain("notes");
    expect(notice.output).toContain("Could not start MCP server");
    expect(notice.output).toContain("Capabilities > Installed");
    expect(notice.output).not.toMatch(/Impossible|Capacités|Mes connexions/);
  });

  it("French only for a French person", () => {
    const notice = stdioMcpStartFailureNotice("notes", "exited", "fr-CA");
    expect(notice.name).toContain("notes");
    expect(notice.output).toContain("Impossible de démarrer");
    expect(notice.output).toContain("Capacités > Installés");
    expect(notice.output).not.toMatch(/Could not start|Capabilities > Installed/);
  });
});
