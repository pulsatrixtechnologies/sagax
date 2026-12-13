import { describe, expect, it } from "vitest";
import { importedHostComputerPatch } from "./bot-zip-computer-order.ts";

describe("importedHostComputerPatch", () => {
  it("keeps a member's desk choice and drops the admin computer fields", () => {
    const member = importedHostComputerPatch({
      asMember: true,
      hostSettings: {
        cloudBackend: "vps",
        autoStartVps: true,
        keepDesktopRunning: true,
        cwd: "/tmp/admin",
        browserProfile: "work",
        mcpServers: ["notes"],
      },
    });
    expect(member).toEqual({
      browserProfile: undefined,
      cwd: undefined,
      mcpServers: [],
      keepDesktopRunning: true,
    });
    expect(importedHostComputerPatch({ asMember: true, hostSettings: {} })).toEqual({
      browserProfile: undefined,
      cwd: undefined,
      mcpServers: [],
    });
  });

  it("copies an admin's cloud start, desk, folder, and servers, and skips what this server cannot use", () => {
    expect(importedHostComputerPatch({
      asMember: false,
      hostSettings: {
        cloudBackend: "vps",
        autoStartVps: false,
        keepDesktopRunning: false,
        cwd: "/work",
        browserProfile: "work",
        mcpServers: ["notes"],
      },
      cwdUsable: (path) => path === "/work",
      browserProfileExists: (id) => id === "work",
    })).toEqual({
      cloudBackend: "vps",
      autoStartVps: false,
      keepDesktopRunning: false,
      cwd: "/work",
      browserProfile: "work",
      mcpServers: ["notes"],
    });
    expect(importedHostComputerPatch({
      asMember: false,
      hostSettings: { cwd: "/missing", browserProfile: "gone" },
      cwdUsable: () => false,
      browserProfileExists: () => false,
    })).toEqual({});
  });
});
