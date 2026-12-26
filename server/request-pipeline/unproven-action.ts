// What a turn nothing proves the sender of asks this server's own tools to do: hand work to another bot, a room or a new
// conversation, make or run a routine, write a memory, send something. An email's turn is refused those
// (mail/bot-inbound-mail.ts). A text, or a call known only by the number it shows, gets one card in the app instead,
// once or always, and the request goes on when the person allows it (D-20261222-083, D-20261222-102).
//
// No engine asks about these tools, so the card is asked here, before the route, for every one of them but:
//   - what only reads, by the product's reviewed list (tools/agent-tool-policy.ts), its help and its web search;
//   - what stays in this conversation, in front of the person (IN_CONVERSATION): it changes nothing elsewhere and writes
//     to nobody else. An app shown there that can call a connector, the bot or shared data is not that (appReachesOut);
//   - what a route of several actions only reads, and a wait that only tells (NO_ACTION);
//   - what has a card of its own whatever the turn (OWN_CARD): a routine, a profile, a model or a rule proposed,
//     a setting, an act, a meeting, a connector's call. "Always" on those keeps that very card (botmailConfined.mark).
// A tool that is not known here gets the card.
//
// Whatever is quoted of such a line, it is not the person's word (messages/written-by.ts ownWords): a setting it asks
// for gets its own card, and an answer to a card that waits gets one that shows that card (approvals/aimed-answer.ts).
import { approvalPlain } from "../../shared/approval-describe.ts";
import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { APPROVAL_WAITING_CODE, APPROVAL_WAITING_STATUS } from "../../shared/approval-waiting.ts";
import { WEB_SEARCH_TOOL_NAME } from "../../shared/web-search.ts";
import { aimedAnswer, ANSWER_TOOL, type AimedAnswer } from "../approvals/aimed-answer.ts";
import { ownWords } from "../messages/written-by.ts";
import { HELP_TOOL_NAMES } from "../drivers/agents-help-tools.ts";
import { BOTMAIL_CONFINED_SECRET_REFUSED, UNPROVEN_SECRET_REFUSED, botmailConfinedInternalRefusal } from "../mail/bot-inbound-mail.ts";
import { dryRunCall } from "../perspicax/mcp-relay-protocol.ts";
import { voiceToolCall } from "../telephony-guard.ts";
import { isReadOnlyAgentTool } from "../tools/agent-tool-policy.ts";

const IN_CONVERSATION: ReadonlySet<string> = new Set([
  "progress_update", "show_widget", "update_widget", "check_widget", "react_to_message", "remove_reaction",
  "send_meme", "send_voice_note", "post_to_chat", "assignment_status", "list_room_targets", "list_terminal_resources", "resource_usage",
  "skills_find", "memory_record",
  // the person signs in themselves, on the card it draws
  "request_sign_in", "connect_github", "open_connector_setup",
]);

/** Shown in the conversation too, unless the app they draw reaches out of it. */
const APP_TOOLS: ReadonlySet<string> = new Set(["show_html", "update_html"]);

const OWN_CARD: ReadonlySet<string> = new Set([
  "/api/internal/routine-requests", "/api/internal/profile-requests", "/api/internal/model-requests", "/api/internal/rule-requests",
  "/api/internal/act", "/api/internal/settings", "/api/internal/meetings/join",
  // asked where every call is placed, whatever asks for it (callAnswer)
  "/api/internal/phone-call", "/api/internal/place-call", "/api/internal/phone-call/owner",
  // asked as a permission of the turn (runtime-events/request-opened.ts)
  "/api/internal/call-connector", "/api/internal/remote-sessions/exec",
]);

/** Routes an email's turn is refused for some of their actions only, and the field that says which. */
const BY_ACTION: ReadonlyMap<string, string> = new Map([["/api/internal/event-subscriptions", "action"], ["/api/internal/waits", "follow_up"], ["/api/internal/grok-bridge", "tool"]]);

const WAITS = "/api/internal/waits";
const absent = (value: unknown): boolean => value === undefined || value === null;

/** Routes whose request says whether it acts: what is no action of each. Anything else asked of them gets the card,
 * whoever calls: removing or testing a subscription, taking or giving back a shared lease and changing the person's
 * to-do list act, though they hand nothing on. */
const NO_ACTION: ReadonlyMap<string, (body: Record<string, unknown>) => boolean> = new Map([
  // no action is a list, as the route reads it
  ["/api/internal/event-subscriptions", ({ action }) => typeof action !== "string" || ["", "list"].includes(action.trim())],
  ["/api/internal/grok-bridge", ({ tool }) => tool === "bridge_list_leases"],
  ["/api/internal/task-list", ({ action }) => action === "list"],
  // it tells the person here, later. With a follow-up it works then, and with an address this server calls it from now on
  [WAITS, ({ follow_up, url }) => absent(follow_up) && absent(url)],
]);

/** A live app with a declaration (shared/page-capabilities.ts) or `uses` acts outside the conversation on a press inside
 * it, with no card at Full access. Read loosely: what only looks like a declaration asks too. */
const appReachesOut = ({ html, uses }: Record<string, unknown>): boolean =>
  (Array.isArray(uses) ? uses.length > 0 : !absent(uses)) || (typeof html === "string" && /sagax-capabilities/i.test(html));

/** Who the caller says it is: checked against its capability before this, and no part of what it asks. */
const CALLER_FIELDS = new Set(["self", "fromBotId", "fromThreadId", "botId", "threadId", "depth"]);
const WAIT_MS = 60 * 60_000;
/** One request of the tool's proxy waits this long, then asks again (drivers/agents-client.ts). */
const POLL_MS = 90_000;
const KEPT = 200;

type Answer = "allow" | "deny" | "timeout";
interface Asked { answer: Promise<Answer>; aimed?: AimedAnswer }
/** The cards of the calls under way, by the id the tool's proxy gives one call: a tool that reaches several routes is
 * asked once, and a request that asks again finds the same card. */
const asked = new Map<string, Asked>();

export const UNPROVEN_DENIED = "The person said no to this in the app. Do not do it another way; say so in one short sentence.";
export const UNPROVEN_UNANSWERED = "Nobody answered the card in the app, so this was not done. Say in one short sentence that it waits for their yes in the app, and that they can ask again.";

export const UNPROVEN_LINE_CODE = "unproven_line";
const APPROVALS = "/api/internal/approvals";
const SETTINGS = "/api/internal/settings";

/** The line that started the turn under way there. */
const startedBy = (host: Record<string, any>, threadId: string) => {
  const id = host.directRequestOwners?.get(threadId)?.messageId;
  return id ? host.store.messagesFor(threadId).find((row: any) => row.id === id) : undefined;
};

/** A temporary agent put away: the settings tool does it with no card of its own (index-leaves/temporaryAgentSetting.ts). */
function putsAway(host: Record<string, any>, { threadId }: { threadId: string }, path: string, { action, key, target, value }: Record<string, unknown>): boolean {
  if (path !== SETTINGS || action !== "set" || (key !== "bot.hidden" && key !== "bot.delete") || value === false || typeof target !== "string") return false;
  const temporary = host.store.bot(target.trim())?.temporary;
  if (!temporary || temporary.archived) return false;
  const line = startedBy(host, threadId);
  return !line || !ownWords(line);
}

/** Whether that request is an action the person is asked about first. `body`: what tells a route's writes from its reads. */
export function asksFirst(input: { path: string; method: string; tool?: string; body?: Record<string, unknown> }): boolean {
  if (input.method === "GET" || input.method === "HEAD" || OWN_CARD.has(input.path)) return false;
  const body = input.body ?? {};
  const noAction = NO_ACTION.get(input.path);
  if (noAction) return !noAction(body);
  // the proxy's own plumbing names no tool; what hands work on asks whoever calls it
  if (!input.tool) return botmailConfinedInternalRefusal(input.path, input.method) !== null;
  if (APP_TOOLS.has(input.tool)) return appReachesOut(body);
  return !(isReadOnlyAgentTool(input.tool) || HELP_TOOL_NAMES.has(input.tool) || input.tool === WEB_SEARCH_TOOL_NAME || IN_CONVERSATION.has(input.tool));
}

/** The card, then the person's answer: null when nothing is asked, "allowed" when they said yes (the caller then goes on
 * with it: approvals/answered-in-app.ts), else what the route answers. */
export async function unprovenActionRefusal(host: Record<string, any>, request: {
  capability: Capability;
  headers: Record<string, string | string[] | undefined>;
  path: string;
  method: string;
  body: Record<string, unknown>;
}, reach?: Reach): Promise<{ status: number; body: { error: string; code: string } } | "allowed" | null> {
  const { capability, headers, path } = request;
  const named = headers[AGENT_TOOL_HEADER];
  const tool = reach?.tool ?? (typeof named === "string" && named ? named.slice(0, 120) : undefined);
  if (!reach && (capability.kind !== "agents" || !(asksFirst({ path, method: request.method, body: request.body, ...(tool ? { tool } : {}) }) || putsAway(host, capability, path, request.body)))) return null;
  const input = Object.fromEntries(Object.entries(request.body).filter(([key]) => !CALLER_FIELDS.has(key)));
  const answers = path === APPROVALS && (input.action === "answer" || input.action === "cancel");
  const name = reach ? reach.tool : answers ? ANSWER_TOOL : `agents__${tool ?? path.slice(path.lastIndexOf("/") + 1).replace(/-/g, "_")}`;
  const id = headers[AGENT_TOOL_CALL_HEADER];
  // what reaches out is the same request whichever tool asks it, and however many times: one card
  const key = `${capability.threadId}\0${capability.generation}\0${!reach && typeof id === "string" && id ? id.slice(0, 80) : `${name}\0${JSON.stringify(input)}`}`;
  let waiting = asked.get(key);
  if (!waiting) {
    const aimed = answers ? aimedAnswer(host, capability, input, wordsFor(host, capability), startedBy(host, capability.threadId)) : undefined;
    if (aimed && "refused" in aimed) return aimed.refused;
    waiting = { answer: ask(host, capability, name, input, aimed, reach), ...(aimed ? { aimed } : {}) };
    asked.set(key, waiting);
    if (asked.size > KEPT) asked.delete(asked.keys().next().value!);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const answer = await Promise.race([waiting.answer, new Promise<"waiting">((resolve) => { timer = setTimeout(() => resolve("waiting"), POLL_MS); timer.unref?.(); })]);
  clearTimeout(timer);
  if (answer === "waiting") return { status: APPROVAL_WAITING_STATUS, body: { error: "This waits for the person's yes in the app.", code: APPROVAL_WAITING_CODE } };
  if (reach && answer !== "deny") {
    // one yes is one action: whoever comes next for it asks again
    if (answer === "allow" && asked.get(key) !== waiting) return { status: 409, body: { error: "This was already answered and done. Do not do it again.", code: "unproven_not_allowed" } };
    asked.delete(key);
  }
  if (answer !== "allow") return { status: 403, body: { error: answer === "deny" ? UNPROVEN_DENIED : UNPROVEN_UNANSWERED, code: "unproven_not_allowed" } };
  if (waiting.aimed) {
    // the yes was to the card it showed: that one, as it was, and no other
    const now = aimedAnswer(host, capability, { ...input, card: waiting.aimed.ref }, wordsFor(host, capability));
    if ("refused" in now || now.state !== waiting.aimed.state) return { status: 409, body: { error: "The card it is about was answered or has changed since, so nothing was answered. If it still waits, the person answers it in the app.", code: "unproven_not_allowed" } };
    request.body.card = waiting.aimed.ref;
  }
  return "allowed";
}

/** The words of who answers the cards there. */
const wordsFor = (host: Record<string, any>, { botId, threadId }: { botId: string; threadId: string }) => host.serverApprovalWords(host.languageOfPerson(host.approvalOwnerId(host.store.bot(botId), threadId)));

async function ask(host: Record<string, any>, capability: { botId: string; threadId: string }, tool: string, input: Record<string, unknown>, aimed?: AimedAnswer, reach?: Reach): Promise<Answer> {
  const { botId, threadId } = capability;
  const bot = host.store.bot(botId);
  const toolInput = JSON.stringify(aimed?.shown ?? reach?.shown ?? input);
  const words = wordsFor(host, capability);
  const plain = approvalPlain({ botName: bot?.name, tool, toolInput }, words);
  // the words it would send or hand on are what the person decides on
  const said = ["message", "text", "prompt", "instructions", "title", "name"].map((field) => input[field]).find((value) => typeof value === "string" && value.trim());
  host.watchdog?.setWaitingOnHuman?.(threadId, true);
  host.store.setTaskActivity?.(botId, threadId, "waiting-on-you");
  try {
    return await host.confirmHeldCard({
      threadId, botId, tool, toolInput, waitMs: WAIT_MS, proposed: aimed?.proposed ?? { tool, input },
      summary: aimed?.line ?? reach?.said ?? `${plain?.line ?? tool}${typeof said === "string" ? `: ${said}` : ""}`,
      ...(reach ? { heldCode: "approval.held.confined", source: host.botmailConfined.reachSource?.(threadId) } : {}),
      ...(aimed ? { ruleDescription: aimed.rule, once: aimed.once } : reach && plain ? { ruleDescription: `${plain.action.slice(0, 1).toLocaleUpperCase()}${plain.action.slice(1)}, ${reach.said}`.slice(0, 380).replace(/[.\s]+$/, "") } : {}),
      ...(plain ? { plain: { title: plain.title, line: aimed?.line ?? reach?.said ?? plain.line, action: plain.action, locale: words.locale ?? "en", ...(plain.risk ? { risk: plain.risk } : {}) } } : {}),
    });
  } catch (error) {
    console.error(`[unproven] a card could not be asked: ${error instanceof Error ? error.name : "error"}`);
    return "deny";
  } finally {
    host.watchdog?.setWaitingOnHuman?.(threadId, false);
    if (host.store.taskByThread?.(botId, threadId)?.activity === "waiting-on-you") host.store.setTaskActivity?.(botId, threadId, "working");
  }
}

/** What reaches out of the conversation on the bot's own yes at Full access, and the tool each is. */
const REACHES: ReadonlyMap<string, string> = new Map([
  ["/api/internal/message-person", "message_person"], ["/api/internal/message-user", "message_user"],
]);
/** Asked by their own route, which alone knows where the file is (routes/internal-sessions-files.ts) or who reads the room
 * (routes/internal-rooms-post.ts). */
const BY_ROUTE: ReadonlyMap<string, string> = new Map([["/api/internal/attach-file", "attach_file"], ["/api/internal/post-to-room", "post_to_room"]]);
/** Asked before its route. */
export const reachesOut = (path: string): boolean => REACHES.has(path);
/** Its tool, what its card says, and what it shows of the request (never an id). */
interface Reach { tool: string; said: string; shown: Record<string, unknown> }
interface ReachRequest { capability: Capability; headers: Record<string, string | string[] | undefined>; path: string; method: string; body: Record<string, unknown> }

/** In a turn that something from outside woke, at Full access: one card in the app before it writes to a colleague (a room
 * others read included), takes a file of this machine or places a call (callAnswer), once or always, on every engine since
 * it is asked here [D-20261226-003]. Below Full access each has its own card or is refused, and a text's turn is asked
 * above. Null: it goes on as it would. */
export async function reachOutAnswer(host: Record<string, any>, request: ReachRequest, asked: { confined: boolean; asksInApp: boolean }): ReturnType<typeof unprovenActionRefusal> {
  const { capability: { botId, threadId }, path, method, body } = request;
  const tool = BY_ROUTE.get(path) ?? REACHES.get(path);
  if (!tool || method !== "POST" || asked.asksInApp || !host.botmailConfined.reachAsks?.(threadId) || host.sourceApprovalMode(botId, threadId) !== "full") return null;
  // a confined turn's waits for the yes on a card of its own, at every level (approvals/confined-writes.ts)
  if (tool === "message_user" && asked.confined) return null;
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const id = text(body.principalId ?? body.principal_id);
  const to = tool === "message_person" ? id && (host.personDisplayName(host.principals.byId(id)) || "?") : text(body.user ?? body.room);
  const { principalId: _id, principal_id: _other, group_id: _room, ...rest } = Object.fromEntries(Object.entries(body).filter(([key]) => !CALLER_FIELDS.has(key)));
  const said = [to, text(body.message ?? body.text ?? body.objective ?? body.path)].filter(Boolean).join(": ");
  const answer = await unprovenActionRefusal(host, request, { tool, said, shown: { ...(to ? { to } : {}), ...rest } });
  return answer === "allowed" && !host.internalCapabilityIsActive(request.capability) ? { status: 401, body: { error: "the internal turn capability has expired", code: "expired" } } : answer;
}

/** The same for a call, asked where every call is placed, by this app's own tool or by the connector's
 * (business/server/outbound/outbound-calls.ts), so both draw the one card. `unasked`: it would leave with no card of its
 * own. A text's turn is asked here at every level. "allowed": it leaves with no other card. */
export async function callAnswer(host: Record<string, any>, turn: { botId: string; threadId: string; generation: string }, call: { tool: string; to: string; objective: string; [asked: string]: unknown }, unasked: boolean): ReturnType<typeof unprovenActionRefusal> {
  const { threadId } = turn;
  if (!host.botmailConfined.reachAsks?.(threadId) || !(unasked || host.botmailConfined.cards?.(threadId) === true)) return null;
  const { tool, ...shown } = call;
  const answer = await unprovenActionRefusal(host, { capability: { kind: "agents", ...turn }, headers: {}, path: "", method: "POST", body: shown }, { tool, said: `${call.to}: ${call.objective}`, shown });
  return answer === "allowed" && host.activeInternalGenerationByThread.get(threadId) !== turn.generation ? { status: 401, body: { error: "the internal turn capability has expired", code: "expired" } } : answer;
}

/** Whether a connector's tool asked for in that conversation is a call, which this server places and asks about itself
 * (callAnswer, or the call's own card): the engine's ask of it draws no second card. */
export const callAsksItself = (host: Record<string, any>, threadId: string, tool: string | undefined, args: unknown): boolean => {
  const call = voiceToolCall(tool ?? "", args);
  return call?.tool === "voice_call" && !dryRunCall(call.args) && host.botmailConfined.reachAsks?.(threadId) === true;
};

/** Whether a wait asked for in that conversation is the person's own to set, though a text asked: it has passed the gate
 * (confinedInternalAction), so it only tells or they allowed it in the app. */
export const waitPassed = (confined: { asksInApp: boolean }, path: string): boolean => confined.asksInApp && path === WAITS;

type Capability = { kind: string; botId: string; threadId: string; generation: string };
type Refusal = { error: string; code: string };

/** How a request of a turn's own tools stands when its conversation is confined: refused at once (a saved secret; what an
 * email's turn may not hand on), or still to be read by what it says (`readsBody`, confinedInternalAction). */
export function confinedInternalCall(host: Record<string, any>, capability: Capability, path: string, method: string): { confined: boolean; asksInApp: boolean; readsBody: boolean; refusal?: Refusal } {
  const { threadId, generation, kind } = capability;
  const confined: boolean = host.botmailConfined(threadId);
  if (!confined) return { confined, asksInApp: false, readsBody: false };
  const asksInApp = host.botmailConfined.cards?.(threadId) === true;
  const refusal = botmailConfinedInternalRefusal(path, method);
  // a secret route asks the secrets verdict for the calling turn itself
  const secret = refusal?.error === BOTMAIL_CONFINED_SECRET_REFUSED;
  if (refusal && (secret ? host.botmailConfined.secrets?.(threadId, generation) !== false : !asksInApp)) {
    return { confined, asksInApp, readsBody: false, refusal: secret && asksInApp ? { ...refusal, error: UNPROVEN_SECRET_REFUSED } : refusal };
  }
  return { confined, asksInApp, readsBody: method !== "GET" && (asksInApp ? kind === "agents" : method === "POST" && BY_ACTION.has(path)) };
}

/** What the validated body of that request adds: an email's turn is refused what hands work off (only creation, a wait's
 * follow-up, or a message to a linked Grok do); a text's turn is asked in the app. Null: the request goes on. */
export async function confinedInternalAction(host: Record<string, any>, request: { asksInApp: boolean; capability: Capability; headers: Record<string, string | string[] | undefined>; path: string; method: string; body: Record<string, unknown> }): Promise<{ status: number; body: Refusal } | "allowed" | null> {
  const { asksInApp, path, method, body } = request;
  if (!asksInApp) {
    const refusal = botmailConfinedInternalRefusal(path, method, body[BY_ACTION.get(path) ?? "action"]);
    return refusal ? { status: 403, body: refusal } : null;
  }
  const answer = await unprovenActionRefusal(host, request);
  if ((answer === null || answer === "allowed") && !host.internalCapabilityIsActive(request.capability)) return { status: 401, body: { error: "the internal turn capability has expired", code: "expired" } };
  return answer;
}
