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
  it("English only for an English person, with structured status and tail", () => {
    const notice = stdioMcpStartFailureNotice("notes", { status: "exit code 127", tail: "command not found: demo-bin" }, "en");
    expect(notice.name).toContain("notes");
    expect(notice.output).toContain("Could not start MCP server");
    expect(notice.output).toContain("(exit code 127)");
    expect(notice.output).toContain("Last error output:");
    expect(notice.output).toContain("command not found: demo-bin");
    expect(notice.output).toContain("Capabilities > Installed");
    expect(notice.output).not.toMatch(/Impossible|Capacités|Mes connexions|Dernières/);
    expect(notice.output).not.toMatch(/\.\./);
  });

  it("uses French notice copy around the technical exit status", () => {
    const notice = stdioMcpStartFailureNotice("notes", { status: "exit code 127", tail: "command not found: demo-bin" }, "fr-CA");
    expect(notice.name).toContain("notes");
    expect(notice.output).toContain("Impossible de démarrer le serveur MCP « notes » dans ton environnement serveur (exit code 127).");
    expect(notice.output).toContain("(exit code 127)");
    expect(notice.output).toContain("Dernières lignes d'erreur :");
    expect(notice.output).toContain("Capacités > Installés");
    expect(notice.output).not.toMatch(/Could not start|Capabilities > Installed|Last error output/);
    expect(notice.output).not.toMatch(/\.\./);
  });

  it("a room notice can keep status only", () => {
    const notice = stdioMcpStartFailureNotice("notes", { status: "exit code 127" }, "fr-CA");
    expect(notice.output).toContain("(exit code 127)");
    expect(notice.output).not.toContain("Dernières lignes");
  });
});
