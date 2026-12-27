// Holds a bot's write until the signed-in person allows it, then performs
// that action as them. The pending body stays in memory. The card stores
// only the request id.

import { createHash } from "node:crypto";

import type { ActTarget, TurnFacts } from "../../shared/bot-act.ts";
import { BOT_ACT_HANDED } from "../../shared/agent-tool-headers.ts";
import { actMessageTarget, actorForTurn, decideBotAct, screenLineRoute, summaryOf } from "../../shared/bot-act.ts";
import type { WorkSource } from "../../shared/line-provenance.ts";
import { botActClasses } from "../../shared/step-up.ts";
import { SHOWN_ELSEWHERE, yesMakesItTheirs } from "../approvals/aimed-answer.ts";
import { unprovenSource } from "../messages/written-by.ts";
import { BOT_PLUGIN_READ_MAX, pluginAnswerKind, shapePluginAnswer } from "./bot-plugins-answer.ts";

/** 2026-10-19 ("Toujours permettre" on every card): what "Always allow"
 * on an act card keeps, as the person's own rule
 * (server/approvals/owner-approval.ts OwnerRule): a setting (its key; #5364:
 * a bot setting with no target covers every bot of the person) or a
 * route (method and exact path), and the exact value when the change is
 * more than a simple one (a secret, another person, a deletion, a widening,
 * the organization). Never "anything this bot does". */
/** The rule kept with an answer, as its receipt names it (shared/wire.ts `ruleSaved`). */
type KeptRule = { id: string; behavior: "allow" | "ask" | "deny"; description: string };
export type ActRuleCandidate = { tool: "sagax_settings" | "sagax_act"; scope: Record<string, string>; description: string; /** kept from the card of an unproven request: that very one only */ from?: "unproven" };

/** Not shared/canonical-json.ts. A missing field stays in the digest as
 * null (`{"dropped":null}`). The package form omits it. Stored rules
 * compare this digest, so the two must not be swapped. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}

/** A short fingerprint of an exact value (a rule keeps it, never the value). */
export function valueDigest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex").slice(0, 32);
}

/** The rule "Always allow" would keep for a raw act. A write that is more
 * than a plain one (any class but irreversible) is bound to its exact body. */
export function actRuleCandidate(target: ActTarget, classes: readonly string[], describe: (target: ActTarget) => string): ActRuleCandidate {
  const exact = classes.some((name) => name !== "irreversible");
  if (target.kind === "ui") {
    return { tool: "sagax_act", scope: { screen: target.command, ...(exact ? { value: valueDigest(target.input) } : {}) }, description: describe(target) };
  }
  return {
    tool: "sagax_act",
    scope: { route: `${target.method.toUpperCase()} ${target.path}`, ...(exact ? { value: valueDigest({ query: target.query ?? null, body: target.body ?? null }) } : {}) },
    description: describe(target),
  };
}

const PENDING_CAP = 32;
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

export type PerformActor =
  | { kind: "person"; sessionId: string; personKey: string; scopes: Array<"admin" | "client">; routine?: true }
  | { kind: "operator" };

export type BotActAnswerer =
  | { kind: "session"; personKey: string; sessionId: string; scopes: readonly string[]; admin: boolean }
  | { kind: "operator" }
  | { kind: "service" };

export type BotActResult = { status: number; body: Record<string, unknown> };

type LiveSession = { id: string; scopes: Array<"admin" | "client"> };

type CardState = { messageId: string; answered?: string; dismissed?: boolean; expired?: boolean };

/** Whose words the turn that asks answers: what a line it writes in the person's name is kept with (Message.provenance). */
type Writes = typeof BOT_ACT_HANDED | WorkSource;

type Pending = {
  /** Read as the act was asked: the card may be answered long after that turn. */
  writes: Writes;
  requestId: string;
  threadId: string;
  botId: string;
  rule?: ActRuleCandidate;
  messageId: string;
  actorKey: string;
  actor: PerformActor;
  audience: string;
  target: ActTarget;
  createdAt: number;
  running: boolean;
  /** A planned setting change (server/settings-actions.ts): its step-up
   * classes, and what to record once it ran. */
  planned?: PlannedAct;
};

/** A change the settings registry built and classed (sagax_settings): the
 * act engine runs or holds it as decided, never re-reading its body for
 * approval fields (the registry put them there on purpose). */
export type PlannedAct = {
  effect: "run" | "hold";
  summary: string;
  /** Security key classes the card's Allow must cover. */
  stepUpClasses: readonly string[];
  /** Called once the route answered below 400. */
  onDone?: (how: "run" | "allowed" | "rule") => void;
  /** What "Always allow" keeps for this change (settings-actions.ts). */
  /** No Always allow on this card (a change to rules or permissions). */
  noRule?: boolean;
  rule?: ActRuleCandidate;
  /** 2026-10-20: the person asked their own Primary Bot for this change in
   * this turn (sagax_settings with quote): the replay says so. */
  primary?: { botId: string; botName: string; messageId: string };
};

export type BotActDeps = {
  now: () => number;
  newId: () => string;
  neededScope: (method: string, path: string) => "admin" | "client";
  /** 0.8.46: the send id of a line a bot's act writes as the person. The
   * line goes through as before; the runtime only never takes it as the
   * person's own answer to a parked question. */
  markActSend?: (sendId: string) => void;
  /** Where the work of the turn under way there comes from, when it does not answer the person's own words (botmailConfined.writes). */
  writes?: (threadId: string) => WorkSource | undefined;
  operatorAudience: () => string;
  sessionForPerson: (personKey: string) => LiveSession | null;
  /** #3091: the scopes a signed-out person holds by their organization role
   * now (admin for an organization admin), for their routine's acts. */
  ownerScopes?: (personKey: string) => Array<"admin" | "client"> | null;
  /** #3091: whether one of the person's permissions opens this admin route
   * (request-auth.ts PERMISSION_ROUTES), as the request gate does. */
  permits?: (personKey: string, method: string, path: string) => boolean;
  /** `confirmed`: this replay follows that person's own Allow on a planned
   * change's card (the card's step-up covered `classes`). */
  performRoute: (actor: PerformActor, target: Extract<ActTarget, { kind: "route" }>, confirmed?: { personKey: string | null; classes: readonly string[]; primary?: { botId: string; botName: string; messageId: string } }, maxChars?: number, writes?: Writes) => Promise<{ status: number; text: string }>;
  broadcastUi: (audience: string, command: string, input: Record<string, unknown>) => void;
  postCard: (input: { threadId: string; botId: string; botName: string; botColor: string; requestId: string; summary: string; target: ActTarget; /** its summary says it whole: a setting's change */ planned?: true; rule?: ActRuleCandidate; /** her yes to all that the card says makes it her word */ makesTheirs?: true }) => { messageId: string };
  /** 2026-10-19: the person's saved Always allow that answers this act now
   * (their own rule for this bot, no security key of theirs protecting the
   * change's classes), or null. */
  actRule?: (input: { person: string | null; botId: string; threadId: string; candidate: ActRuleCandidate; classes: readonly string[] }) => { id: string; /** a rule of their own turns that says it answers there too: not their yes to that very request */ wider?: true } | null;
  /** What Always allow keeps when the turn answers a line nothing proves the sender of: that very change, and nothing
   * wider (approvals/unproven-rule.ts). The candidate itself on any other turn. */
  narrowRule?: (threadId: string, candidate: ActRuleCandidate, target: ActTarget, planned: boolean) => ActRuleCandidate;
  /** Save the person's Always allow from an act card. Null, or the refusal. */
  saveActRule?: (input: { person: string | null; botId: string; candidate: ActRuleCandidate }) => { status: number; error: string } | { saved: KeptRule } | null;
  /** The line of that act's card, as the person reads it (approvals/aimed-answer.ts actCard). Unknown, nothing it says is theirs. */
  cardLine?: (threadId: string, target: ActTarget) => string;
  /** A route or screen command in plain words for a rule (names, never ids). */
  describeAct?: (target: ActTarget) => string;
  /** One journal row for an act a saved rule allowed. */
  journalRule?: (input: { threadId: string; botId: string; botName: string; summary: string; rule: string }) => void;
  patchCard: (threadId: string, messageId: string, patch: { answered?: "allow" | "deny"; expired?: true; ruleSaved?: KeptRule }) => void;
  findCard: (threadId: string, requestId: string) => CardState | null;
  /** #3637: when each marketplace's clone was last pulled (one read), for a bot's plugin listing. */
  marketplacesPulledAt?: () => ReadonlyMap<string, number>;
};

const NONE_REASON: Record<string, string> = {
  automation: "This routine has no owner to act for.",
  guest: "A guest turn cannot act as a person.",
  unproven: "This turn is not tied to a signed-in person.",
  stale: "This turn's sender was not proven.",
  shared: "This server has no owner to act as.",
};

export type BotActService = {
  handle(input: {
    facts: TurnFacts;
    raw: unknown;
    threadId: string;
    botId: string;
    botName: string;
    botColor: string;
    mode: "ask" | "edits" | "auto" | "full" | "custom" | undefined;
  }): Promise<BotActResult>;
  confirm(input: {
    threadId: string;
    requestId: string;
    behavior: string;
    answerer: BotActAnswerer;
    sharedServer: boolean;
    /** "allow": also keep the card's Always allow as the answerer's rule. */
    rule?: "allow";
    /** How much of the card's line the way they answered shows (approvals/aimed-answer.ts shownOfCard); not said, the least. */
    shown?: number;
  }): Promise<{ handled: false } | { handled: true; status: number; body: Record<string, unknown> }>;
  /** What a waiting act card would do (its route and body), for the
   * security key step-up; undefined once it is gone. */
  target(requestId: string): ActTarget | undefined;
  /** The step-up classes a planned change's card adds. */
  plannedClasses(requestId: string): readonly string[];
  /** A setting change the registry built and classed. The actor and the
   * route's scope are checked here as for any act. */
  handlePlanned(input: {
    facts: TurnFacts;
    target: ActTarget;
    plan: PlannedAct;
    threadId: string;
    botId: string;
    botName: string;
    botColor: string;
    /** A read whose whole answer the caller picks a value from. */
    maxChars?: number;
  }): Promise<BotActResult>;
};

export function createBotActService(deps: BotActDeps): BotActService {
  const pending = new Map<string, Pending>();

  const sweep = () => {
    const now = deps.now();
    for (const [id, item] of pending) {
      if (item.createdAt + PENDING_TTL_MS > now) continue;
      pending.delete(id);
      deps.patchCard(item.threadId, item.messageId, { expired: true });
    }
  };

  // #3091: every refusal is final and says so, or the model calls the same thing again.
  const RETRY_NOTE = " This refusal is final: do not retry this call or a variant of it. Say in your answer or report that this setting could not be read or changed, and continue without it.";
  const ADMIN_ONLY = "This setting needs an administrator of the organization: it changes the whole organization, other people or the shared server, not this person's own bots, skills, plugins or connectors.";
  const refuse = (status: number, error: string): BotActResult => ({ status, body: { error } });

  /** #3091: who the act runs as, with which scopes. A routine whose owner is
   * signed out acts with the owner's own standing (ownerScopes), not a
   * fixed client scope, and a route one of the person's permissions opens
   * (PERMISSION_ROUTES) is theirs to call, as it is from their own screen. */
  const actingAs = (actor: ReturnType<typeof actorForTurn>): { refused: BotActResult } | { performActor: PerformActor; scopes: Array<"admin" | "client">; neededScope: (method: string, path: string) => "admin" | "client" } => {
    if (actor.kind === "none") return { refused: refuse(403, NONE_REASON[actor.reason] ?? "This turn cannot act.") };
    if (actor.kind !== "person") return { performActor: { kind: "operator" }, scopes: ["admin", "client"], neededScope: deps.neededScope };
    const neededScope = (method: string, path: string): "admin" | "client" => {
      const needed = deps.neededScope(method, path);
      return needed === "admin" && deps.permits?.(actor.personKey, method, path) ? "client" : needed;
    };
    const session = deps.sessionForPerson(actor.personKey);
    if (session) {
      return { performActor: { kind: "person", sessionId: session.id, personKey: actor.personKey, scopes: session.scopes, ...(actor.routine ? { routine: true as const } : {}) }, scopes: session.scopes, neededScope };
    }
    if (actor.routine) {
      // #2701: the owner is not signed in while their routine runs: the
      // act runs as them on a one-request session (performRoute, actAs)
      const owned = deps.ownerScopes?.(actor.personKey);
      const scopes: Array<"admin" | "client"> = owned?.length ? [...owned] : ["client"];
      return { performActor: { kind: "person", sessionId: "", personKey: actor.personKey, scopes, routine: true }, scopes, neededScope };
    }
    return { refused: refuse(403, "This person's session is no longer valid." + RETRY_NOTE) };
  };

  return {
    target(requestId) {
      return pending.get(requestId)?.target;
    },
    plannedClasses(requestId) {
      return pending.get(requestId)?.planned?.stepUpClasses ?? [];
    },
    async handlePlanned(input) {
      sweep();
      const actor = actorForTurn(input.facts);
      if (actor.kind === "none") return refuse(403, NONE_REASON[actor.reason] ?? "This turn cannot act.");
      const acting = actingAs(actor);
      if ("refused" in acting) return acting.refused;
      const { performActor, scopes, neededScope } = acting;
      if (input.target.kind === "route" && !scopes.includes(neededScope(input.target.method, input.target.path))) {
        // #3082/#3091: a model that repeats a refused call is cut by the loop guard; say it is final.
        return refuse(403, ADMIN_ONLY + RETRY_NOTE);
      }
      const writes = writesOf(input.threadId);
      if (input.plan.effect === "run") {
        // the registry and its policy decided: the route reads it as the
        // person's planned change (no key was signed, so no class is covered)
        const planned = { personKey: performActor.kind === "person" ? performActor.personKey : null, classes: [] as string[], ...(input.plan.primary ? { primary: input.plan.primary } : {}) };
        const result = await run(performActor, input.target, writes, undefined, planned, input.maxChars);
        if (result.status < 400) input.plan.onDone?.("run");
        return result;
      }
      // 2026-10-27 (#1098): a change to the person's own tools, MCP, rules
      // or secrets keeps its card at every level (no mode answers it), and
      // its Always allow is offered too: the person's own rule for this bot,
      // bound to the exact value (actRuleCandidate, settings-actions.ts), so
      // the bot never replays a different change unasked.
      const plannedRule = input.plan.noRule ? undefined : narrowed(input.threadId, input.plan.rule ?? actRuleCandidate(input.target, input.plan.stepUpClasses, describeOf), input.target, true);
      const allowedBy = plannedRule ? ruleFor(performActor, input.botId, input.threadId, plannedRule, input.plan.stepUpClasses) : null;
      if (allowedBy) {
        const planned = { personKey: performActor.kind === "person" ? performActor.personKey : null, classes: [] as string[] };
        const result = await run(performActor, input.target, writes, undefined, planned, input.maxChars);
        if (result.status < 400) {
          input.plan.onDone?.("rule");
          deps.journalRule?.({ threadId: input.threadId, botId: input.botId, botName: input.botName, summary: input.plan.summary, rule: allowedBy.id });
        }
        return result;
      }
      const { rule: _offered, ...plan } = input.plan;
      return hold(performActor, input.target, input.plan.summary, input, writes, plannedRule ? { ...plan, rule: plannedRule } : plan);
    },
    async handle(input) {
      sweep();
      const actor = actorForTurn(input.facts);
      if (actor.kind === "none") return refuse(403, NONE_REASON[actor.reason] ?? "This turn cannot act.");
      const acting = actingAs(actor);
      if ("refused" in acting) return acting.refused;
      const { performActor, scopes, neededScope } = acting;
      const decision = decideBotAct({ raw: input.raw, mode: input.mode, scopes, neededScope });
      if (!decision.ok) return refuse(decision.status, decision.error + (decision.status === 403 ? RETRY_NOTE : ""));
      const writes = writesOf(input.threadId);
      if (decision.effect === "run") return run(performActor, decision.target, writes, undefined, undefined, undefined, true);
      // refused before a card is drawn: her yes could not make it go through
      if (writes !== BOT_ACT_HANDED && unprovenSource(writes) && pressesOnly(decision.target)) return refuse(400, `This turn answers a text or a call, and a line it sends in the person's name is words only: no button is pressed for them.${RETRY_NOTE}`);
      const classes = actClassesOf(decision.target);
      const candidate = narrowed(input.threadId, actRuleCandidate(decision.target, classes, describeOf), decision.target);
      const allowedBy = candidate ? ruleFor(performActor, input.botId, input.threadId, candidate, classes) : null;
      if (allowedBy) {
        // a rule kept from such a card is their yes to this very request (D-20261222-102), wherever they gave it; a rule of
        // their own turns that answers there too lets it through and shows them none of it (M-20261224-016)
        const [sent, said] = candidate?.from === "unproven" && !allowedBy.wider ? asAllowed(decision.target, writes, input.threadId) : [decision.target, writes];
        const result = await run(performActor, sent, said, undefined, undefined, undefined, true);
        if (result.status < 400) deps.journalRule?.({ threadId: input.threadId, botId: input.botId, botName: input.botName, summary: decision.summary, rule: allowedBy.id });
        return result;
      }
      return hold(performActor, decision.target, decision.summary, input, writes, undefined, candidate);
    },

    async confirm(input) {
      sweep();
      const card = deps.findCard(input.threadId, input.requestId);
      if (!card) return { handled: false };
      if (card.answered || card.dismissed || card.expired) {
        pending.delete(input.requestId);
        return { handled: true, status: 409, body: { error: "This approval is already settled." } };
      }
      const item = pending.get(input.requestId);
      if (!item || item.threadId !== input.threadId) {
        if (card.messageId) deps.patchCard(input.threadId, card.messageId, { expired: true });
        return { handled: true, status: 409, body: { error: "This approval expired." } };
      }
      if (deps.now() >= item.createdAt + PENDING_TTL_MS) {
        pending.delete(item.requestId);
        deps.patchCard(item.threadId, item.messageId, { expired: true });
        return { handled: true, status: 409, body: { error: "This approval expired." } };
      }
      if (item.running) return { handled: true, status: 409, body: { error: "This approval is already running." } };
      if (input.behavior === "deny") {
        pending.delete(item.requestId);
        deps.patchCard(item.threadId, item.messageId, { answered: "deny" });
        return { handled: true, status: 200, body: { ok: true, outcome: "rejected" } };
      }
      if (input.behavior !== "allow") return { handled: true, status: 400, body: { error: "behavior must be allow or deny." } };
      const replay = replayActor(item, input.answerer, input.sharedServer, deps.neededScope);
      if ("error" in replay) return { handled: true, status: replay.status, body: { error: replay.error } };
      let kept: KeptRule | undefined;
      if (input.rule === "allow") {
        // kept before the change runs, as the person who answers, for this bot
        if (!item.rule || !deps.saveActRule) return { handled: true, status: 409, body: { error: "This approval cannot be remembered as a rule." } };
        const refused = deps.saveActRule({ person: replay.kind === "person" ? replay.personKey : null, botId: item.botId, candidate: item.rule });
        if (refused && "saved" in refused) kept = refused.saved;
        else if (refused) return { handled: true, status: refused.status, body: { error: refused.error } };
      }
      item.running = true;
      try {
        const confirmed = item.planned
          ? { personKey: replay.kind === "person" ? replay.personKey : null, classes: item.planned.stepUpClasses }
          : undefined;
        const [sent, said] = item.planned ? [item.target, item.writes] : asAllowed(item.target, item.writes, item.threadId, input.shown);
        const result = await run(replay, sent, said, item.audience, confirmed, undefined, !item.planned);
        if (result.status >= 400) {
          item.running = false;
          const error = typeof result.body.error === "string" ? result.body.error : "The action was refused.";
          return { handled: true, status: result.status, body: { error } };
        }
        item.planned?.onDone?.("allowed");
        pending.delete(item.requestId);
        // the receipt names the rule kept with this answer
        deps.patchCard(item.threadId, item.messageId, { answered: "allow", ...(kept ? { ruleSaved: kept } : {}) });
        return { handled: true, status: 200, body: { ok: true, outcome: "allowed-once" } };
      } catch {
        item.running = false;
        return { handled: true, status: 502, body: { error: "The action could not be completed." } };
      }
    },
  };

  function writesOf(threadId: string): Writes {
    return deps.writes?.(threadId) ?? BOT_ACT_HANDED;
  }

  /** What the person allowed on a card that showed it to them whole is sent as their word, by this server; anything else
   * as the turn that asked. */
  function asAllowed(target: ActTarget, writes: Writes, threadId: string, shown = SHOWN_ELSEWHERE): [ActTarget, Writes] {
    const sent = screenLineRoute(target);
    const line = deps.cardLine?.(threadId, target);
    return writes !== BOT_ACT_HANDED && line !== undefined && yesMakesItTheirs(sent, line, shown) ? [sent, BOT_ACT_HANDED] : [target, writes];
  }

  function describeOf(target: ActTarget): string {
    return deps.describeAct ? deps.describeAct(target) : summaryOf(target);
  }

  function narrowed(threadId: string, candidate: ActRuleCandidate | undefined, target: ActTarget, planned = false): ActRuleCandidate | undefined {
    return candidate && deps.narrowRule ? deps.narrowRule(threadId, candidate, target, planned) : candidate;
  }

  function ruleFor(actor: PerformActor, botId: string, threadId: string, candidate: ActRuleCandidate, classes: readonly string[]): { id: string; wider?: true } | null {
    if (!deps.actRule) return null;
    return deps.actRule({ person: actor.kind === "person" ? actor.personKey : null, botId, threadId, candidate, classes });
  }

  function hold(
    performActor: PerformActor,
    target: ActTarget,
    summary: string,
    where: { threadId: string; botId: string; botName: string; botColor: string },
    writes: Writes,
    planned?: PlannedAct,
    candidate?: ActRuleCandidate,
  ): BotActResult {
    const rule = planned?.rule ?? candidate;
    const actorKey = performActor.kind === "person" ? `person:${performActor.personKey}` : "operator";
    let waiting = 0;
    for (const item of pending.values()) if (item.actorKey === actorKey) waiting += 1;
    if (waiting >= PENDING_CAP) return refuse(429, "Too many actions are waiting for approval.");
    const requestId = deps.newId();
    const posted = deps.postCard({
      threadId: where.threadId,
      botId: where.botId,
      botName: where.botName,
      botColor: where.botColor,
      requestId,
      summary,
      target,
      ...(planned ? { planned: true as const } : {}),
      ...(rule ? { rule } : {}),
      ...(!planned && writes !== BOT_ACT_HANDED && asAllowed(target, writes, where.threadId, Infinity)[1] === BOT_ACT_HANDED ? { makesTheirs: true as const } : {}),
    });
    pending.set(requestId, {
      writes,
      requestId,
      threadId: where.threadId,
      botId: where.botId,
      ...(rule ? { rule } : {}),
      messageId: posted.messageId,
      actorKey,
      actor: performActor,
      audience: performActor.kind === "person" ? performActor.personKey : deps.operatorAudience(),
      target,
      createdAt: deps.now(),
      running: false,
      ...(planned ? { planned } : {}),
    });
    return {
      status: 200,
      body: { held: true, text: `Approval needed. ${summary} A card is waiting in the conversation. Do not retry this action.` },
    };
  }

  /** A bot's own act (handle, and its card's replay) reads a plugin route
   * shaped; a planned read (handlePlanned) picks from the route's whole answer. */
  async function run(actor: PerformActor, target: ActTarget, writes: Writes, audience?: string, confirmed?: { personKey: string | null; classes: readonly string[]; primary?: { botId: string; botName: string; messageId: string } }, maxChars = 8000, shaped = false): Promise<BotActResult> {
    // the person's own words are sent as ever; a window could not say that these are not
    target = tagActSend(writes === BOT_ACT_HANDED ? target : screenLineRoute(target));
    if (target.kind === "ui") {
      deps.broadcastUi(audience ?? (actor.kind === "person" ? actor.personKey : deps.operatorAudience()), target.command, target.input);
      return { status: 200, body: { text: "Done.", status: 200 } };
    }
    try {
      // #3637: a plugin route's whole answer, shaped for the bot (bot-plugins-answer.ts)
      const plugin = shaped ? pluginAnswerKind(target) : null;
      const performed = await deps.performRoute(actor, target, confirmed, plugin ? BOT_PLUGIN_READ_MAX : maxChars, writes);
      const answer = plugin ? pluginText(target, performed, maxChars) : performed.text;
      const text = answer.trim() ? answer.slice(0, maxChars) : performed.status < 400 ? "Done." : "The action was refused.";
      if (performed.status >= 400) return { status: performed.status, body: { error: text, text, status: performed.status } };
      return { status: performed.status, body: { text, status: performed.status } };
    } catch {
      return { status: 502, body: { error: "The action could not be completed." } };
    }
  }

  function pluginText(target: ActTarget, performed: { status: number; text: string }, maxChars: number): string {
    let dates: ReadonlyMap<string, number> | undefined;
    const pulledAt = (name: string) => {
      try { dates ??= deps.marketplacesPulledAt?.() ?? new Map(); } catch { dates = new Map(); }
      return dates.get(name);
    };
    const text = shapePluginAnswer(target, performed.text, { pulledAt });
    if (text.length <= maxChars) return text;
    // not a JSON object the shape reads: never a silent cut
    const note = `\n[Cut by Sagax at ${maxChars - 300} of ${text.length} characters: the rest of this answer was left out. Ask for one marketplace (act plugins list with marketplace, filter and offset) to read it in parts.]`;
    return text.slice(0, maxChars - 300) + note;
  }

  /** A line the act writes carries a send id the runtime knows is the bot's,
   * never the person's answer (0.8.46). The send itself is unchanged. */
  function tagActSend(target: ActTarget): ActTarget {
    if (!deps.markActSend || !actMessageTarget(target)) return target;
    const given = target.kind === "ui" ? target.input.sendId
      : target.body && typeof target.body === "object" && !Array.isArray(target.body) ? (target.body as Record<string, unknown>).sendId : undefined;
    const sendId = typeof given === "string" && given ? given : `act-${deps.newId().replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 80).padEnd(16, "0");
    deps.markActSend(sendId);
    if (target.kind === "ui") return { ...target, input: { ...target.input, sendId }, action: { ...target.action, sendId } };
    const body = target.body && typeof target.body === "object" && !Array.isArray(target.body) ? target.body as Record<string, unknown> : {};
    return { ...target, body: { ...body, sendId } };
  }
}

function replayActor(
  item: Pending,
  answerer: BotActAnswerer,
  sharedServer: boolean,
  neededScope: (method: string, path: string) => "admin" | "client",
): PerformActor | { error: string; status: 403 } {
  const routeScopeOk = (scopes: readonly string[]) => {
    if (item.target.kind !== "route") return true;
    return scopes.includes(neededScope(item.target.method, item.target.path));
  };
  if (item.actor.kind === "person") {
    if (answerer.kind !== "session" || answerer.personKey !== item.actor.personKey) {
      return { error: "Only that person can allow this.", status: 403 };
    }
    if (!routeScopeOk(answerer.scopes)) return { error: "This session cannot call that route.", status: 403 };
    return { kind: "person", sessionId: answerer.sessionId, personKey: answerer.personKey, scopes: answerer.scopes.filter((scope): scope is "admin" | "client" => scope === "admin" || scope === "client") };
  }
  if (sharedServer) return { error: "This server has no owner to act as.", status: 403 };
  if (answerer.kind === "service") return { error: "A service cannot allow this.", status: 403 };
  if (answerer.kind === "operator") return { kind: "operator" };
  if (answerer.kind === "session" && answerer.admin) {
    if (!routeScopeOk(answerer.scopes)) return { error: "This session cannot call that route.", status: 403 };
    return { kind: "person", sessionId: answerer.sessionId, personKey: answerer.personKey, scopes: answerer.scopes.filter((scope): scope is "admin" | "client" => scope === "admin" || scope === "client") };
  }
  return { error: "Only the owner can allow this.", status: 403 };
}

/** A message that presses a button of the app instead of saying something. */
const pressesOnly = (target: ActTarget): boolean => target.kind === "route" && actMessageTarget(target) !== null && Boolean((target.body as { widgetAction?: unknown } | undefined)?.widgetAction);

/** The step-up classes of a raw act (shared/step-up.ts botActClasses),
 * mirrored here so the rule check sees the same classes the card's Allow
 * would need. */
function actClassesOf(target: ActTarget): string[] {
  return botActClasses(target);
}

export { summaryOf };
