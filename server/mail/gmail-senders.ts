// The From address of an email draft on a bot's own Gmail server: only an
// address that account's send-as list marks verified may be the sender. The
// list is read from the same server that sends, so it is that account's.
// Gmail itself replaces an unknown From with the account's own address
// instead of refusing it, so the check happens here, before any card.
import { readBriefTool } from "../proactive/background-brief-apps.ts";
import { probeMcpServer, type McpProbeResult } from "../mcp/mcp-probe.ts";
import type { StoredMcpServer } from "../mcp/mcp-registry.ts";
import type { McpServerSpec } from "../contracts.ts";
import type { EmailConnector } from "../../shared/email-draft-send.ts";

const PROBE_MS = 8_000;
/** A send-as list carries each address's signature, often as HTML. */
const LIST_MAX_CHARS = 500_000;
const LIST_TOOL = /(^|_)(list_?send_?as(_?alias(es)?)?|send_?as_list)$/i;
const GMAIL = /gmail|google[-_ ]?mail/i;
/** A server named for another provider: not Gmail when nothing else says so. */
const OTHER_MAIL = /outlook|microsoft|m365|office365|exchange/i;

/** The addresses a Gmail send-as list allows as sender: the account's own,
 * and each alias Gmail reports as accepted. Null when the answer is not such
 * a list. */
export function verifiedSenders(text: string): string[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const record = (value ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(value) ? value : record.sendAs ?? record.send_as;
  if (!Array.isArray(rows)) return null;
  return rows.flatMap((row) => {
    const entry = (row ?? {}) as Record<string, unknown>;
    const address = entry.sendAsEmail ?? entry.send_as_email;
    const verified = entry.isPrimary === true || entry.is_primary === true || (entry.verificationStatus ?? entry.verification_status) === "accepted";
    return typeof address === "string" && verified ? [address.toLowerCase()] : [];
  });
}

export type SenderCheck =
  /** `from` set: send from it. Absent: this connector takes no sender. */
  | { from?: string }
  | { error: string; code: "sender_not_verified" | "sender_unchecked"; from: string; connector: string };

export interface SenderDeps {
  probe(server: McpServerSpec, name: string): Promise<McpProbeResult>;
  read(server: McpServerSpec, tool: string): Promise<string | null>;
}

const live: SenderDeps = {
  probe: (server, name) => probeMcpServer(server as StoredMcpServer, PROBE_MS, undefined, name),
  read: (server, tool) => readBriefTool(server, tool, undefined, LIST_MAX_CHARS),
};

/** Whether `from` may be the sender through this connector. A sender that
 * cannot be checked is refused: on a server with a send-as list tool, on a
 * Gmail-named one, and on any whose tools could not all be seen unless it is
 * named for another provider. Other mail keeps sending from its own address,
 * as before. */
export async function checkEmailSender(
  input: { connector: EmailConnector; from: string; servers: Record<string, McpServerSpec>; disabled: Record<string, string[]> },
  deps: SenderDeps = live,
): Promise<SenderCheck> {
  const { connector, from, servers, disabled } = input;
  if (connector.kind !== "bot" || !connector.id) return {};
  const server = servers[connector.id];
  const listed = server ? await deps.probe(server, connector.id).catch(() => null) : null;
  const off = new Set(disabled[connector.id] ?? []);
  const lists = listed?.ok ? listed.tools.filter((candidate) => LIST_TOOL.test(candidate.name)) : [];
  // a server that did not answer, or advertised more than the probe shows,
  // may still be a Gmail one
  const seenAll = listed?.ok === true && listed.total === undefined;
  if (!lists.length && !GMAIL.test(connector.id) && (seenAll || OTHER_MAIL.test(connector.id))) return {};
  const tool = lists.find((candidate) => !off.has(candidate.name))?.name;
  const text = server && tool ? await deps.read(server, tool).catch(() => null) : null;
  const allowed = text === null ? null : verifiedSenders(text);
  if (!allowed) {
    return { code: "sender_unchecked", from, connector: connector.label, error: `${connector.label} could not list this account's verified addresses, so ${from} cannot be used as the sender. Ask for a draft without a From line.` };
  }
  if (!allowed.includes(from.toLowerCase())) {
    return { code: "sender_not_verified", from, connector: connector.label, error: `${from} is not a verified sender address of this ${connector.label} account.` };
  }
  return { from };
}
