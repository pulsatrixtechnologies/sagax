// Turns a permission ask (tool id + arguments) into words a person reads:
// "consulter l'horaire dans Acme Desk · amartin, 2 oct. au 3 oct."
// with a risk level. The raw tool id and JSON stay available for the
// card's collapsed technical details; nothing here decides anything.
//
// One generator for every place an approval is shown: the web and desktop
// card word it in the person's language (src/lib/approval-describe.ts
// passes the app's catalog), and the server words the card's plain fields
// and the push notification with the English below (the server has no
// i18n; the phones read those fields). APPROVAL_EN mirrors
// src/locales/en.json exactly; a test holds them together.

import { connectorWriteKind, type ConnectorWriteKind } from "./engine-connectors.ts";
import { GROK_CLOUD_CONNECTORS, grokGatewayToolConnector, parseGrokGatewayToolId } from "./grok-cloud-connectors.ts";

export type ApprovalTranslate = (key: string, vars?: Record<string, string | number>) => string;
export interface ApprovalWords {
  t: ApprovalTranslate;
  /** BCP 47 tag for dates and quotes */
  locale: string;
}

export const APPROVAL_EN: Readonly<Record<string, string>> = Object.freeze({
  "approval.answer.allow": "approve a request from {bot}",
  "approval.answer.always": "approve a request from {bot} and always allow it from now on",
  "approval.answer.deny": "deny a request from {bot}",
  "approval.answer.alwaysDeny": "deny a request from {bot} and always deny it from now on",
  "approval.answer.reply": "answer a question from {bot}",
  "approval.answer.cancel": "stop what {bot} is doing",
  "approval.answer.confidential": "A request in a confidential conversation. Open that conversation to read it.",
  "approval.sent.bot": "say this to {bot} in your name",
  "approval.sent.room": "say this in {room} in your name",
  "approval.sent.goal": "start this goal in {room} in your name",
  "approval.act.routine.create": "create the routine “{name}”",
  "approval.act.routine.update": "change the routine “{name}”",
  "approval.act.routine.delete": "delete the routine “{name}”",
  "approval.act.routine.run": "run the routine “{name}” now",
  "approval.act.other": "do this in your name: {what}",
  "approval.answer.unclear": "A text or a call asks to answer an approval, but it is not clear which one. Nothing was approved or denied: answer it yourself in the app.",
  "approval.card.allowTo": "Allow {name} to {action}?",
  "question.card.title": "Your bot has a question",
  "question.card.declinedByClient": "The person declined to answer this question from their AI client. Do not go ahead with what it asked; continue without it, or say what you need.",
  "routine.investigation.unavailable": "I couldn’t investigate {routine}",
  "routine.investigation.started": "I’m investigating again.",
  "routine.investigation.retry": "Retry the investigation",
  "routine.investigation.recovered": "I reran the routine and confirmed it works.",
  "routine.problemCard.title": "{routine} needs a fix",
  "routine.problemCard.problem": "{routine} ended with problems on its last {count} runs.",
  "routine.problemCard.problemOnce": "{routine} ended with problems on its last run.",
  "routine.problemCard.paused": "{routine} paused itself after {count} failed runs in a row.",
  "routine.problemCard.check": "Run a check",
  "routine.problemCard.checkDetail": "Run the routine once now to see if it works again",
  "routine.problemCard.pause": "Pause the routine",
  "routine.problemCard.pauseDetail": "Stop its runs until you turn it back on",
  "routine.problemCard.open": "Open the routine",
  "routine.problemCard.openDetail": "Show its settings and its last runs",
  "routine.problemCard.savedResultGone": "The routine could not read a saved result: it was no longer available.",
  "routine.problemCard.checkStarted": "Check started: the routine runs once now. This card says how it went.",
  "routine.problemCard.checkRunning": "A run of the routine is already going: this card says how it went.",
  "routine.problemCard.checkClean": "Check done: the routine worked. The problem is cleared.",
  "routine.problemCard.checkStill": "Check done: the same problem came back. Its last run says what went wrong.",
  "routine.problemCard.checkStopped": "The check did not finish: its run was stopped before the end.",
  "routine.problemCard.pausedNow": "Routine paused. Turn it back on from its page.",
  "routine.problemCard.opened": "The routine's page is open.",
  "routine.problemCard.alreadyFixed": "Nothing left to do: the routine worked since this card was raised.",
  "routine.problemCard.gone": "This routine no longer exists.",
  "routine.problemCard.openWhere": "Its page is in Routines: {routine}.",
  "product.fixCard.title": "{product} needs a fix",
  "product.fixCard.failing": "{product} stopped working for you.",
  "product.fixCard.voiceTitle": "Your phone line needs a fix",
  "product.fixCard.voiceFailing": "Calls to your phone line {number} do not get the voice.",
  "product.fixCard.voiceCredits": "Calls to your phone line {number} do not get the voice: its voice account is out of credits.",
  "product.fixCard.check": "Check it now",
  "product.fixCard.checkDetail": "Read from it once to see if it works again",
  "product.fixCard.checkLine": "Check the line",
  "product.fixCard.checkLineDetail": "Read the line's state again to see if it works",
  "product.fixCard.explain": "Explain the fix",
  "product.fixCard.explainDetail": "Say what failed and what to change to fix it",
  "routine.cheapPath.title": "{routine} could run without waking its bot",
  "routine.cheapPath.question": "{routine} ran {count} times in a row with nothing for you, and each run began by reading {tool}.",
  "routine.cheapPath.precheckLine": "That read can become its check \"Only when something changes\": the server makes it on the same schedule without the bot, and the bot starts only when the result changes.",
  "routine.cheapPath.productLine": "Or the routine can start only when the product says that data changed, with no run on a clock.",
  "routine.cheapPath.precheck": "Run only when it changes",
  "routine.cheapPath.precheckDetail": "Same schedule; the bot works only when the read changes",
  "routine.cheapPath.product": "Start on a product change",
  "routine.cheapPath.productDetail": "No runs on a clock; the product tells when it changed",
  "routine.cheapPath.keep": "Keep it as it is",
  "routine.cheapPath.keepDetail": "Nothing changes, and this is not asked again",
  "routine.cheapPath.readLine": "The read, as the run showed it: {read}",
  "approval.card.allowToUnnamed": "Allow this bot to {action}?",
  "approval.connector.calendarCancel": "cancel a calendar event",
  "approval.connector.calendarInvite": "send a calendar invitation",
  "approval.connector.calendarRespond": "answer a calendar invitation",
  "approval.connector.filesWrite": "write to {store}",
  "approval.connector.mailAutoReply": "turn on an automatic reply",
  "approval.connector.mailSend": "send an email",
  "approval.connector.teamsChat": "start a Teams chat",
  "approval.connector.teamsPost": "post a message in Teams",
  "approval.line.destructive": "Deletes data.",
  "approval.line.destructiveIn": "Deletes data in {product}.",
  "approval.line.execute": "Runs an action.",
  "approval.line.executeIn": "Runs an action in {product}.",
  "approval.line.other": "Uses a tool.",
  "approval.line.otherIn": "Uses {product}.",
  "approval.line.read": "Only reads data. Nothing changes.",
  "approval.line.readIn": "Only reads data in {product}. Nothing changes.",
  "approval.line.write": "Makes changes.",
  "approval.line.writeIn": "Makes changes in {product}.",
  "approval.resource.activities": "activities",
  "approval.resource.activities.one": "an activity",
  "approval.resource.agreements": "agreements",
  "approval.resource.agreements.one": "an agreement",
  "approval.resource.alerts": "alerts",
  "approval.resource.alerts.one": "an alert",
  "approval.resource.calendar": "the calendar",
  "approval.resource.calendar.one": "an event",
  "approval.resource.companies": "companies",
  "approval.resource.companies.one": "a company",
  "approval.resource.configurations": "configurations",
  "approval.resource.configurations.one": "a configuration",
  "approval.resource.contacts": "contacts",
  "approval.resource.contacts.one": "a contact",
  "approval.resource.devices": "devices",
  "approval.resource.devices.one": "a device",
  "approval.resource.files": "files",
  "approval.resource.files.one": "a file",
  "approval.resource.invoices": "invoices",
  "approval.resource.invoices.one": "an invoice",
  "approval.resource.members": "members",
  "approval.resource.members.one": "a member",
  "approval.resource.messages": "messages",
  "approval.resource.messages.one": "a message",
  "approval.resource.notes": "notes",
  "approval.resource.notes.one": "a note",
  "approval.resource.opportunities": "opportunities",
  "approval.resource.opportunities.one": "an opportunity",
  "approval.resource.other": "{name}",
  "approval.resource.projects": "projects",
  "approval.resource.projects.one": "a project",
  "approval.resource.schedule": "the schedule",
  "approval.resource.schedule.one": "a schedule entry",
  "approval.resource.tickets": "tickets",
  "approval.resource.tickets.one": "a ticket",
  "approval.resource.timeEntries": "time entries",
  "approval.resource.timeEntries.one": "a time entry",
  "approval.resource.timesheets": "timesheets",
  "approval.resource.timesheets.one": "a timesheet",
  "approval.risk.destructive": "Destructive",
  "approval.risk.execute": "Runs an action",
  "approval.risk.read": "Read-only",
  "approval.risk.write": "Makes changes",
  "approval.rule.askBot": "Ask {target} for help",
  "approval.rule.delegateBot": "Hand work to {target}",
  "approval.rule.postToRoom": "Post in {target}",
  "approval.rule.tool": "{action}, with any details",
  "approval.summary.dateRange": "{from} to {to}",
  "approval.summary.more": "{who} and {count} more",
  "approval.summary.to": "to {who}",
  "approval.confined.title": "Your yes is needed",
  "approval.confined.memory": "While it handled an email, a phone message or an event it received, {name} asks to write this in its memory: “{text}”",
  "approval.confined.groupMemory": "While it handled an email, a phone message or an event it received, {name} asks to write this in the group's memory: “{text}”",
  "approval.confined.rules": "While it handled an email, a phone message or an event it received, {name} asks to change its rules: “{text}”",
  "approval.confined.docs": "While it handled an email, a phone message or an event it received, {name} asks to change its documents: “{text}”",
  "approval.confined.threadTitle": "While it handled an email, a phone message or an event it received, {name} asks to rename this conversation: “{text}”",
  "approval.confined.service": "While it handled an email, a phone message or an event it received, {name} asks to install a service for your bots: “{text}”",
  "approval.confined.personMessage": "While it handled an email, a phone message or an event it received, {name} asks to write this to a person of your organization: “{text}”",
  "approval.confined.pageSource": "While it handled an email, a phone message or an event it received, {name} asks to set what a page refreshes itself with: “{text}”",
  "approval.confined.pageDelete": "While it handled an email, a phone message or an event it received, {name} asks to delete this page: “{text}”",
  "approval.rule.confined": "{action}: this exact request only, asked while the bot handles an email",
  "approval.rule.event": "{action}: this exact request only, asked while the bot handles an event of the same kind",
  "approval.rule.heard": "{action}: this exact request only, asked about the same meeting or conversation",
  "approval.heard.noEngine": "The summary could not be written: someone from outside your organization may have spoken, and this bot's engine can't ask you before each action. Use Claude or Codex for this bot.",
  "approval.heard.failed": "The summary could not be written: {error}",
  "approval.heard.transcript": "Meeting transcript",
  "approval.rule.mailTool": "{action}: every request of this tool that comes by email",
  "approval.tool.writeMemory": "write in its memory",
  "approval.tool.changeRules": "change its rules",
  "approval.tool.changeDocs": "change its documents",
  "approval.tool.renameConversation": "rename this conversation",
  "approval.tool.installService": "install a service",
  "approval.tool.messagePerson": "write to a person of your organization",
  "approval.tool.attachFile": "attach a file that is outside its folder",
  "approval.tool.placeCall": "place a phone call",
  "approval.tool.pageSource": "set up a page that refreshes itself",
  "approval.tool.deletePage": "delete a page",
  "approval.tool.action": "an action",
  "approval.tool.changeRoutine": "change a routine",
  "approval.tool.deleteFile": "delete a file",
  "approval.tool.editFile": "edit a file",
  "approval.tool.enableSkill": "enable a learned skill",
  "approval.tool.fetchWebPage": "fetch a web page",
  "approval.tool.readFile": "read a file",
  "approval.tool.runCommand": "run a command",
  "approval.tool.runCommandCloud": "run a command on your cloud computer",
  "approval.tool.runCommandComputer": "run a command on your computer",
  "approval.tool.scheduleRoutine": "schedule a routine",
  "approval.tool.searchWeb": "search the web",
  "approval.tool.takeAction": "take an action",
  "approval.tool.think": "think",
  "approval.tool.updateProfile": "update its profile",
  "approval.tool.updateSkill": "update a learned skill",
  "approval.tool.useTool": "use a tool",
  "approval.tool.writeFile": "write a file",
  "approval.verb.create": "create {resource}",
  "approval.verb.create.bare": "create a record",
  "approval.verb.delete": "delete {resource}",
  "approval.verb.delete.bare": "delete data",
  "approval.verb.read": "view {resource}",
  "approval.verb.read.bare": "read data",
  "approval.verb.run": "run the {resource} action",
  "approval.verb.run.bare": "run an action",
  "approval.verb.update": "change {resource}",
  "approval.verb.update.bare": "change data",
  "approval.verb.use": "use {name}",
"approval.phrase.inProduct": "{action} in {product}",
});

/** English, for the server. */
export const ENGLISH_WORDS: ApprovalWords = {
  locale: "en",
  t: (key, vars) => {
    const text = APPROVAL_EN[key] ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match)) : text;
  },
};

export type ApprovalRisk = "read" | "write" | "destructive" | "execute";
type Operation = "read" | "create" | "update" | "delete" | "run";

export interface ToolHints {
  readOnly?: boolean;
  destructive?: boolean;
  /** The product the server declared for the tool at run time (a
   * Perspicax API's display name or title). No product name is written in
   * this file: without one, the reading names the tool's own prefix. */
  product?: string;
  /** The id the tool's name starts with for that product (`acme_desk`). */
  productId?: string;
}

export interface ParsedToolId {
  /** the MCP server id, e.g. perspicax_example_flow */
  server?: string;
  /** the tool without its mcp__<server>__ prefix */
  name: string;
}

export interface ApprovalDescription {
  /** verb phrase that follows "wants to", e.g. "view the schedule" */
  action?: string;
  /** the product the tool acts on, e.g. "Acme Desk" */
  product?: string;
  /** a short plain-language reading of the key arguments */
  summary?: string;
  risk?: ApprovalRisk;
  server?: string;
  /** the tool's own name on that server, for the details row: never an
   * ACP kind ("other") nor a gateway's escaped id */
  tool?: string;
  /** the arguments as pretty JSON, when they are JSON */
  argsJson?: string;
  /** `action` is only the tool's own words (no known verb): "Allow X to
   * computer batch?" needs a verb, so approvalAction says "use …" */
  verbless?: boolean;
}

/** `mcp__<server>__<tool>` (Claude, Codex) or the engine's own
 * `<server>__<tool>` (Grok: perspicax_quasar_agent__flow_action): the
 * server id may itself hold single underscores (perspicax_example_flow)
 * and the tool may hold double ones (acme_desk__query), so split on the first
 * `__` after the optional prefix. A name with spaces, or a built-in such as
 * Bash, is no MCP tool. */
export function parseToolId(tool: string): ParsedToolId {
  const match = /^(?:mcp__)?([A-Za-z0-9][A-Za-z0-9_.-]*?)__([A-Za-z0-9][A-Za-z0-9_.-]*)$/.exec(tool);
  if (!match) return { name: tool };
  return { server: match[1], name: match[2]! };
}

/** The server and tool used by approval rules. Gateway aliases are decoded
 * before splitting an ordinary MCP name, since their first server is the
 * transport. If a decoded name cannot be an MCP id, keep its gateway name
 * without the transient number. */
export function parseApprovalRuleTool(tool: string): ParsedToolId {
  const name = tool.trim();
  const folded = name.toLowerCase();
  const gateway = parseGrokGatewayToolId(folded);
  if (gateway) {
    const server = gateway.server.toLowerCase();
    const action = gateway.tool.toLowerCase();
    const parsed = parseToolId(`${server}__${action}`);
    if (parsed.server === server && parsed.name === action) return parsed;
    return parseToolId(gateway.number ? folded.slice(0, -3 - gateway.number.length) : folded);
  }
  const parsed = parseToolId(folded);
  return parsed.server ? parsed : { name };
}

/** Grok's managed gateway names a connector's tool
 * `cursor__user-<server>-<tool>___<n>` (shared/grok-cloud-connectors.ts):
 * split at the first `__` that reads server `cursor` and a tool `…___23`.
 * The reading is the connector and its tool, decoded (#1931), and the
 * product is the connector as the person named it, or grok.com's name for
 * a known one. Null for any other id. */
export function readGatewayToolId(tool: string): { parsed: ParsedToolId; product: string } | null {
  const gateway = parseGrokGatewayToolId(tool);
  if (!gateway || !gateway.server || !gateway.tool) return null;
  const known = grokGatewayToolConnector(tool)?.id;
  const name = known ? GROK_CLOUD_CONNECTORS.find((entry) => entry.id === known)?.name : undefined;
  const product = name ?? (/[A-Z]/.test(gateway.server) ? gateway.server.replace(/[_-]+/g, " ").trim() : titleCase(gateway.server));
  return { parsed: { server: gateway.server, name: gateway.tool }, product };
}

/** Servers that are the app itself: they name no product. */
const INTERNAL_SERVERS = new Set(["ogb", "sagax", "maus", "harness"]);

/** Servers that are this platform's own gateway: their tools are named
 * for the product they serve, never the gateway. */
const PRODUCT_BY_SERVER: Array<[RegExp, string]> = [
  [/perspicax|pulsatrix/i, "Pulsatrix"],
];

/** A product prefix in a tool's own name: `<product>__<tool>`. */
const PRODUCT_PREFIX = /^([a-z0-9][a-z0-9_-]*?)__./i;

const ACRONYMS = new Set(["psa", "rmm", "api", "mcp", "ai", "it", "id", "url", "cw", "sso", "vpn", "dns"]);

export function titleCase(words: string): string {
  return words
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word[0]!.toUpperCase() + word.slice(1)))
    .join(" ");
}

/** The product a tool acts on. 2026-10-27: the name comes from the server
 * (hints.product, the product it declared for the tool), never from a table
 * here. Its id (hints.productId) is the prefix the tool's name starts with,
 * whichever server serves it; without one, a `<product>__<tool>` prefix is.
 * A prefix without a declared name reads as its own words, titled
 * (`acme_desk` reads "Acme Desk"); then the server's id. */
export function productFor(parsed: ParsedToolId, hints?: Pick<ToolHints, "product" | "productId">): { product?: string; prefixTokens: number } {
  const lower = parsed.name.toLowerCase();
  const declared = hints?.product?.trim() || undefined;
  const id = hints?.productId?.trim().toLowerCase();
  if (id && (lower === id || lower.startsWith(`${id}_`))) {
    return { product: declared ?? titleCase(id), prefixTokens: id.split(/_+/).filter(Boolean).length };
  }
  const prefix = PRODUCT_PREFIX.exec(lower)?.[1];
  if (prefix) return { product: declared ?? titleCase(prefix), prefixTokens: prefix.split(/_+/).filter(Boolean).length };
  // Perspicax names its tools with one `_` since 1.9.19 (`cw_psa_write`,
  // `cw_psa_update_ticket`): without a declared product, the words before
  // the first verb are the product (`cw_psa`), so the verb and the
  // arguments still say what the call does (a delete stays a delete).
  const server = parsed.server;
  if (server && PRODUCT_BY_SERVER.some(([pattern]) => pattern.test(server))) {
    const words = lower.split(/_+/).filter(Boolean);
    const verb = words.findIndex((word) => operationOf(word) !== undefined);
    if (verb > 0) return { product: declared ?? titleCase(words.slice(0, verb).join("_")), prefixTokens: verb };
  }
  if (declared) return { product: declared, prefixTokens: 0 };
  if (!server || INTERNAL_SERVERS.has(server.toLowerCase())) return { prefixTokens: 0 };
  for (const [pattern, product] of PRODUCT_BY_SERVER) {
    if (pattern.test(server)) return { product, prefixTokens: 0 };
  }
  // claude.ai connectors arrive as claude_ai_<Name>
  return { product: titleCase(server.replace(/^claude_ai_/i, "").replace(/^plugin_[^_]+_/i, "")), prefixTokens: 0 };
}

const VERBS: Array<[RegExp, Operation]> = [
  [/^(query|read|list|get|search|find|describe|fetch|show|view|lookup|count|browse|inspect|status)$/, "read"],
  [/^(create|add|new|post|insert|submit|open|book)$/, "create"],
  [/^(write|update|patch|put|set|edit|modify|upsert|assign|move|rename|change|close|merge)$/, "update"],
  [/^(delete|remove|destroy|purge|erase|drop|wipe|uninstall)$/, "delete"],
  [/^(action|run|execute|exec|invoke|trigger|start|stop|restart|reboot|send|call|isolate|kill)$/, "run"],
];

function operationOf(word: string | undefined): Operation | undefined {
  if (!word) return undefined;
  const lower = word.toLowerCase();
  for (const [pattern, op] of VERBS) if (pattern.test(lower)) return op;
  return undefined;
}

/** HTTP methods and free-form operation names in the arguments
 * (acme_desk__write { operation: "create" }, { method: "DELETE" }). */
function operationFromArgs(args: Record<string, unknown> | undefined): Operation | undefined {
  if (!args) return undefined;
  for (const key of ["operation", "method", "op", "verb", "mode", "action"]) {
    const value = args[key];
    if (typeof value !== "string") continue;
    const upper = value.toUpperCase();
    if (upper === "GET") return "read";
    if (upper === "POST") return "create";
    if (upper === "PUT" || upper === "PATCH") return "update";
    if (upper === "DELETE") return "delete";
    const op = operationOf(value.split(/[\s_-]+/)[0]);
    if (op) return op;
  }
  return undefined;
}

const RESOURCES: Array<[RegExp, string]> = [
  [/^schedule(s|entr(y|ies))?$/, "schedule"],
  [/^time(entr(y|ies))?$/, "timeEntries"],
  [/^timesheets?$/, "timesheets"],
  [/^(service)?tickets?$/, "tickets"],
  [/^compan(y|ies)$/, "companies"],
  [/^contacts?$/, "contacts"],
  [/^projects?$/, "projects"],
  [/^agreements?$/, "agreements"],
  [/^invoices?$/, "invoices"],
  [/^members?$/, "members"],
  [/^configurations?$/, "configurations"],
  [/^opportunit(y|ies)$/, "opportunities"],
  [/^activit(y|ies)$/, "activities"],
  [/^notes?$/, "notes"],
  [/^(agents?|endpoints?|devices?)$/, "devices"],
  [/^(threats?|alerts?|incidents?)$/, "alerts"],
  [/^(mail|messages?|emails?)$/, "messages"],
  [/^(events?|calendar)$/, "calendar"],
  [/^(files?|documents?)$/, "files"],
];

function resourceKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  // `service.notes`: the dot separates the module from the resource
  const clean = raw.toLowerCase().replace(/\./g, "/").replace(/[^a-z0-9/_ -]/g, "");
  const joined = clean.replace(/[/_ -]+/g, "");
  const last = clean.split(/[/_ -]+/).filter(Boolean).pop() ?? "";
  for (const candidate of [joined, last]) {
    for (const [pattern, key] of RESOURCES) if (pattern.test(candidate)) return key;
  }
  return undefined;
}

function resourcePhrase(raw: string | undefined, op: Operation, words: ApprovalWords): string | undefined {
  const key = resourceKey(raw);
  if (key) return words.t(`approval.resource.${key}${op === "create" ? ".one" : ""}`);
  if (!raw) return undefined;
  const text = raw.replace(/[/_-]+/g, " ").trim().toLowerCase();
  return text ? words.t("approval.resource.other", { name: text }) : undefined;
}

const OP_RISK: Record<Operation, ApprovalRisk> = {
  read: "read",
  create: "write",
  update: "write",
  delete: "destructive",
  run: "execute",
};

/** Built-in and ACP tool names that carry their own risk. */
const BUILTIN_RISK: Record<string, ApprovalRisk> = {
  Read: "read",
  Glob: "read",
  Grep: "read",
  WebFetch: "read",
  WebSearch: "read",
  read: "read",
  fetch: "read",
  search: "read",
  think: "read",
  Write: "write",
  Edit: "write",
  MultiEdit: "write",
  NotebookEdit: "write",
  edit: "write",
  Bash: "execute",
  shell: "execute",
  execute: "execute",
  delete: "destructive",
};

/** Annotations win when present (MCP readOnlyHint/destructiveHint);
 * otherwise the operation's own verb decides. */
export function riskFor(op: Operation | undefined, hints?: ToolHints, builtin?: ApprovalRisk): ApprovalRisk | undefined {
  if (hints?.destructive === true) return "destructive";
  if (hints?.readOnly === true) return "read";
  const guessed = builtin ?? (op ? OP_RISK[op] : undefined);
  if (hints?.readOnly === false && (!guessed || guessed === "read")) return "write";
  return guessed;
}

export function parseArgs(text: string | undefined): Record<string, unknown> | undefined {
  if (!text || !/^\s*\{/.test(text)) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Is this card subtitle raw arguments (JSON), rather than a command,
 * URL or question a person can read as is? */
export function isTechnicalText(text: string | undefined): boolean {
  return Boolean(text && /^\s*[[{]/.test(text));
}

const PERSON_KEYS = /^(member|memberidentifier|member_identifier|owner|assignee|assignedto|user|username|technician|identifier|resource)$/i;
const PERSON_IN_TEXT = /(?:member|owner|assignee|resource|user)(?:\/|\.|_)?(?:identifier|name|id)?\s*(?:=|eq|==)\s*['"]([A-Za-z0-9._@-]{2,40})['"]/i;
const ISO = /\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?/g;

function findPerson(value: unknown, depth = 0): string | undefined {
  if (depth > 3 || !value || typeof value !== "object") return undefined;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (PERSON_KEYS.test(key)) {
      if (typeof child === "string" && /^[A-Za-z0-9._@-]{2,40}$/.test(child) && !/^\d+$/.test(child)) return child;
      if (child && typeof child === "object") {
        const inner = (child as Record<string, unknown>).identifier ?? (child as Record<string, unknown>).name;
        if (typeof inner === "string" && inner.length <= 40) return inner;
      }
    }
  }
  for (const child of Object.values(value as Record<string, unknown>)) {
    const found = findPerson(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Every date the arguments mention, read in the viewer's time zone
 * (a service desk sends UTC). A range's exclusive end at local midnight
 * ("dateStart < [2026-10-04T04:00:00Z]") counts as the day before. */
export function dateRange(text: string): { from: Date; to: Date } | undefined {
  const dates: Array<{ date: Date; midnight: boolean }> = [];
  for (const match of text.matchAll(ISO)) {
    const [, y, mo, d, h, mi, s, zone] = match;
    let date: Date;
    if (h === undefined) date = new Date(Number(y), Number(mo) - 1, Number(d));
    else if (zone) date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s ?? "00"}${zone === "Z" ? "Z" : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone}`);
    else date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
    if (Number.isNaN(date.getTime())) continue;
    dates.push({ date, midnight: h !== undefined && date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0 });
    if (dates.length > 20) break;
  }
  if (dates.length === 0) return undefined;
  dates.sort((a, b) => a.date.getTime() - b.date.getTime());
  const from = dates[0]!.date;
  let to = dates[dates.length - 1]!.date;
  if (dates.length > 1 && dates[dates.length - 1]!.midnight && to.getTime() > from.getTime()) {
    const before = new Date(to.getTime() - 1);
    if (before.getTime() >= from.getTime()) to = before;
  }
  return { from, to };
}

function formatDay(date: Date, withYear: boolean, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, withYear ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" }).format(date);
  } catch {
    return date.toDateString();
  }
}

export function formatDateRange(range: { from: Date; to: Date }, now = new Date(), words: ApprovalWords = ENGLISH_WORDS): string {
  const withYear = range.from.getFullYear() !== now.getFullYear() || range.to.getFullYear() !== now.getFullYear();
  const from = formatDay(range.from, withYear, words.locale);
  if (dayKey(range.from) === dayKey(range.to)) return from;
  return words.t("approval.summary.dateRange", { from, to: formatDay(range.to, withYear, words.locale) });
}

const NAME_KEYS = ["summary", "name", "title", "subject"];
const REF_KEYS = ["ticketId", "chargeToId", "ticket", "projectId", "companyId", "id"];

/** A short reading of the arguments: who, which record, when. Works on
 * truncated JSON too (old cards kept only 200 characters). */
export function summarizeArgs(args: Record<string, unknown> | undefined, text: string, now = new Date(), words: ApprovalWords = ENGLISH_WORDS): string | undefined {
  const parts: string[] = [];
  const person = findPerson(args) ?? PERSON_IN_TEXT.exec(text)?.[1];
  if (person) parts.push(person);
  const body = args && typeof args.body === "object" && args.body ? (args.body as Record<string, unknown>) : undefined;
  for (const source of [args, body]) {
    if (!source) continue;
    const name = NAME_KEYS.map((key) => source[key]).find((value): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 80);
    if (name) {
      parts.push(words.locale.startsWith("fr") ? `« ${name.trim()} »` : `“${name.trim()}”`);
      break;
    }
  }
  for (const source of [args, body]) {
    if (!source) continue;
    const ref = REF_KEYS.map((key) => source[key]).find((value) => (typeof value === "number" && Number.isInteger(value)) || (typeof value === "string" && /^\d{1,10}$/.test(value)));
    if (ref !== undefined) {
      parts.push(`#${ref}`);
      break;
    }
  }
  const range = dateRange(text);
  if (range) parts.push(formatDateRange(range, now, words));
  return parts.length ? parts.join(", ") : undefined;
}

function prettyJson(args: Record<string, unknown> | undefined, text: string | undefined): string | undefined {
  if (args) return JSON.stringify(args, null, 2);
  return text && isTechnicalText(text) ? text : undefined;
}

/** "other-write" (an engine connector's call that names no known action)
 * keeps the generic wording; it still always asks. */
const CONNECTOR_ACTION: Record<Exclude<ConnectorWriteKind, "other-write">, string> = {
  "mail-send": "approval.connector.mailSend",
  "mail-auto-reply": "approval.connector.mailAutoReply",
  "teams-post": "approval.connector.teamsPost",
  "teams-chat": "approval.connector.teamsChat",
  "calendar-invite": "approval.connector.calendarInvite",
  "calendar-cancel": "approval.connector.calendarCancel",
  "calendar-respond": "approval.connector.calendarRespond",
  "files-write": "approval.connector.filesWrite",
};

const RECIPIENT_KEYS = ["to", "cc", "bcc", "toRecipients", "ccRecipients", "recipients", "attendees", "requiredAttendees", "optionalAttendees", "members", "participants", "emails"];
const SHOWN_RECIPIENTS = 3;

/** One recipient as a person reads it. The address always shows: a
 * display name is the sender's to choose ("Ana Tremblay" can sit on
 * anyone's address), so it only ever comes beside the address, and a name
 * that itself looks like an address or a domain is dropped. */
function recipientName(value: unknown): string | undefined {
  const clean = (text: unknown) => (typeof text === "string" && text.trim() && text.length <= 120 ? text.trim().replace(/\s+/g, " ") : undefined);
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const inner = record.emailAddress && typeof record.emailAddress === "object" ? record.emailAddress as Record<string, unknown> : undefined;
  const address = [record.email, record.address, inner?.address, record.mail, record.userPrincipalName].map(clean).find(Boolean);
  const name = [record.name, record.displayName, inner?.name].map(clean).find(Boolean);
  if (!address) return name ? `${name} (?)` : undefined;
  if (!name || name.toLowerCase() === address.toLowerCase() || /[@<>]|\b[\w-]+\.[a-z]{2,}\b/i.test(name)) return address;
  return `${name} <${address}>`;
}

/** "to Ana, bo@example.com and 2 more": who a mail, a post or an
 * invitation reaches, from the call's own arguments. */
function recipientsOf(args: Record<string, unknown> | undefined, words: ApprovalWords): string | undefined {
  if (!args) return undefined;
  const names: string[] = [];
  for (const key of RECIPIENT_KEYS) {
    const value = args[key];
    const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[;,]/) : [];
    for (const item of list) {
      const name = recipientName(item);
      if (name && !names.includes(name)) names.push(name);
    }
  }
  if (!names.length) return undefined;
  const shown = names.slice(0, SHOWN_RECIPIENTS).join(", ");
  const who = names.length > SHOWN_RECIPIENTS ? words.t("approval.summary.more", { who: shown, count: names.length - SHOWN_RECIPIENTS }) : shown;
  return words.t("approval.summary.to", { who });
}

const ROUTINE_ACTS: ReadonlySet<string> = new Set(["create", "update", "delete", "run"]);
const ANSWERS: Readonly<Record<string, string>> = {
  allow: "allow", always_allow: "always", always_allow_this: "always", deny: "deny", always_deny: "alwaysDeny", answer: "reply", cancel: "cancel",
};
/** The answer to another bot's card that a text asked for: which bot, and what the answer does; or what a bot would do in
 * the person's name, and to what (server/approvals/aimed-answer.ts). */
function answerPhrase(tool: string, args: Record<string, unknown> | undefined, words: ApprovalWords): string | undefined {
  const { bot, room, goal, routine, does: act, what } = (tool === "sagax_approvals" || tool === "sagax_act" ? args?.target as Record<string, unknown> | undefined : undefined) ?? {};
  if (tool === "sagax_act") {
    if (typeof bot === "string") return words.t("approval.sent.bot", { bot });
    if (typeof room === "string") return words.t(goal === true ? "approval.sent.goal" : "approval.sent.room", { room });
    if (typeof routine === "string" && typeof act === "string" && ROUTINE_ACTS.has(act)) return words.t(`approval.act.routine.${act}`, { name: routine });
    return typeof what === "string" ? words.t("approval.act.other", { what }) : undefined;
  }
  const does = typeof args?.decision === "string" && Object.hasOwn(ANSWERS, args.decision) ? ANSWERS[args.decision] : undefined;
  return typeof bot === "string" && does ? words.t(`approval.answer.${does}`, { bot }) : undefined;
}

/** The whole reading of one permission ask. `input` is the card's full
 * JSON when the server sent it, else its (maybe truncated) subtitle. */
export function describeApproval(
  tool: string | undefined,
  input: string | undefined,
  hints?: ToolHints,
  now = new Date(),
  words: ApprovalWords = ENGLISH_WORDS,
): ApprovalDescription {
  const text = input ?? "";
  const args = parseArgs(text);
  const argsJson = prettyJson(args, input);
  if (!tool) return { argsJson };
  const builtin = BUILTIN_RISK[tool];
  const gateway = readGatewayToolId(tool);
  const parsed = gateway?.parsed ?? parseToolId(tool);
  if (!parsed.server) {
    return { risk: riskFor(undefined, hints, builtin), argsJson };
  }
  const answers = answerPhrase(parsed.name, args, words);
  if (answers) return { action: answers, server: parsed.server, tool: parsed.name, argsJson };
  const { product, prefixTokens } = productFor(parsed, gateway && !hints?.product?.trim() ? { ...hints, product: gateway.product } : hints);
  const toolName = parsed.name;
  // acme_desk__query_schedule → [acme, desk, query, schedule]; the product
  // prefix goes, the verb is the last word (or the first: list_sites).
  let tokens = parsed.name.split(/_+/).filter(Boolean).slice(prefixTokens);
  // no product prefix declared or written `<product>__`: a leading word
  // that is no verb, before a verb, is the tool's own namespace
  // (outlook_create_event, acme_send_mail): "create an event"
  if (prefixTokens === 0 && tokens.length >= 3 && !operationOf(tokens[0]) && (operationOf(tokens[1]) || operationOf(tokens[tokens.length - 1]))) tokens = tokens.slice(1);
  let op = operationOf(tokens[tokens.length - 1]);
  let rest = tokens.slice(0, -1);
  if (!op) {
    op = operationOf(tokens[0]);
    rest = tokens.slice(1);
  }
  // generic verbs (acme_desk__write, acme_desk__action) read the arguments
  const argsOp = operationFromArgs(args);
  if (argsOp && (op === undefined || op === "update" || op === "run") && (tokens.length <= 1 || rest.length === 0)) op = argsOp;
  const resourceRaw = rest.length
    ? rest.join(" ")
    : op === "run" && typeof args?.action === "string"
      ? args.action
      : typeof args?.resource === "string"
      ? args.resource
      : typeof args?.entity === "string"
        ? args.entity
        : typeof args?.action === "string" && op === "run"
          ? args.action
          : undefined;
  const risk = riskFor(op, hints, builtin);
  const summary = summarizeArgs(args, text, now, words);
  const connector = connectorWriteKind(tool);
  if (connector && connector !== "other-write") {
    const store = /onedrive/i.test(tool) ? "OneDrive" : "SharePoint";
    const action = words.t(CONNECTOR_ACTION[connector], { store });
    const who = recipientsOf(args, words);
    const joined = [summary, who].filter(Boolean).join(", ") || undefined;
    // a connector named for what it acts on (Grok's sharepoint, Microsoft
    // Teams): "write to SharePoint", not "write to SharePoint in Sharepoint"
    const last = product?.split(/\s+/).pop()?.toLowerCase();
    const named = Boolean(last && action.toLowerCase().includes(last));
    return { action, ...(product && !named ? { product } : {}), summary: joined, risk, server: parsed.server, tool: toolName, argsJson };
  }
  if (!op) {
    // a tool named for itself (flow, memory): "use flow"
    return { action: tokens.join(" ") || parsed.name, verbless: true, product, summary, risk, server: parsed.server, tool: toolName, argsJson };
  }
  // an action's name is not a record: "run the isolate action"
  const resource = op === "run"
    ? resourceRaw?.replace(/[/_-]+/g, " ").trim().toLowerCase() || undefined
    : resourcePhrase(resourceRaw, op, words);
  // run_command / exec_shell: "run a command", not "run the command action"
  // 2026-10-20: where it runs, in the person's words: their cloud
  // computer (sagax-environment), their own computer (sagax-desktop)
  const action = op === "run" && resource && RUN_COMMAND_NOUN.test(resource)
    ? words.t(parsed.server === "sagax-environment" ? "approval.tool.runCommandCloud" : parsed.server === "sagax-desktop" ? "approval.tool.runCommandComputer" : "approval.tool.runCommand")
    : resource
    ? words.t(`approval.verb.${op}`, { resource })
    : words.t(`approval.verb.${op}.bare`);
  return { action, product, summary, risk, server: parsed.server, tool: toolName, argsJson };
}

export const RISK_LABEL: Record<ApprovalRisk, string> = {
  read: "approval.risk.read",
  write: "approval.risk.write",
  destructive: "approval.risk.destructive",
  execute: "approval.risk.execute",
};

// ---------------------------------------------------------------------------
// The words every surface shows: card title, the line under it, the push
// notification, the always-allow rule. Same inputs, same words, wherever.

/** A run tool whose object is a shell command (run_command, exec_shell). */
const RUN_COMMAND_NOUN = /^(?:shell |terminal |bash )?(?:command|commands|cmd|shell|bash|terminal)$/;

/** Built-in tools and ACP tool kinds as verb phrases (never "wants to
 * other"): an ACP driver can send the protocol's kind as the tool. */
const BUILTIN_ACTION: Record<string, string> = {
  Bash: "approval.tool.runCommand",
  Read: "approval.tool.readFile",
  Write: "approval.tool.writeFile",
  Edit: "approval.tool.editFile",
  WebFetch: "approval.tool.fetchWebPage",
  WebSearch: "approval.tool.searchWeb",
  schedule_routine: "approval.tool.scheduleRoutine",
  manage_routine: "approval.tool.changeRoutine",
  stage_skill: "approval.tool.enableSkill",
  update_skill: "approval.tool.updateSkill",
  update_profile: "approval.tool.updateProfile",
  memory_update: "approval.tool.writeMemory",
  memory_log: "approval.tool.writeMemory",
  memory_record_add: "approval.tool.writeMemory",
  save_team_memory: "approval.tool.writeMemory",
  group_memory_update: "approval.tool.writeMemory",
  rules_update: "approval.tool.changeRules",
  docs_update: "approval.tool.changeDocs",
  rename_thread: "approval.tool.renameConversation",
  add_mcp_server: "approval.tool.installService",
  message_user: "approval.tool.messagePerson",
  message_person: "approval.tool.messagePerson",
  post_to_room: "approval.tool.messagePerson",
  attach_file: "approval.tool.attachFile",
  place_phone_call: "approval.tool.placeCall",
  phone_call_owner: "approval.tool.placeCall",
  update_artifact: "approval.tool.pageSource",
  delete_page: "approval.tool.deletePage",
  shell: "approval.tool.runCommand",
  edit: "approval.tool.editFile",
  read: "approval.tool.readFile",
  fetch: "approval.tool.fetchWebPage",
  delete: "approval.tool.deleteFile",
  think: "approval.tool.think",
  other: "approval.tool.takeAction",
  tool: "approval.tool.useTool",
};

/** The verb phrase after "wants to" / "Allow X to": Bash is "run a
 * command", mcp__…__acme_desk__query_schedule is "view the schedule in
 * Acme Desk". Never the raw tool id. */
export function approvalAction(tool: string | undefined, input: string | undefined, hints?: ToolHints, words: ApprovalWords = ENGLISH_WORDS, now = new Date()): string {
  if (!tool) return words.t("approval.tool.takeAction");
  const builtin = BUILTIN_ACTION[tool];
  if (builtin) return words.t(builtin);
  const { server, name } = parseToolId(tool);
  if (!server) return name.replace(/_/g, " ");
  const described = describeApproval(tool, input, hints, now, words);
  const action = described.action && described.verbless
    ? words.t("approval.verb.use", { name: described.action })
    : described.action ?? name.replace(/_+/g, " ");
  // Sagax's own built-in servers (sagax-environment, sagax-computer) are the
  // bot itself: "run a command", not "run a command in Sagax Environment"
  const builtinServer = server.startsWith("sagax-");
  return described.product && !builtinServer ? words.t("approval.phrase.inProduct", { action, product: described.product }) : action;
}

const capitalize = (text: string) => (text ? text[0]!.toLocaleUpperCase() + text.slice(1) : text);
const sentence = (text: string) => (/[.!?…»”]$/.test(text) ? text : `${text}.`);
const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

export interface ApprovalPlain {
  /** "Allow Nova to run a command?" */
  title: string;
  /** "view the schedule in Acme Desk": the action alone */
  action: string;
  /** one plain line: what exactly and where. Never a raw tool id or JSON. */
  line: string;
  risk?: ApprovalRisk;
}

/** The card's headline and line, and the push notification's title and
 * body: one function so they can never say different things.
 * `detail` is the card's readable subtitle (a command, a URL), used as the
 * line when it is not raw JSON or the tool id itself. */
export function approvalPlain(
  input: { botName?: string; tool?: string; toolInput?: string; detail?: string; hints?: ToolHints },
  words: ApprovalWords = ENGLISH_WORDS,
  now = new Date(),
): ApprovalPlain {
  const raw = input.toolInput ?? input.detail;
  const action = approvalAction(input.tool, raw, input.hints, words, now);
  const described = describeApproval(input.tool, raw, input.hints, now, words);
  const name = input.botName?.trim();
  const title = name ? words.t("approval.card.allowTo", { name, action }) : words.t("approval.card.allowToUnnamed", { action });
  const detail = input.detail?.trim() ?? "";
  // the subtitle is readable as is (a command, a URL, a question) unless it
  // is JSON or just repeats the tool's own id
  const parsed = input.tool ? parseToolId(input.tool) : undefined;
  const readable = detail && !isTechnicalText(detail) && detail !== input.tool && detail !== parsed?.name
    && !(parsed?.server && detail.startsWith(`${parsed.server}__`)) && !detail.startsWith("mcp__")
    ? detail : "";
  const risk = described.risk;
  // Sagax's own built-in servers are the bot itself: no "in Sagax Environment"
  const product = described.server?.startsWith("sagax-") ? undefined : described.product;
  const riskKey = risk ?? "other";
  const fallback = product ? words.t(`approval.line.${riskKey}In`, { product }) : words.t(`approval.line.${riskKey}`);
  const line = described.summary
    ? sentence(capitalize(oneLine(described.summary, 160)))
    : readable
      ? oneLine(readable, 160)
      : fallback;
  return { title, action, line, risk };
}

/** One always-allow rule (BotRecord.alwaysAllow) in plain words, for the
 * card's "Added to your Allow rules" row and the bot's settings. `nameOf`
 * turns a bot or room id into its name. */
export function describeAllowRule(key: string, words: ApprovalWords = ENGLISH_WORDS, nameOf?: (id: string) => string | undefined): string {
  const mcp = /^mcp:(.+)$/.exec(key);
  if (mcp) return words.t("approval.rule.tool", { action: capitalize(approvalAction(mcp[1], undefined, undefined, words)) });
  const peer = /^(ask_bot|delegate_bot|post_to_room):(.+)$/.exec(key);
  if (peer) {
    const target = nameOf?.(peer[2]!) ?? peer[2]!;
    const which = peer[1] === "ask_bot" ? "approval.rule.askBot" : peer[1] === "delegate_bot" ? "approval.rule.delegateBot" : "approval.rule.postToRoom";
    return words.t(which, { target });
  }
  return key;
}

/** The always-allow key for one MCP tool on one bot: this exact tool of
 * this exact server, any arguments. */
export function mcpAllowKey(mcpTool: string): string | undefined {
  const parsed = parseToolId(mcpTool);
  return parsed.server ? `mcp:${parsed.server}__${parsed.name}` : undefined;
}
