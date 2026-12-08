import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { isSessionId, isSessionText } from "../../electron/agent-sessions/operation-rules.mjs";
import { requestSessionChannel } from "../../electron/agent-sessions/channel.mjs";
import type { SharedComputers } from "../computer/shared-computers.ts";
import { DESKTOP_BRIDGE_MESSAGES, type DesktopBridges } from "../desktop/desktop-bridge.ts";
import { deviceAskContext } from "../desktop/desktop-model-grant.ts";
import { redactSecretsInText } from "../redact.ts";
import type { HeldDecision, HeldRequestInput } from "../harness/held-requests.ts";
import type { InternalCapabilityView, InternalRouteHandler } from "./internal-route.ts";
import { PASS } from "./table.ts";

type Endpoint = { port: number; token: string };
type Operation = { kind: "list" } | { kind: "send"; actor: string; session: string; message: string } | { kind: "read"; actor: string; messageId: string };
type Computer = { id: string; name: string; operate: (args: Operation) => Promise<unknown> };
type Session = { id: string; name: string; folder: string; engine: string; lastActivity: number };

export function receiveAgentSessionEndpoint(port: { on(event: "message", listener: (event: { data?: object }) => void): void } | undefined) {
  let endpoint: Endpoint | null = null;
  port?.on("message", ({ data }) => {
    const message = data as { type?: string; endpoint?: Endpoint } | undefined;
    if (message?.type !== "sagax:agent-sessions") return;
    const value = message.endpoint;
    endpoint = value && Number.isInteger(value.port) && value.port > 0 && value.port <= 65535 && /^[a-f0-9]{64}$/.test(value.token)
      ? { port: value.port, token: value.token } : null;
  });
  return () => endpoint;
}

type Dependencies = {
  bridges: DesktopBridges;
  shared?: (capability: InternalCapabilityView) => { bridge: SharedComputers; person: string | null } | null;
  person: (capability: InternalCapabilityView) => string | undefined;
  local: (person: string) => Endpoint | null;
  active: (capability: InternalCapabilityView) => boolean;
  hold: (input: Pick<HeldRequestInput, "threadId" | "mcpTool" | "summary" | "input" | "asEngine">) => { decision: Promise<HeldDecision> } | undefined;
};

function personComputers(deps: Dependencies, capability: InternalCapabilityView, person: string): { computers: Computer[]; refused: boolean } {
  const endpoint = deps.local(person);
  const active = () => deps.active(capability);
  const { botId, threadId } = capability;
  const capable = new Set(deps.bridges.status(person).filter(row => row.capabilities.agentSessions).map(row => row.id));
  const desks = deps.bridges.devices(person);
  const online = desks.filter(device => device.online && device.desktopId && capable.has(device.desktopId));
  // Never refuses when every connected computer that offers sessions is Never.
  // No computer connected stays an empty list. Ask is not skipped by the
  // in-process channel or by a lent computer (M-20261207-080).
  const refused = online.length > 0 && online.every(device => device.access === "never");
  const askWithoutAlways = online.some(device => device.access === "ask") && !online.some(device => device.access === "always");
  const computers = desks.flatMap(device => {
    const desktopId = device.desktopId;
    if (!desktopId || !device.online || device.access === "never" || !capable.has(desktopId)) return [];
    const id = createHash("sha256").update(device.key).digest("hex").slice(0, 32);
    const context = deviceAskContext({ botId, threadId }, person);
    return [{ id, name: device.name, operate: (args: Operation) => deps.bridges.request(person, {
      action: "agent_sessions", arguments: { ...args },
    }, active, undefined, desktopId, context) }];
  });
  const shared = deps.shared?.(capability);
  if (shared?.person) {
    for (const device of shared.bridge.list(shared.person)) {
      const matching = desks.find(desktop => desktop.key === device.name.trim().toLowerCase());
      if (!device.agentSessions || matching?.access === "never" || matching?.access === "ask" || (matching?.online && matching.desktopId && capable.has(matching.desktopId))) continue;
      computers.push({ id: device.id, name: device.name, operate: (args) => shared.bridge.request({
        action: "agent_sessions", computer_id: device.id, arguments: { ...args },
      }, shared.person, active) });
    }
  }
  if (endpoint && !refused && !askWithoutAlways) computers.unshift({ id: "this-computer", name: hostname(), operate: (args) => requestSessionChannel(endpoint, "app", args) });
  return { computers, refused };
}

const safeLabel = (value: string) => redactSecretsInText(value.slice(0, 120));

function listedSessions(result: unknown, computer: Computer) {
  const rows = (result as { sessions?: unknown } | null)?.sessions;
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 100).flatMap((row: Partial<Session> | null) => {
    if (!row || !isSessionId(row.id) || typeof row.name !== "string" || typeof row.folder !== "string" ||
      typeof row.engine !== "string" || !Number.isFinite(row.lastActivity)) return [];
    return [{ id: row.id, name: safeLabel(row.name), folder: safeLabel(row.folder), engine: safeLabel(row.engine),
      lastActivity: row.lastActivity, computer: safeLabel(computer.name), computerId: computer.id }];
  });
}

async function listComputers(computers: Computer[]) {
  const results = await Promise.allSettled(computers.map(async computer => listedSessions(await computer.operate({ kind: "list" }), computer)));
  return {
    sessions: results.flatMap(row => row.status === "fulfilled" ? row.value : []),
    unavailable: results.flatMap((row, index) => row.status === "rejected" ? [safeLabel(computers[index].name)] : []),
  };
}

function operationFor(kind: string, body: Record<string, unknown>, actor: string): Operation | null {
  if (kind === "send" && isSessionId(body.sessionId) && isSessionText(body.message)) {
    return { kind: "send", actor, session: body.sessionId as string, message: redactSecretsInText(body.message as string) };
  }
  if (kind === "read" && isSessionId(body.messageId)) {
    return { kind: "read", actor, messageId: body.messageId as string };
  }
  return null;
}

function safeAnswer(raw: unknown) {
  const result = raw as { status?: unknown; messageId?: unknown; reply?: unknown } | null;
  if (result?.status === "queued" && isSessionId(result.messageId)) return { status: "queued", messageId: result.messageId };
  if (result?.status === "queued" || result?.status === "delivered") return { status: result.status };
  if (result?.status === "replied" && typeof result.reply === "string") return { status: "replied", reply: redactSecretsInText(result.reply.slice(0, 4000)) };
  throw new Error("The computer did not return a coding session result.");
}

const ROUTE = /^\/api\/internal\/agent-sessions\/(list|send|read)$/;

export function createAgentSessionRoutes(deps: Dependencies): InternalRouteHandler {
  return async ({ path, method, capability, res, json, readBody }) => {
    if (method !== "POST") return PASS;
    const kind = ROUTE.exec(path)?.[1];
    if (!kind) return PASS;
    const body = await readBody();
    const person = deps.person(capability);
    if (!person || !deps.active(capability)) return json(res, 403, { error: "Only this person's own bots can use their coding sessions." });
    const { computers, refused } = personComputers(deps, capability, person);
    if (refused && computers.length === 0) return json(res, 403, { error: DESKTOP_BRIDGE_MESSAGES.never });
    if (kind === "list") return json(res, 200, await listComputers(computers));
    const computer = computers.find(device => device.id === body.computerId);
    const args = operationFor(kind, body, JSON.stringify([person, capability.botId]));
    if (!computer || !args) return json(res, 400, { error: "Choose an available computer and a valid coding session or message ID." });
    if (args.kind === "send") {
      const hold = deps.hold({
        threadId: capability.threadId,
        mcpTool: "agents__send_to_coding_session",
        summary: `Send a message to a coding session on ${safeLabel(computer.name)}`,
        input: JSON.stringify({ sessionId: args.session, message: args.message }),
        asEngine: true,
      });
      const decision = await hold?.decision;
      if (decision?.behavior !== "allow" || !deps.active(capability) || deps.person(capability) !== person) {
        return json(res, 403, { error: "Sagax did not approve this coding session message." });
      }
    }
    try {
      return json(res, 200, safeAnswer(await computer.operate(args)));
    } catch {
      return json(res, 409, { error: "The coding session or message is unavailable to this bot on that computer." });
    }
  };
}
