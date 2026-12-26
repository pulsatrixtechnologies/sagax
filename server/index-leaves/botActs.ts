// @ts-nocheck
/** botActs (#1388). Pure move from server/index.ts. */
import { alwaysAllowHolds } from "../approvals/always-allow-holds.ts";
import { actCard, wholeTextOf } from "../approvals/aimed-answer.ts";
import { createBotActService } from "../bots/bot-act.ts";
import { requiredScope, routePermissions } from "../auth/request-auth.ts";
import { EXACT_SOURCE_KEY } from "../approvals/unproven-rule.ts";
import { keptRuleFor } from "./keptCardRule.ts";
export type Host = Record<string, any>;

export function createBotActs(getHost: () => Host, createService: typeof createBotActService = createBotActService): any {
function botActs() {
  const host = getHost();
  const { DATA_DIR, STEP_UP_CLASSES, appendDecision, randomUUID, sharedComputersEnabled } = host;
  host.botActService ??= createService({
    now: () => Date.now(),
    // 0.8.46: a line a bot's act writes as the person is never taken as the
    // person's own answer to a parked question (start-turn-prepare-admit.ts).
    markActSend: (sendId) => host.markBotActSend(sendId),
    writes: (threadId) => host.botmailConfined?.writes?.(threadId),
    newId: () => randomUUID(),
    neededScope: (method, path) => requiredScope(method, path, {
      sharedComputers: sharedComputersEnabled(host.cfg),
      orgPairing: host.IDENTITY.kind === "perspicax",
      orgDirectory: host.IDENTITY.kind === "perspicax",
      serverCatalogue: host.IDENTITY.kind !== "perspicax"
    }),
    operatorAudience: () => host.localPrincipalId(),
    sessionForPerson: (key) => {
      const live = host.sessions.liveWhere((session) => host.personKey(session) === key);
      const admin = live.find((session) => session.scopes.includes("admin"));
      const picked = admin ?? live[0];
      return picked ? { id: picked.id, scopes: [...picked.scopes] } : null;
    },
    // #3091: a signed-out owner's routine acts with the owner's own standing:
    // an organization admin keeps admin, a member keeps client and the
    // routes their permissions open (PERMISSION_ROUTES), as on their screen.
    ownerScopes: (key) => {
      if (host.IDENTITY.kind !== "perspicax") return null;
      const person = host.principals.byId(key);
      if (!person || person.disabledAt !== undefined || person.consoleDisabled) return null;
      return person.orgRole === "admin" ? ["admin", "client"] : ["client"];
    },
    permits: (key, method, path) => {
      const grants = routePermissions(method, path, {
        sharedComputers: sharedComputersEnabled(host.cfg),
        orgPairing: host.IDENTITY.kind === "perspicax",
        orgDirectory: host.IDENTITY.kind === "perspicax",
        serverCatalogue: host.IDENTITY.kind !== "perspicax"
      });
      return Boolean(grants?.some((permission) => host.sessionPermits({ principalId: key }, permission)));
    },
    performRoute: host.performBotActRouteOutsideConfidential,
    // #3637: a bot's plugin listing names when each marketplace was last pulled
    marketplacesPulledAt: () => host.pluginMarketplaces?.pulledDates() ?? new Map(),
    broadcastUi: (audience, command, input) => {
      // a screen command never opens or names a confidential thread
      if (host.namesConfidentialThread(JSON.stringify(input))) return;
      host.broadcast({ kind: "bot-act", audience, action: command, ...(Object.keys(input).length ? { input } : {}) });
    },
    postCard: ({ threadId, botId, botName, botColor, requestId, summary, target, planned, rule, makesTheirs }) => {
      // what it would do, in words; a setting's own card already says it (settings-actions.ts)
      const line = planned ? null : actCard(host, threadId, botName, target);
      // a bot act's card, applied at Full by its route (selfApplyBlocked,
      // fullAccessForSource); full-access: proposal
      const message = host.store.appendMessage(threadId, {
        role: "bot",
        kind: "options",
        from: { botId, name: botName, color: botColor },
        card: {
          title: "Approval needed",
          subtitle: line?.line ?? summary,
          options: ["Allow", "Deny"],
          requestId,
          ...(line ? { tool: line.tool, toolInput: line.toolInput, plain: line.plain, ...(makesTheirs ? wholeTextOf(line.line) : {}) } : { tool: "act" }),
          botActRequest: { id: requestId },
          // 2026-10-19: what Always allow keeps on this card
          ...(rule && alwaysAllowHolds({}) ? { ownerRule: { tool: rule.tool, scope: rule.scope, description: rule.description, ...(rule.from ? { from: rule.from } : {}) } } : {})
        }
      });
      return { messageId: message.id };
    },
    // 2026-10-19 ("Toujours permettre" on every card): the person's own
    // rule for this bot, the very same setting or route (and value when it
    // is bound to one), while no security key of theirs protects the change
    narrowRule: (threadId, candidate, target, planned) => {
      const exact = host.exactRule?.(threadId, planned ? candidate : { ...candidate, description: actCard(host, threadId, undefined, target).rule }, target);
      return exact?.from === "unproven" ? exact : candidate;
    },
    cardLine: (threadId, target) => actCard(host, threadId, undefined, target).line,
    actRule: ({ person, botId, threadId, candidate, classes }) => {
      const owner = person ?? host.localPrincipalId();
      const protectedBy = classes.filter((name): name is StepUpClass => (STEP_UP_CLASSES as readonly string[]).includes(name));
      if (protectedBy.length && host.securityKeys.required(owner, protectedBy, owner).length) return null;
      // #5364: rulesOf already returns person-wide (botId null) rules; do not
      // require row.botId === botId or those never match.
      // asked by a text or by an application the person authorized, only one kept for that very request, or one that
      // says it answers there (M-20261224-016, D-20261225-002)
      const outside: string | null = candidate.from === "unproven" ? candidate.scope[EXACT_SOURCE_KEY] ?? "unknown" : host.botmailConfined?.unprovenBy?.(threadId) ?? null;
      const rule = keptRuleFor(host.ownerApprovals.rulesOf(owner, botId), candidate, outside);
      return rule ? { id: rule.id, ...(rule.from === "unproven" ? {} : { wider: true as const }) } : null;
    },
    saveActRule: ({ person, botId, candidate }) => {
      const owner = person ?? host.localPrincipalId();
      // #5364: a sagax_settings Always allow without a bot target is the
      // person's rule for every bot.
      const savedBotId = candidate.tool === "sagax_settings" && !candidate.scope.target && candidate.from !== "unproven" ? null : botId;
      try {
        const saved = host.ownerApprovals.add({ ownerId: owner, botId: savedBotId, tool: candidate.tool, scope: candidate.scope, ...(candidate.from ? { from: candidate.from } : {}), behavior: "allow", description: candidate.description });
        host.orgAudit({
          category: "approval", action: "approval.rule.save", target: host.auditBotTarget(botId),
          after: { rule: saved.id, behavior: saved.behavior, tool: saved.tool, ...(savedBotId === null ? { personWide: true } : {}) },
          actor: host.IDENTITY.kind === "perspicax" && person ? { kind: "person", principalId: person, via: "sagax" } : { kind: "loopback" }
        });
        return { saved: { id: saved.id, behavior: saved.behavior, description: saved.description } };
      } catch (error) {
        const status = (error as { status?: number }).status;
        return { status: status === 409 || status === 503 ? status : 500, error: error instanceof Error ? error.message : String(error) };
      }
    },
    describeAct: (target) => host.describeActForRule(target),
    journalRule: ({ threadId, botId, botName, summary, rule }) => {
      appendDecision(DATA_DIR, { threadId, requestId: `act-rule-${randomUUID()}`, botId, botName, tool: "act", summary, decision: "auto-approved", source: "owner-rule", rule });
      host.store.appendMessage(threadId, { role: "bot", kind: "activity", from: { botId, name: botName, color: host.store.bot(botId)?.color ?? "" }, tool: { name: `approved (your rule): ${summary.slice(0, 120)}`, ok: true } });
    },
    patchCard: (threadId, messageId, patch) => {
      const message = host.store.messagesFor(threadId).find((row) => row.id === messageId);
      if (!message?.card) return;
      host.store.patchMessage(threadId, messageId, { card: { ...message.card, ...(patch.ruleSaved && message.card.wholeText ? { ruleKept: true } : {}), ...patch } });
    },
    findCard: (threadId, requestId) => {
      const message = host.store.messagesFor(threadId).find((row) => row.card?.requestId === requestId && row.card.botActRequest);
      if (!message?.card) return null;
      return { messageId: message.id, answered: message.card.answered, dismissed: message.card.dismissed, expired: message.card.expired };
    }
  });
  return host.botActService;

}
  return botActs;
}
