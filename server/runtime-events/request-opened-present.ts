// @ts-nocheck
/** presentRequestOpened: the answer half of request.opened (#1388). */
import { modelReviewCardEligible } from "../../shared/custom-rules.ts";
import { HELD_NOTE } from "../approvals/auto-approve.ts";
import { approvalPlain } from "../../shared/approval-describe.ts";
import {
  approvalHeldNote,
  approvalHeldReason,
  deliverFullAccessApproval,
} from "../approvals/auto-approve.ts";
import { appendDecision, decisionCall } from "../decision-log.ts";
import { deliverableNotification } from "../notify.ts";
import { choiceQuestionMismatch } from "../../shared/notification-context.ts";
import { cardRefusalText, nativeCardRuleBreak } from "../../shared/card-rules.ts";
import { cardRefusalTurns } from "../approvals/card-refusal-turns.ts";
import { formatQuestionAnswers, parseAskFacts, type AskQuestion } from "../../shared/ask-question.ts";
import { questionNotificationWords } from "./question-notification-words.ts";
import { keepWaitingCall } from "../approvals/unproven-rule.ts";
import { repeatsWaitingCard } from "../approvals/repeats-waiting-card.ts";
import { argumentRecordTexts } from "../../shared/card-record-texts.ts";
import { CALL_LINE_REFUSAL, callLineCheck } from "../voice/call-line-check.ts";

/** M-20261210-001: the linked copy of an approval's arguments that are the
 * id of a record the turn's person read in this conversation, by the
 * conversation's own rule (host.recordLinksInReply, the one a reply runs),
 * when the tool and the field tell that kind: drawn beside the literal
 * argument, never in place of it. */
function approvalRecordTexts(event: any, host: any, bot: any): { recordTexts?: string[] } {
  if (!event.input || typeof host.recordLinksInReply !== "function") return {};
  const recordTexts = argumentRecordTexts(event.input, (text) => host.recordLinksInReply(text, event.threadId, bot), typeof event.tool === "string" ? event.tool : undefined);
  return recordTexts ? { recordTexts } : {};
}

/** #4219: the card fields an ask_choice event carries (never more). */
function askCardFields(card: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof card?.askKey === "string" && card.askKey) out.askKey = card.askKey;
  if (card?.noHold === true) out.noHold = true;
  if (card?.askTo && typeof card.askTo.id === "string" && typeof card.askTo.name === "string") out.askTo = { id: card.askTo.id, name: card.askTo.name };
  // structured facts: re-validated, never trusted as given
  const facts = parseAskFacts(card?.facts);
  if (facts) out.facts = facts;
  return out;
}
import { questionCardTitle } from "../approvals/approval-words.ts";
import { lastPersonText, turnLanguage } from "../turns/turn-language.ts";
import {
  customRuleCandidate,
  serverHome,
} from "../rules/custom-rules-review.ts";
import {
  safetyArm,
} from "../safety/safety-review.ts";

/** The answer half of request.opened: an automatic answer, a hold, or the card the person sees. */
export function presentRequestOpened(event: any, ctx: any, host: any, s: any): void {
  const { bot, pushMessage, routineRun } = ctx;
  const { adminApproval, adminReason, asker, cardAnswerer, command, customCall, customDecision, customNotice, customReview, destinationAnswerer, effectiveApprovalMode, emailDraftRequest, foreignDestination, gateAllowKey, gateGrantBlocked, grantsOffered, guestDriven, ownSandboxCall, owner, ownerCall, ownerOriginRefused, alwaysHolds, ownerRuleCandidate, ownerRuleFolderCandidate, ownerRuleToolCandidate, ownerStepUp, permission, safetyEffect, safetyWho, serverCommandHolder, strictCard, toolAllowKey, unattended, verdict, outsideWordRules } = s;
      if (verdict?.approve && asker && event.requestId) {
        const instance = event.providerInstanceId
          ? host.registry.get(event.providerInstanceId)
          : host.registry.get(asker.modelSelection.instanceId);
        const requestId = event.requestId;
        const { tool, summary } = event;
        const sourceGeneration = host.directTurnGenerationByThread.get(event.threadId);
        const sourceSpeaker = host.groupSpeakers.get(event.threadId);
        const isCurrent = () => !host.shouldIgnoreProviderEvent(event) && (
          (sourceGeneration !== undefined && host.directTurnGenerationByThread.get(event.threadId) === sourceGeneration) ||
          (sourceSpeaker !== undefined && host.groupSpeakers.get(event.threadId) === sourceSpeaker)
        );
        // The chip is written only AFTER the provider takes the answer.
        // Claiming approval first and correcting later means a moment
        // where the transcript says "approved" over a request nothing
        // answered — and if the provider is gone entirely, forever.
        // A turn that works for a request said on a phone call: the call's
        // line is asked before the operation runs (voice/call-line-check.ts).
        // Kept there, it is refused here, never run unchecked. Any other
        // turn of the conversation: nothing is waited on.
        const line = callLineCheck(host, event.threadId);
        void (async () => {
          if (line && !(await line(event))) {
            await instance?.adapter.respondToRequest(event.threadId, requestId, { behavior: "deny", message: CALL_LINE_REFUSAL, source: "auto" }).catch(() => undefined);
            if (!isCurrent()) return;
            pushMessage({ role: "bot", kind: "activity", tool: { name: `Not run: ${String(summary ?? tool).slice(0, 120)} (the phone line did not confirm the caller).`, ok: false } });
            appendDecision(host.DATA_DIR, { threadId: event.threadId, requestId, botId: asker.id, botName: asker.name, tool, summary, decision: "auto-denied", source: "call-line" });
            return;
          }
          const outcome = await deliverFullAccessApproval(instance?.adapter, event.threadId, requestId, event.turnId, isCurrent);
          if (!isCurrent()) return;
          if (outcome !== "allowed-once") {
            // This card only. Another card of the same turn stays open.
            if (typeof host.watchdog.requestSettled === "function") host.watchdog.requestSettled(event.threadId, requestId);
            else host.watchdog.setWaitingOnHuman(event.threadId, false);
            if (outcome !== "unavailable") pushMessage({
              role: "bot", kind: "activity",
              tool: outcome === "rejected"
                ? { name: `The provider rejected this action despite ${verdict.source === "command-allowlist" ? "the saved command permission" : verdict.source === "widget-approval" ? "your approval in the ConnectWise widget" : verdict.source === "owner-rule" || verdict.source === "custom-rule" ? "your rule" : verdict.source === "admin-rule" ? "an admin's saved rule" : verdict.source === "email-draft-approval" ? "your approval of the email draft" : verdict.source === "x-post-approval" ? "your approval of the X post" : verdict.source === "owner-auto" ? "automatic approval" : verdict.source === "owner-bypass" ? "bypass" : verdict.source === "own-environment" ? "your own environment" : "Full access"}.`, ok: false }
                : host.failedTurnTool("could not deliver approval to the provider; retry the task after reconnecting.")
            });
            return;
          }
          // 2026-10-28: an ask answered with no card is not a row of its
          // own ("approved ... (full access)" read like a permission asked
          // each time): what answered it goes on the call's own row, in its
          // details (tool-auto-approval.ts).
          host.noteAutoApproval(event.threadId, [tool, event.mcpTool], {
            source: verdict.source,
            ...("rule" in verdict && typeof verdict.rule === "string" ? { rule: verdict.rule } : {})
          }, verdict.source === "custom-rule" && customNotice ? customNotice : undefined);
          // Log only once the provider has actually taken the answer.
          appendDecision(host.DATA_DIR, {
            threadId: event.threadId,
            requestId,
            botId: asker.id,
            botName: asker.name,
            tool,
            summary,
            decision: "auto-approved",
            source: verdict.source,
            ...("rule" in verdict && typeof verdict.rule === "string" ? { rule: verdict.rule } : {}),
            ...(customCall ? { call: decisionCall(customCall) } : {})
          });
        })().catch(() => {
          // A receipt failure must neither crash the server nor manufacture
          // a new permission request after the provider took our answer.
          console.error("[approval] Could not record the provider approval result.");
        });
        return;
      }
      if (safetyEffect?.kind === "hold" && event.requestId) {
        safetyArm(event.requestId, {
          ...(safetyWho?.principalId ? { principalId: safetyWho.principalId } : {}),
          threadId: event.threadId,
          fingerprint: safetyEffect.fingerprint,
          ...(safetyEffect.classKey ? { classKey: safetyEffect.classKey } : {})
        });
      }
      const heldContext = { source: verdict?.source, permission };
      // A structured ask (Claude's AskUserQuestion) is a question whatever
      // the provider routed it as: it has no allow/deny answer, only the
      // model's own options. The card carries them so the person can choose.
      const questions = event.questions?.length ? event.questions : undefined;
      // One generator for the card and its push (shared/approval-describe.ts):
      // "Allow the bot to run a command?" and one plain line, never a raw id.
      // #3080: the question card's title is in the person's language
      // #3150: in the conversation's language (the person's last line there,
      // an MCP prompt included), the person's own setting only when that line
      // does not tell: a French prompt from an English-set client got English.
      const questionTitle = (): string => {
        try {
          return questionCardTitle(questionCardLanguage(host.store.messagesFor(event.threadId), host.languageOfPerson(cardAnswerer))) || "Your bot has a question";
        } catch { return "Your bot has a question"; }
      };
      const plainWords = permission ? host.serverApprovalWords(host.languageOfPerson(cardAnswerer)) : undefined;
      const declaredProduct = permission ? host.declaredToolProduct(asker?.id, event.mcpTool ?? event.tool ?? "", event.input) : undefined;
      const plain = plainWords ? approvalPlain({ botName: asker?.name, tool: event.mcpTool ?? event.tool, toolInput: event.input, detail: event.summary, ...(declaredProduct ? { hints: declaredProduct } : {}) }, plainWords) : undefined;
      // #4200: the held line follows the tool's own class (read, write, send)
      const toolClass = !permission ? undefined : plain?.risk === "read" ? "read" as const
        : event.outbound === true || host.isOutboundTool(event.mcpTool ?? event.tool) ? "send" as const : plain?.risk ? "write" as const : undefined;
      const heldNoteContext = { ...heldContext, ...(toolClass ? { toolClass } : {}) };
      // An AI client's hidden conversation (#291) is not in anyone's sidebar:
      // its approval still reaches the person, and is declined when nobody
      // answers in time instead of holding the turn forever.
      const hiddenApproval = Boolean(permission && event.requestId && host.notificationInHiddenThread(event.threadId));
      // a routine run's card waits as long as the engine does (2 h), not the AI-client 15 minutes
      const hiddenApprovalTtl = host.routineApprovalWaitMs(event.threadId) ?? host.HIDDEN_APPROVAL_TTL_MS;
      // #1905 (2026-11-02): a may-I the model poses through its own question
      // tool ("Should I continue?", "May I contact the verifier?") under
      // Full access is the person's own answer already: the recommended
      // option, the first one, is given back and the turn goes on. A real
      // decision, a form of several questions, a multi-select and a fact
      // only the person can supply keep their card (full-access-gate.ts).
      // A harness ask (ask_choice) has this same reading in createChoiceCard,
      // and a Yes/No on "A, or B?" keeps its card on both (#2911,
      // fullAccessChoiceAnswer reads choiceOptionsFor).
      // #4490: a badly made card is sent back below, never answered for the person
      // #4490: an engine's own question that breaks the card rules is sent
      // back once per turn with how to ask again; the next one of the same
      // turn, or one that cannot be sent back, is shown as asked
      const rawMismatch = event.sentBackFailed ? undefined : nativeChoiceMismatch(event, questions, permission);
      const badCard = Boolean(rawMismatch?.startsWith("Card refused"));
      // personOnly (a connected server's form): never sent back with a note, never answered by Full access
      const sendBackTo = rawMismatch && asker && event.requestId && !guestDriven && !event.harnessAsk && !event.personOnly
        ? (event.providerInstanceId ? host.registry.get(event.providerInstanceId) : host.registry.get(asker.modelSelection.instanceId))
        : undefined;
      // the turn's number; with none, the request itself, so each new
      // question still gets its one refusal
      const generation = host.activeInternalGenerationByThread?.get?.(event.threadId);
      const turnKey = generation ? `${event.threadId}:${generation}` : `${event.threadId}:request:${event.requestId}`;
      const mismatch = badCard && !(sendBackTo && cardRefusalTurns.refuse(turnKey)) ? undefined : rawMismatch;
      if (!permission && asker && event.requestId && !guestDriven && !event.harnessAsk && !event.personOnly && !badCard) {
        const single = questions?.length === 1 ? questions[0] : undefined;
        const choice = single
          ? { ...(single.header ? { title: single.header } : {}), question: single.question, options: single.options.map((option) => option.label) }
          : !questions && event.choices?.length ? { question: event.summary, options: event.choices } : undefined;
        const answered = choice && single?.multiSelect !== true ? host.fullAccessChoiceAnswer(effectiveApprovalMode, choice) : null;
        if (answered && choice) {
          const instance = event.providerInstanceId ? host.registry.get(event.providerInstanceId) : host.registry.get(asker.modelSelection.instanceId);
          const requestId = event.requestId;
          const line = host.fullAccessChoiceLine(asker.name, choice.question, answered.choice);
          // full-access: question
          const settled = pushMessage({
            role: "bot", kind: "options",
            card: { title: questionTitle(), subtitle: choice.question, options: choice.options, requestType: "question", ...(event.heldItemId ? { heldItemId: event.heldItemId } : {}), answered: "answer", answeredText: answered.choice, autoApplied: true },
          });
          void (async () => {
            const outcome = instance ? await instance.adapter.respondToRequest(event.threadId, requestId, { behavior: "answer", message: answered.choice }).catch(() => "unavailable" as const) : "unavailable";
            if (outcome !== "answered") {
              host.store.patchMessage(event.threadId, settled.id, { card: { title: questionTitle(), subtitle: choice.question, options: choice.options, requestType: "question", expired: true } });
              pushMessage({ role: "bot", kind: "activity", tool: { name: "Full access could not deliver the answer to the engine; retry the task after reconnecting.", ok: false } });
              return;
            }
            pushMessage({ role: "bot", kind: "activity", tool: { name: line, ok: true, autoApproval: { source: "full-access" } } });
            appendDecision(host.DATA_DIR, {
              threadId: event.threadId, requestId, botId: asker.id, botName: asker.name,
              tool: event.tool, summary: line, decision: "auto-approved", source: "full-access",
            });
          })().catch(() => console.error("[approval] Could not record a question Full access answered."));
          return;
        }
      }
      // #2909: a Yes / No on "A or B?" (or on an open question) from the
      // engine's own question tool cannot be answered by a tap: the same
      // rule as ask_choice (shared/options-card.ts). The engine gets the
      // reason back and asks again with the alternatives as options; the
      // chat shows that it happened (nothing invisible).
      if (mismatch && sendBackTo) {
        const instance = sendBackTo;
        {
          const requestId = event.requestId;
          void (async () => {
            const outcome = await instance.adapter
              .respondToRequest(event.threadId, requestId, { behavior: "answer", message: sentBackAnswer(mismatch, questions) })
              .catch(() => "unavailable" as const);
            // #4490: a badly made card is sent back with how to ask again
            const brokenRule = /^Card refused \(rule ([a-z-]+)/.exec(mismatch)?.[1];
            pushMessage({
              role: "bot", kind: "activity",
              tool: outcome === "answered"
                ? { name: brokenRule ? `Question sent back to the bot to ask again properly (${brokenRule}).` : "Question sent back: its options did not match it (Yes / No on a pick between alternatives).", ok: true }
                : { name: brokenRule ? "A badly made question could not be sent back to the engine; it is shown as asked." : "A question with options that did not match it could not be sent back to the engine; it is shown as asked.", ok: false },
            });
            // never a turn left with no card and no answer: shown as asked
            if (outcome !== "answered") presentRequestOpened({ ...event, sentBackFailed: true }, ctx, host, s);
          })().catch(() => console.error("[approval] Could not send back a mismatched question."));
          return;
        }
      }
      // full-access: tool-approval
      const message = pushMessage({
        role: "bot",
        kind: "options",
        card: {
          title:
            permission && event.approvalScope === "local-computer"
              ? "Local computer approval"
              : permission
                ? "Approval needed"
                // #4490: a form's own title says what is asked and by which routine
                : (event.harnessAsk || event.personOnly) && typeof event.askTitle === "string" && event.askTitle.trim() ? event.askTitle.trim() : questionTitle(),
          subtitle: event.summary,
          options: event.choices?.length ? event.choices : permission ? ["Allow", "Deny"] : [],
          requestId: event.requestId,
          requestType: permission ? "permission" : "question",
          // #4205, #4219: a keyed ask_choice card's key, hold and addressee
          ...(!permission && event.harnessAsk && event.askCard ? askCardFields(event.askCard) : {}),
          tool: permission ? event.tool : undefined,
          // D-20261215-013: the call row this ask holds, so the card is paired with it by id
          ...(permission && event.heldItemId ? { heldItemId: event.heldItemId } : {}),
          toolInput: permission ? event.input : undefined,
          // M-20261210-001: an argument that is the id of a record the turn's person read here
          ...(permission ? approvalRecordTexts(event, host, asker ?? bot) : {}),
          // 2026-10-27: the product the server declared for this tool, so
          // the card names it (shared/approval-describe.ts productFor)
          ...(permission && declaredProduct ? { toolHints: declaredProduct } : {}),
          questionRequest: questions
            ? { version: 1, questions, ...(event.origin === "output" ? { origin: "output" as const } : {}) }
            : undefined,
          ...(event.pageTargetChoice ? { pageTargetChoice: event.pageTargetChoice } : {}),
          // a connected server's form: the person's refusal goes back as a refusal (bots-messages-respond.ts)
          ...(!permission && event.personOnly ? { personOnly: true as const } : {}),
          commandAllowlist: command ?? undefined,
          ...(!alwaysHolds ? {} : gateAllowKey && !strictCard && grantsOffered && !guestDriven && !gateGrantBlocked ? { allowKey: gateAllowKey } : toolAllowKey ? { allowKey: toolAllowKey } : {}),
          // Provider-owned session grants remain separate from exact commands.
          // a member's bot is approved one action at a time: a session rule
          // (Claude's own suggestion) could reach past its workspace, except
          // in the person's own sandbox (grantsOffered, #1098). Never on
          // a guest's turn either: an "always" for it would outlive it.
          // Review of #943: never on an outward call (a send, an engine
          // connector's write): each one is approved on its own card.
          allowSession: permission && alwaysHolds && event.allowSession && !event.requiresExplicitApproval && !strictCard && grantsOffered && !guestDriven && !destinationAnswerer && !foreignDestination && safetyEffect?.kind !== "hold"
            && event.outbound !== true && !host.isOutboundTool(event.mcpTool ?? event.tool) ? true : undefined,
          ...(adminApproval ? { adminApproval: true } : {}),
          // #4449: why it waits, so the waiting line says the true reason
          // (engine-access.ts MEMBER_ADMIN_REASONS); a client that does not
          // know the field keeps its own line
          ...(adminApproval && adminReason ? { adminReason } : {}),
          ...(destinationAnswerer ? { destinationAnswerer } : {}),
          ...(serverCommandHolder ? { serverCommandHolder: true } : {}),
          ...(ownSandboxCall ? { ownSandbox: true } : {}),
          // who will answer it, for the member's waiting line
          ...(adminApproval && host.orgAdminNames().length ? { adminNames: host.orgAdminNames() } : {}),
          // The text stays for cards saved before heldCode existed, and for
          // clients that do not know the key yet.
          // An engine connector's call whose arguments the engine did not
          // send says so (review of #943).
          held: permission && event.engineConnector === true && !event.input ? HELD_NOTE["approval.held.connectorNoDetails"] : approvalHeldReason(heldNoteContext),
          heldCode: permission && event.engineConnector === true && !event.input ? "approval.held.connectorNoDetails" : approvalHeldNote(heldNoteContext),
          approvalScope: event.approvalScope,
          // action and locale: a phone words its own heading ("Nova wants
          // to {action}") when the card is in its reader's language (#426)
          ...(plain ? { plain: { title: plain.title, line: plain.line, action: plain.action, locale: plainWords?.locale ?? "en", ...(plain.risk ? { risk: plain.risk } : {}) } } : {}),
          ...(permission && event.mcpTool ? { mcpTool: event.mcpTool } : {}),
          ...(ownerRuleCandidate ? { ownerRule: ownerRuleCandidate } : {}),
          ...(ownerRuleFolderCandidate ? { ownerRuleFolder: ownerRuleFolderCandidate } : {}),
          ...(ownerRuleToolCandidate ? { ownerRuleTool: ownerRuleToolCandidate } : {}),
          // the person's own "Ask first" rule held it: the line names it
          ...(permission && owner?.kind === "card" && owner.reason === "ask-rule" && owner.rule ? { heldRule: { description: owner.rule.description.slice(0, 200) } } : {}),
          // the rule notice: an ask rule held this card, or an allow rule
          // matched without covering its risk class
          ...(permission && customNotice && (customNotice.outcome === "held" || customNotice.outcome === "risk") ? { customRule: customNotice } : {}),
          // "Toujours permettre ceci": never on an admin card, a guest's
          // turn, a safety hold, a sandbox widening or under an ask rule
          ...(permission && alwaysHolds && customReview && !adminApproval && !guestDriven && safetyEffect?.kind !== "hold" && !event.requiresExplicitApproval && customDecision?.kind !== "ask"
            ? (() => {
              const candidate = customRuleCandidate(customReview.facts, host.languageOfPerson(cardAnswerer), serverHome(), host.ruleProductsOf(asker?.id));
              return candidate ? { customRuleCandidate: candidate } : {};
            })()
            : {}),
          ...(hiddenApproval
            ? { expiresAt: Date.now() + hiddenApprovalTtl }
            : (() => {
              // #10228: an engine that arms its own wait (the Claude broker's
              // 15 minutes) says so; the card counts down to the deadline
              // that really applies, not the inbox policy's days.
              const armed = typeof event.approvalTimeoutMs === "number" && Number.isFinite(event.approvalTimeoutMs) && event.approvalTimeoutMs > 0 ? event.approvalTimeoutMs : null;
              if (armed !== null) return { expiresAt: Date.now() + armed };
              // #1940: every inbox card carries expiresAt so clients see when it leaves.
              const days = host.pendingExpireDaysForThread(event.threadId);
              const at = host.pendingApprovalExpiresAt(Date.now(), days);
              return at !== null ? { expiresAt: at } : {};
            })())
        }
      });
      if (event.requestId) host.askMessageByRequest.set(`${event.threadId}:${event.requestId}`, message.id);
      if (permission && event.requestId) keepWaitingCall(event.threadId, event.requestId, { tool: event.mcpTool ?? event.tool ?? "", input: event.input, cwd: event.command?.cwd, inputDigest: event.inputDigest });
      // A repeat gets its own banner and answer. Only its sound is redundant.
      const silentRepeat = asker && repeatsWaitingCard(host, asker, event.threadId, message);
      // 2026-10-19: a card in a bot-to-bot conversation refreshes the bot's
      // waitingApprovals, even when the conversation already waited on an
      // earlier card (no activity change, so no bot frame otherwise).
      if (asker && event.threadId) {
        const opener = host.store.taskByThread(asker.id, event.threadId)?.openedBy?.botId;
        const fresh = opener && opener !== asker.id ? host.store.bot(asker.id) : undefined;
        if (fresh) host.broadcast({ kind: "bot", bot: host.wireBot(fresh) });
      }
      if (hiddenApproval && asker) host.scheduleApprovalExpiry({
        threadId: event.threadId, requestId: event.requestId!, messageId: message.id,
        instanceId: event.providerInstanceId ?? asker.modelSelection.instanceId, botId: asker.id, botName: asker.name
      }, hiddenApprovalTtl);
      if (command && asker && event.requestId) host.pendingCommandRules.set(`${event.threadId}:${event.requestId}`, { botId: asker.id, candidate: command });
      // Every card that reaches a human is a decision too: "the provider
      // left this for you, in this mode". `question` marks the cards no
      // rule may ever answer; a permission card without a verdict (no known
      // asker, or no requestId to answer through) can only mean nothing was
      // granted.
      appendDecision(host.DATA_DIR, {
        threadId: event.threadId,
        requestId: event.requestId,
        botId: asker?.id,
        botName: asker?.name,
        tool: event.tool,
        summary: event.summary,
        decision: "card-shown",
        source: !permission ? "question" : verdict ? verdict.source : "no-grant",
        // 2026-10-26 (Journal): the rule that kept the card, and what a
        // rule test reads of the call
        ...(verdict && "rule" in verdict && typeof verdict.rule === "string" ? { rule: verdict.rule }
          : verdict?.source === "custom-rule-ask" && customDecision?.kind === "ask" ? { rule: customDecision.rule.id } : {}),
        ...(customCall ? { call: decisionCall(customCall) } : {}),
        origin: !permission && event.origin === "output" ? "output" : undefined,
        unattended: unattended || undefined
      });
      // Notify from HERE, not from a separate subscriber on request.opened:
      // this is the branch where a card actually reached a human. Anything
      // Full access answered took the early return above and never buzzes.
      // 2026-10-21 (the reference design parity A1, extended by A1b: comme Grok): a
      // card the matcher left is judged by the model reviewer, including a
      // routine, a webhook and another bot. The action stays untrusted
      // data. A guest, an admin card, a hold, a sandbox widening, a
      // question, a security key, an owner ask rule and an email draft stay
      // with the person. While it judges, the card says so and nobody is
      // notified yet.
      const modelReview = Boolean(asker && event.requestId && customReview && customDecision && modelReviewCardEligible({
        permission, requestId: true, reviewed: true,
        decision: customDecision.kind === "none" && customDecision.riskBlocked ? "blocked" : customDecision.kind,
        questions: Boolean(questions), strictCard, guest: guestDriven && !outsideWordRules, adminApproval,
        hold: safetyEffect?.kind === "hold", explicitApproval: event.requiresExplicitApproval === true,
        ownerCall: Boolean(ownerCall), stepUp: ownerStepUp.length > 0, originRefused: ownerOriginRefused,
        emailDraft: Boolean(emailDraftRequest),
        // asked by email or by text, with a rule in words that says it answers there: read as in the person's own turn
        ...(owner ? { owner: { kind: owner.kind, ...("reason" in owner ? { reason: outsideWordRules && owner.reason === "unproven" ? "no-rule" : owner.reason } : {}) } } : {})
      }));
      if (asker) {
        const card = host.store.messagesFor(event.threadId).find((candidate) => candidate.id === message.id)?.card;
        if (card && !card.answered && !card.expired && !card.dismissed) {
          const tellThePerson = () => {
            const notification = host.originApprovals.notificationFor(event.threadId, message.id);
            if (!notification) return;
            // the bot is not working now. it is waiting on a person; #4205: a
            // card raised with wait false holds nothing, the conversation's
            // turn state included (openQuestionCard skips it too)
            const holds = card.noHold !== true;
            if (bot && holds) host.store.setTaskActivity(bot.id, event.threadId, "waiting-on-you");
            // A routine run's card waits in its hidden task: its one message in
            // the person's conversation says so and opens the run (2026-10-22).
            const waitingRun = routineRun ? host.routines?.runForThread(event.threadId) : null;
            if (waitingRun?.status === "waiting") host.syncRoutineRunToSource(waitingRun);
            else if (!bot && asker.busy && holds) host.store.setActivity(asker.id, "waiting-on-you");
            if (event.requestId) host.showWaitingOnPersonChip(event.threadId, event.requestId, asker, permission ? "approval" : "answer");
            const notificationThread = notification.threadId;
            const notificationBot = (notificationThread !== event.threadId && host.store.botByThread(notificationThread))
              || (routineRun && host.routineSourceOwner(routineRun)?.bot) || asker;
            const notificationRequest = notification.requestId;
            // A peer view routes back to the execution; routines keep their
            // execution thread (#1743). Allow and withdrawal use the same address.
            // #2909: what the person reads before choosing, from the card itself
            const words = questionNotificationWords({
              permission, asker: asker.name, routed: notificationBot.name,
              summary: event.summary, plain, questions, options: card.options,
            });
            // #4219: a keyed card of a room reaches its people, or its
            // addressee alone, even with the room closed
            const roomAudience = !permission && notificationThread === event.threadId ? host.roomAskAudienceFor?.(event.threadId, card) : undefined;
            const roomGroup = roomAudience ? host.store.groupByThread(event.threadId) : undefined;
            const note = deliverableNotification(
              permission ? "approval" : "question",
              notificationBot,
              notificationThread,
              words.line,
              {
                ...(roomGroup ? { group: { id: roomGroup.id, name: roomGroup.name } } : {}),
                ...(notificationBot.avatarUrl ? { avatarUrl: notificationBot.avatarUrl } : {}),
                ...(words.title ? { title: words.title } : {}),
                ...(notificationRequest ? { requestId: notificationRequest } : {}),
                // Allow on the phone opens Sagax: this class needs the person's key.
                ...(permission && ownerStepUp.length > 0 ? { needsKey: true } : {}),
                // a question's own choices: the banner's buttons on the phone and the watch
                ...(!permission && card.options?.length ? { choices: card.options } : {}),
                ...(words.choiceLabels ? { choiceLabels: words.choiceLabels } : {}),
                ...(words.choiceDetails ? { choiceDetails: words.choiceDetails } : {}),
                context: words.context,
                // the tap opens the chat on this card: the card itself, or its
                // view in the chat the banner opens (a peer or a routine's owner)
                ...(notification.messageId ? { cardId: notification.messageId } : {}),
              },
            );
            // #4238: a card raised quiet shows and waits without ringing.
            const delivered = note && roomAudience ? { ...note, audience: roomAudience } : note;
            if (event.quietAsk !== true) {
              host.notify(silentRepeat && delivered ? { ...delivered, silent: true } : delivered);
            }
          };
          const clearReviewing = () => {
            const row = host.store.messagesFor(event.threadId).find((candidate) => candidate.id === message.id);
            if (!row?.card?.reviewing) return row?.card;
            const { reviewing: _reviewing, ...rest } = row.card;
            host.store.patchMessage(event.threadId, row.id, { card: rest });
            return host.store.messagesFor(event.threadId).find((candidate) => candidate.id === message.id)?.card;
          };
          if (!modelReview || !event.requestId || !customReview || !customDecision) {
            tellThePerson();
          } else {
            host.store.patchMessage(event.threadId, message.id, { card: { ...card, reviewing: true } });
            const finishReview = (verdict: { kind: string }) => {
              const open = clearReviewing();
              if (!open || open.answered || open.answeredBy || open.dismissed || open.expired) return;
              if (verdict.kind !== "none" && verdict.kind !== "ask") return;
              tellThePerson();
            };
            void host.customRulesModel.reviewCard({
              threadId: event.threadId, requestId: event.requestId, botId: asker.id,
              instanceId: event.providerInstanceId ?? asker.modelSelection.instanceId,
              rules: outsideWordRules ?? host.customRules.rulesOf(cardAnswerer, asker.id), local: customDecision, facts: customReview.facts,
              ...(outsideWordRules ? {} : { startedBy: host.turnStartFor(event.threadId) }),
              call: { tool: event.mcpTool ?? event.tool, ...(typeof event.input === "string" ? { input: event.input } : {}), summary: event.summary },
              language: host.languageOfPerson(cardAnswerer)
            }).then(finishReview, () => finishReview({ kind: "none" }));
          }
        }
      }
}

/** #2909: why an engine's single question cannot be answered by its own
 * options (Yes / No on "A or B?"), or undefined. A permission, a form of
 * several questions and a multi-select are never sent back. */
export function nativeChoiceMismatch(event: any, questions: any[] | undefined, permission: boolean): string | undefined {
  if (permission) return undefined;
  if (questions) {
    // #4490: one question per control, never a wall of text
    const broken = nativeCardRuleBreak(questions.map((question: any) => ({
      question: String(question?.question ?? ""),
      options: (question?.options ?? []).map((option: any) => ({ label: String(option?.label ?? "") })),
    })));
    if (broken) return cardRefusalText(broken, "native");
    if (questions.length !== 1 || questions[0]?.multiSelect === true) return undefined;
    const single = questions[0];
    const options = (single.options ?? []).map((option: any) => String(option?.label ?? "")).filter(Boolean);
    return options.length >= 2 ? choiceQuestionMismatch(String(single.question ?? ""), options) : undefined;
  }
  const choices = Array.isArray(event.choices) ? event.choices.map(String).filter(Boolean) : [];
  const broken = typeof event.summary === "string" && event.summary.trim()
    ? nativeCardRuleBreak([{ question: event.summary, options: choices.map((label: string) => ({ label })) }])
    : null;
  if (broken) return cardRefusalText(broken, "native");
  return choices.length >= 2 ? choiceQuestionMismatch(String(event.summary ?? ""), choices) : undefined;
}

/** #4490: what the engine reads for a question sent back. A set answers its
 * first question with the reason (an engine files a set's answer per
 * question, so a flat text would reach none of them). */
export function sentBackAnswer(reason: string, questions: readonly AskQuestion[] | undefined): string {
  const text = `Sagax: not asked. ${reason}`;
  if (!questions || questions.length < 2) return text;
  return formatQuestionAnswers(questions, questions.map((_, index) => [index === 0 ? text : "Sagax: not asked (see the first answer)."]));
}

/** #3150: the language a question card's title is worded in: the language
 * of the person's last line in the conversation, else their own setting. */
export function questionCardLanguage(messages: readonly { role?: string; kind?: string; text?: string }[] | undefined, preferred: string | null | undefined): string {
  return turnLanguage(lastPersonText(messages ?? []), preferred);
}
