import { describe, expect, it } from "vitest";

import {
  SCHEDULED_SEND_ADAPTER_VERSION,
  connectorSendCapabilities,
  scheduledSendConnectorTable,
  SEND_ADAPTER_KINDS,
} from "./scheduled-send-capabilities.ts";

describe("the send adapter inventory", () => {
  it("names one adapter kind per path a send leaves through", () => {
    expect(SEND_ADAPTER_KINDS).toEqual(["server-mail", "connector-mail", "app-message", "device-message"]);
    expect(SCHEDULED_SEND_ADAPTER_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("reads the server's own mail as a scheduled send can use it", () => {
    const row = connectorSendCapabilities({ kind: "smtp", label: "Server mail" });
    expect(row).toMatchObject({ kind: "server-mail", sends: true, scheduled: true });
    expect(row.limits?.attachments).toBe(false);
    expect(row.limits?.formatting).toBe(false);
    expect(row.limits?.partialSends).toBe(true);
  });

  it("reads a bot's mail connector as a send the bot must execute", () => {
    const row = connectorSendCapabilities({ kind: "bot", id: "outlook", label: "Outlook" });
    expect(row).toMatchObject({ kind: "connector-mail", sends: true, scheduled: false });
    expect(row.why).toContain("bot");
  });

  it("refuses anything that is not a mail connector", () => {
    expect(connectorSendCapabilities({ kind: "fax", label: "Fax" } as never).sends).toBe(false);
    expect(connectorSendCapabilities({ kind: "bot", id: "calendar", label: "Calendar" }).sends).toBe(false);
  });

  it("reads an engine connector's send tool as a mail send it can carry", () => {
    const tool = connectorSendCapabilities({ tool: "mcp__claude_ai_Microsoft_365__send_email" });
    expect(tool).toMatchObject({ sends: true, kind: "connector-mail" });
    const other = connectorSendCapabilities({ tool: "mcp__claude_ai_Microsoft_365__list_mail_folders" });
    expect(other.sends).toBe(false);
  });

  it("reads a plain message send of a connected app as an app message", () => {
    const tool = connectorSendCapabilities({ tool: "SLACK_POST_MESSAGE" });
    expect(tool).toMatchObject({ sends: true, kind: "app-message", scheduled: false });
  });

  it("reads Messages on the Mac as a device-bound send", () => {
    const row = connectorSendCapabilities({ kind: "device", label: "Messages", device: { platform: "darwin", identityKind: "solo" } });
    expect(row).toMatchObject({ kind: "device-message", sends: true });
    expect(row.need?.deviceOnline).toBe(true);
    const onServer = connectorSendCapabilities({ kind: "device", label: "Messages", device: { platform: "linux", identityKind: "perspicax" } });
    expect(onServer.sends).toBe(false);
  });

  it("lists an engine connector once, read as the mail send it is", () => {
    const table = scheduledSendConnectorTable({
      tools: ["mcp__claude_ai_Microsoft_365__send_email", "mcp__claude_ai_Google_Calendar__create_event"],
    });
    expect(table.map((row) => `${row.kind}:${row.sends}:${row.why ?? ""}`)).toEqual([
      "connector-mail:true:no adapter yet: the send leaves through the bot's own turn, which cannot be held overnight",
      "app-message:true:this tool does not send",
    ]);
  });

  it("lists one row per connector of a bot, in a stable order", () => {
    const table = scheduledSendConnectorTable({
      tools: ["mcp__claude_ai_Outlook__send_email"],
      mcpServers: ["messages", "microsoft_365"],
      connectorTools: { gmail: {} },
      mail: { kind: "smtp", label: "Server mail" },
      device: { platform: "darwin", identityKind: "solo" },
    });
    expect(table.map((row) => `${row.kind}:${row.label}`)).toEqual([
      "server-mail:Server mail",
      "device-message:Messages",
      "connector-mail:mcp__claude_ai_Outlook__send_email",
      "connector-mail:microsoft_365",
      "connector-mail:Gmail",
    ]);
    expect(table.every((row) => row.adapterVersion === SCHEDULED_SEND_ADAPTER_VERSION)).toBe(true);
  });

  it("says for each row whether a scheduled send can use it today", () => {
    const table = scheduledSendConnectorTable({
      mcpServers: ["microsoft_365"],
      connectorTools: { gmail: {} },
      mail: { kind: "smtp", label: "Server mail" },
      device: { platform: "darwin", identityKind: "solo" },
    });
    const byKind = new Map(table.map((row) => [row.kind, row]));
    expect(byKind.get("server-mail")?.scheduled).toBe(true);
    expect(byKind.get("connector-mail")?.scheduled).toBe(false);
    expect(byKind.get("device-message")?.scheduled).toBe(false);
    // the inventory never promises what the adapters do not do yet
    expect(table.filter((row) => row.scheduled)).toHaveLength(1);
  });
});
