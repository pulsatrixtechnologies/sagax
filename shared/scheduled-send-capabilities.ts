// The inventory of the connectors that can send (lot 1 of the send-later
// plan): which paths a scheduled send could leave through today, and what
// each one still lacks before it can carry an approved draft at an approved
// time. Read from the code the app already has, never from a second list:
// the draft's own connector shape (shared/email-draft-send.ts), the send
// verbs (shared/outbound.ts), the engine connector kinds
// (shared/engine-connectors.ts) and Messages on the Mac (shared/imessage.ts).
//
// Pure: a table for review. Nothing sends, nothing stores.

import { type EmailConnector } from "./email-draft-send.ts";
import { connectorWriteKind } from "./engine-connectors.ts";
import { MESSAGES_MCP_SERVER, MESSAGES_SEND_MCP_NAME, messagesOnBotMac, type MessagesIdentity } from "./imessage.ts";
import { isMessageSendTool, isOutboundTool } from "./outbound.ts";

/** Bumped when an adapter's behaviour changes: a stored record names the
 * adapter version it was approved against. */
export const SCHEDULED_SEND_ADAPTER_VERSION = "1.0.0";

/** The adapter kinds an adapter exists for today: nothing, until lot 4
 * builds the adapters. The inventory never promises what the adapters do
 * not do yet, so `scheduled` is read from this set, never per row. */
export const SEND_ADAPTERS_READY: readonly SendAdapterKind[] = [];

/** The paths a send leaves through. One adapter per kind; a kind with no
 * adapter yet says so. */
export const SEND_ADAPTER_KINDS = ["server-mail", "connector-mail", "app-message", "device-message"] as const;
export type SendAdapterKind = (typeof SEND_ADAPTER_KINDS)[number];

/** What an adapter still cannot carry. Absent when it can. */
export interface AdapterLimits {
  /** Files ride along with the send. */
  attachments: boolean;
  /** Rich formatting rides along with the send. */
  formatting: boolean;
  /** A send that reached some recipients is kept separate on a retry. */
  partialSends: boolean;
  /** The provider suppresses a duplicate of the same send. */
  idempotency: boolean;
}

/** What a connector needs to be online for the send to leave. */
export interface AdapterNeed {
  /** A computer of the person must be running. */
  deviceOnline?: boolean;
}

export interface SendCapabilityRow {
  /** The connector as the app knows it, for the person to read. */
  label: string;
  kind: SendAdapterKind;
  /** Whether this connector sends at all. */
  sends: boolean;
  /** Whether a scheduled send can use it today: an adapter exists for its
   * kind (`SEND_ADAPTERS_READY`) and its contract is proven. */
  scheduled: boolean;
  /** The adapter version a scheduled send would be recorded against. */
  adapterVersion: string;
  /** What it still lacks, when `scheduled` is false. */
  why?: string;
  limits?: AdapterLimits;
  need?: AdapterNeed;
}

export interface DeviceHostReading {
  platform: string;
  identityKind: MessagesIdentity;
  bridgeAction?: boolean;
}

export type SendCapabilityInput =
  | { kind: "smtp"; label: string }
  | { kind: "bot"; label: string; id?: string }
  | { kind: "device"; label: string; device?: DeviceHostReading }
  | { tool: string };

const NO_ADAPTER = "no adapter yet: the send leaves through the bot's own turn, which cannot be held overnight";
const NOT_MAIL = "not a mail connector";

/** What one connector can carry today. */
export function connectorSendCapabilities(input: SendCapabilityInput): SendCapabilityRow {
  if ("tool" in input) return toolCapabilities(input.tool);
  if (input.kind === "smtp") {
    return {
      label: input.label,
      kind: "server-mail",
      sends: true,
      scheduled: SEND_ADAPTERS_READY.includes("server-mail"),
      adapterVersion: SCHEDULED_SEND_ADAPTER_VERSION,
      // the server's mailer passes text and addressing fields only
      limits: { attachments: false, formatting: false, partialSends: true, idempotency: false },
      ...(SEND_ADAPTERS_READY.includes("server-mail") ? {} : { why: NO_ADAPTER }),
    };
  }
  if (input.kind === "device") {
    const device = input.device ?? { platform: "linux", identityKind: "perspicax" };
    const allowed = messagesOnBotMac({ platform: device.platform, identityKind: device.identityKind, ...(device.bridgeAction !== undefined ? { bridgeAction: device.bridgeAction } : {}) });
    return {
      label: input.label,
      kind: "device-message",
      sends: allowed.ok,
      scheduled: SEND_ADAPTERS_READY.includes("device-message"),
      adapterVersion: SCHEDULED_SEND_ADAPTER_VERSION,
      ...(allowed.ok ? { need: { deviceOnline: true }, why: NO_ADAPTER } : { why: allowed.reason }),
    };
  }
  if (input.kind === "bot") {
    // the bot's own connector: a mail send through it, held by the bot's turn
    const tool = input.id ? `mcp__${input.id}__send_message` : "";
    const mail = !input.id || connectorWriteKind(tool) === "mail-send" || tool === MESSAGES_SEND_MCP_NAME;
    const kind: SendAdapterKind = tool === MESSAGES_SEND_MCP_NAME ? "device-message" : "connector-mail";
    return {
      label: input.label,
      kind,
      sends: mail,
      scheduled: mail && SEND_ADAPTERS_READY.includes(kind),
      adapterVersion: SCHEDULED_SEND_ADAPTER_VERSION,
      ...(mail ? (kind === "device-message" ? { need: { deviceOnline: true }, why: NO_ADAPTER } : { why: NO_ADAPTER }) : { why: NOT_MAIL }),
    };
  }
  // an unreachable kind above: the exhaustiveness case, read as a mail
  // connector that is not one
  return { label: (input as { label?: string }).label ?? "", kind: "connector-mail", sends: false, scheduled: false, adapterVersion: SCHEDULED_SEND_ADAPTER_VERSION, why: NOT_MAIL };
}

/** What one tool of a connector can carry: a mail send, a plain message
 * send of a connected app, or nothing. */
function toolCapabilities(tool: string): SendCapabilityRow {
  const write = connectorWriteKind(tool);
  const mail = write === "mail-send";
  // an engine connector's known outward action (a calendar invite) sends
  // something; a write the kinds do not name is not evidence of a send
  const sends = mail || write === "calendar-invite" || isOutboundTool(tool);
  const base = { label: tool, sends, adapterVersion: SCHEDULED_SEND_ADAPTER_VERSION, scheduled: false };
  if (mail) return { ...base, kind: "connector-mail", why: NO_ADAPTER };
  // a named write that is not a mail send: the reason names the write, so
  // `sends` never sits next to "this tool does not send"
  if (write === "calendar-invite") return { ...base, kind: "connector-mail", why: `${write}: ${NO_ADAPTER}` };
  if (isMessageSendTool(tool)) return { ...base, kind: "app-message", why: NO_ADAPTER };
  return { ...base, kind: "app-message", why: "this tool does not send" };
}

/** Every connector a bot or a person has that could send, one row each, in
 * a stable order: the server's mail, the person's device, then the engine
 * connectors, then the bot's own connectors. */
export function scheduledSendConnectorTable(input: {
  mcpServers?: readonly string[];
  connectorTools?: Record<string, unknown>;
  mail?: { kind: "smtp"; label: string };
  device?: DeviceHostReading;
  /** Engine connectors the engines bring, as tool names. */
  tools?: readonly string[];
}): SendCapabilityRow[] {
  const rows: SendCapabilityRow[] = [];
  if (input.mail) rows.push(connectorSendCapabilities({ kind: "smtp", label: input.mail.label }));
  if (input.device) rows.push(connectorSendCapabilities({ kind: "device", label: "Messages", device: input.device }));
  for (const tool of input.tools ?? []) {
    // an engine connector the engines bring, read through its send tool
    if (rows.some((row) => row.label === tool)) continue;
    rows.push(connectorSendCapabilities({ tool }));
  }
  for (const server of input.mcpServers ?? []) {
    // Messages on the Mac is already the device row above
    if (server.toLowerCase() === MESSAGES_MCP_SERVER && input.device) continue;
    rows.push(connectorSendCapabilities({ kind: "bot", id: server, label: server }));
  }
  for (const slug of Object.keys(input.connectorTools ?? {})) {
    rows.push(connectorSendCapabilities({ kind: "bot", id: slug, label: slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase() }));
  }
  return rows;
}

/** The connector shape the draft card already carries, read as a row. */
export function sendCapabilityOfConnector(connector: EmailConnector): SendCapabilityRow {
  return connector.kind === "smtp"
    ? connectorSendCapabilities({ kind: "smtp", label: connector.label })
    : connectorSendCapabilities({ kind: "bot", ...(connector.id ? { id: connector.id } : {}), label: connector.label });
}
