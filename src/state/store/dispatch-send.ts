import { followUpSuggestions } from "@/lib/follow-up-preference";
import type { Action, Bot, OptionCardData } from "./model";
import { api } from "./api";
import { refreshEmailSender } from "@/lib/email-approval";
import { readableError } from "@/lib/plain-error";
import { singleStreamTurnField } from "@/lib/thread-preferences";
import { noteNewChatTopic } from "@/lib/fresh-topic";
import { beginLocalSend, claimInFlightSend, finishSend } from "@/lib/send-cancel";
import { restoreComposerDraft } from "@/lib/drafts";
import { answerResponse, cardAnswerOpen, dismissResponse } from "@/lib/card-answer";
import { activeLocale, t } from "@/lib/i18n";
import { trackFeatureUsed } from "@/lib/insights";
import { clientTurnVia } from "@/lib/turn-via";
import { voiceCallId } from "@/lib/call";
import { devPodsTurnField } from "@/components/dev-pods/prefs";
import { teamMemorySettled } from "@/lib/team-memory-settled";
import { proactiveProposalBody } from "../../../shared/proactive-proposal";
import { isFirstRunQuizCard } from "../../../shared/options-card";
import { reviewedSkillSha256, skillRequestBehavior } from "../../../shared/skill-request";
import { terminalRequestBehavior } from "../../../shared/terminal-request";
import { meetingRequestBehavior } from "../../../shared/meeting-request";
import { phoneCallConsentBehavior } from "../../../shared/phone-call-consent";
import type { DispatchEnv } from "./dispatch-types";
import { forgetQuestionDraft } from "@/lib/question-drafts";

/** The fresh topic creations a message waits on (makeFreshTopic). */
const freshTopicsSent = new WeakSet<Promise<string>>();

export function dispatchSendEffects(action: Action, env: DispatchEnv): void {
  const {
    rawDispatch, stateRef, showError, botPatchQueue, threadPages, freshTopicsCreating, navigation,
    cardTarget, persistCard, waitForExecutionSettings, dispatch, executionBotsBeforeAction,
    quizBeforeSend, freshSendBefore, botBeforeSend, leafBeforeEdit,
  } = env;
  // The fresh topic of a bot made on the server (src/lib/fresh-topic.ts):
  // at New topic (createFreshTopic) or with the first message, once. `sent`
  // marks a creation a message waits on.
  const makeFreshTopic = (botId: string, sent: boolean): Promise<string> => {
    const pending = freshTopicsCreating.get(botId);
    if (pending) {
      if (sent) freshTopicsSent.add(pending);
      return pending;
    }
    // asked for (New chat), not put there by coming back
    const askedNewChat = stateRef.current.freshTopic[botId]?.auto === false;
    const covered = stateRef.current.freshTopic[botId]?.threadId;
    const revision = (navigation.get(botId) ?? 0) + 1;
    navigation.set(botId, revision);
    const creating: Promise<string> = botPatchQueue.flush(botId)
      .then(() => api<{ bot: Bot; task?: { threadId?: string } }>(`/api/bots/${botId}/tasks`, { method: "POST", body: JSON.stringify({ stream: true }) }))
      .then((r) => {
        const created = r?.task?.threadId ?? r?.bot?.threadId;
        if (!r?.bot || !created) throw new Error(t("stream.freshFailed"));
        // Back pressed while New topic was being made, nothing sent: the
        // person is on the topic they went back to, the empty one goes.
        const draft = stateRef.current.freshTopic[botId];
        if (!freshTopicsSent.has(creating) && created !== covered && (!draft || draft.threadId !== covered)) {
          dispatch({ type: "deleteTask", botId, threadId: created });
          return created;
        }
        if (Array.isArray(r.bot.messages)) threadPages.set(r.bot.threadId, { messages: r.bot.messages, hasMore: r.bot.hasMore, activeLeafId: r.bot.activeLeafId, at: Date.now() });
        // New chat: the topic opens on its own, never under the
        // earlier ones drawn back above it (src/lib/fresh-topic.ts).
        if (askedNewChat) noteNewChatTopic(created);
        if (navigation.get(botId) === revision) dispatch({ type: "taskSwitched", bot: r.bot });
        rawDispatch({ type: "freshTopic", botId, threadId: null });
        return created;
      })
      .finally(() => freshTopicsCreating.delete(botId));
    if (sent) freshTopicsSent.add(creating);
    freshTopicsCreating.set(botId, creating);
    return creating;
  };
  switch (action.type) {
        case "createFreshTopic": {
          // Only an asked-for New topic still drawn: a return after a while
          // stays a draft until the person writes (src/lib/fresh-topic.ts).
          if (stateRef.current.freshTopic[action.botId]?.auto !== false) break;
          // A failure leaves the draft: the first message makes it then.
          makeFreshTopic(action.botId, false).catch(() => {});
          break;
        }
        case "send": {
          // persist through the existing card route so an older server that
          // does not auto-dismiss still hides the quiz on this client
          if (quizBeforeSend) persistCard(action.botId, quizBeforeSend.id, { dismissed: true });
          // The first message of a fresh topic (src/lib/fresh-topic.ts): the
          // server creates the topic now unless New topic already did, then
          // the message goes there.
          if (freshSendBefore) {
            const { replyToId: _reply, ...rest } = action;
            // A second message typed while the topic is being made waits
            // for it and goes there too: one topic, never two.
            const creating = makeFreshTopic(action.botId, true);
            creating
              .then((threadId) => dispatch({ ...rest, threadId }))
              .catch((error) => {
                if (action.onError?.(readableError(error), error) !== true) showError(error);
              });
            break;
          }
          const threadId =
            action.threadId ?? stateRef.current.bots.find((bot) => bot.id === action.botId)?.threadId;
          const sendId = action.sendId ?? crypto.randomUUID();
          beginLocalSend(sendId, action.fromMessageBox === true);
          // words typed to a bot that is on a voice call are a call turn too:
          // its answer is read aloud like the rest of the call
          const liveCallId = voiceCallId(action.botId, threadId);
          const voiceCall = action.voiceCall ?? (liveCallId ? { callId: liveCallId } : undefined);
          // a goal was set: a product entry point, a catalog name only
          if (action.mode === "goal") trackFeatureUsed("goals");
          // on a call, words said or typed while the bot works join its turn
          const busyMode = voiceCall ? undefined : action.busyMode;
          void waitForExecutionSettings(botBeforeSend ? [botBeforeSend] : [], threadId)
            .then(() => {
              if (!claimInFlightSend(sendId)) {
                if (threadId) rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId });
                // only words that left the message box go back into it
                if (action.fromMessageBox) restoreComposerDraft(`bot:${action.botId}:${threadId ?? ""}`, { text: action.text, attachments: [] });
                return null;
              }
              return api(`/api/bots/${action.botId}/messages`, {
                method: "POST",
                body: JSON.stringify({ text: action.text, replyToId: action.replyToId, threadId, sendId, typed: action.typed === true, ...(action.pressedOn ? { pressedOn: action.pressedOn } : {}), via: clientTurnVia(), lang: activeLocale(), followUpSuggestions: followUpSuggestions.get(), ...(action.mode === "goal" ? { mode: "goal" } : {}), ...(voiceCall ? { voiceCall } : {}), ...(busyMode === "auto" ? { routeWhileBusy: true } : busyMode ? { busyMode } : {}), ...(action.dataContext ? { dataContext: action.dataContext } : {}), ...(action.browserPage ? { browserPage: action.browserPage } : {}), ...(typeof action.perspicaxRole === "string" ? { perspicaxRole: action.perspicaxRole } : {}), ...devPodsTurnField(), ...singleStreamTurnField() }),
              });
            })
            .then((body) => {
              if (body === null) return;
              action.onSent?.(body);
              if (body?.message && typeof body.threadId === "string") {
                rawDispatch({ type: "messageAdded", threadId: body.threadId, message: body.message });
              }
              if (
                body?.queued &&
                typeof body.threadId === "string" &&
                typeof body.queueId === "string"
              ) {
                rawDispatch({
                  type: "optimisticMessageRemoved",
                  threadId: body.threadId,
                  sendId,
                });
                rawDispatch({
                  type: "pendingQueued",
                  threadId: body.threadId,
                  queueId: body.queueId,
                  text: action.text,
                  reason: body.reason === "capacity" || body.reason === "group-turn" || body.reason === "restart" ? body.reason : undefined,
                });
              }
            })
            .catch((error) => {
              if (threadId) {
                rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId });
              }
              // #5954: the caller owns the retry, so it gets the line it shows
              // where the words came back, and the failure behind it.
              if (action.onError?.(readableError(error), error) !== true) showError(error);
            })
            .finally(() => finishSend(sendId));
          break;
        }
        case "stopParallelTask":
          api(`/api/bots/${action.botId}/parallel/${action.threadId}/stop`, { method: "POST", body: "{}" }).catch(showError);
          break;
        case "editMessage": {
          const threadId =
            action.threadId ?? stateRef.current.bots.find((bot) => bot.id === action.botId)?.threadId;
          const sendId = action.sendId ?? crypto.randomUUID();
          void waitForExecutionSettings(executionBotsBeforeAction, threadId)
            .then(() => api(`/api/bots/${action.botId}/messages/${action.messageId}/edit`, {
              method: "POST",
              body: JSON.stringify({ text: action.text.trim(), threadId, sendId, typed: action.typed === true, followUpSuggestions: followUpSuggestions.get(), ...devPodsTurnField(), ...singleStreamTurnField() }),
            }))
            .then((body) => {
              // the POST may beat its SSE frames; fold the fork either way
              if (body?.message && threadId) {
                rawDispatch({ type: "messageAdded", threadId, message: body.message });
              }
            })
            .catch((error) => {
              if (threadId) {
                rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId, restoreLeafId: leafBeforeEdit });
              }
              showError(error);
            });
          break;
        }
        case "switchBranch":
          api(`/api/bots/${action.botId}/active-branch`, {
            method: "POST",
            body: JSON.stringify({ messageId: action.messageId, threadId: action.threadId }),
          }).catch(showError);
          break;
        case "decideRequest": {
          // #10169: saying no settles the card at the click, whatever else the
          // answer path would wait for; a server that does not take it gives
          // the card back and says why (the bot is still waiting on it).
          if (action.behavior === "deny") {
            if (action.settle) {
              rawDispatch({ type: "cardSettled", threadId: action.threadId, requestId: action.requestId, patch: action.settle });
            }
            api(`/api/threads/${action.threadId}/respond`, {
              method: "POST",
              body: JSON.stringify({
                requestId: action.requestId,
                behavior: "deny",
                message: action.message,
              }),
            }).catch((error) => {
              // 409: settled elsewhere, the server's own patch says how. An email
              // whose sender just changed waits on under a new id: its card
              // is the same one, and takes its answers back.
              if ((error as { status?: number })?.status === 409) return void action.onError?.(readableError(error), true);
              if (action.settle) {
                const settle = Object.fromEntries(Object.keys(action.settle).map((key) => [key, undefined]));
                rawDispatch({ type: "decideFailed", threadId: action.threadId, requestId: action.requestId, settle, ...(action.resumes ? { resumes: true } : {}) });
              }
              showError(error);
              action.onError?.(readableError(error));
            });
            break;
          }

          const respond = () =>
            api(`/api/threads/${action.threadId}/respond`, {
              method: "POST",
              body: JSON.stringify({
                requestId: action.requestId,
                behavior: action.behavior,
                message: action.message,
                reviewedSha256: action.reviewedSha256,
                shown: action.shown,
                always: action.always,
                rememberCommand: action.rememberCommand,
                rule: action.rule,
                ...(action.ruleScope ? { ruleScope: action.ruleScope } : {}),
                // #4438: a question's answer: this device opens the place a
                // server card's choice names (the fix card's Open the routine)
                ...(action.behavior === "answer" ? { opens: true } : {}),
              }),
            });
          void waitForExecutionSettings(executionBotsBeforeAction, action.threadId)
            .then(async () => {
              if (action.alwaysAllow) {
                const { botId, key } = action.alwaysAllow;
                const bot = stateRef.current.bots.find((candidate) => candidate.id === botId);
                // Task grants stay with their conversation. A room's grant
                // belongs to the bot. Both append to the server's list.
                const task = !bot || bot.tasks?.some((entry) => entry.threadId === action.threadId)
                  || bot.waitingApprovals?.some((row) => row.threadId === action.threadId);
                await api(task ? `/api/bots/${botId}/always-allow` : `/api/bots/${botId}`, {
                  method: task ? "POST" : "PATCH",
                  body: JSON.stringify(task ? { threadId: action.threadId, allowKey: key } : { alwaysAllow: { add: key } }),
                });
              }
              const response = await respond();
              if (response?.skillReceipt) {
                rawDispatch({ type: "cardSettled", threadId: action.threadId, requestId: action.requestId, patch: response.skillReceipt });
              }
              if (response?.settlementPending && typeof response.message === "string") {
                showError(new Error(response.message));
              }
              openCardAnswer(response, dispatch);
            })
            .catch((error) => {
              // settled already, elsewhere: the card shows the real outcome
              const settled = teamMemorySettled(error);
              if (settled) {
                rawDispatch({ type: "cardSettled", threadId: action.threadId, requestId: action.requestId, patch: settled.card });
                showError(settled.text);
                action.onError?.(settled.text, true);
                return;
              }
              if (error?.body?.code === "sender_not_verified") refreshEmailSender(action.requestId);
              // A settings flush failure deliberately stops the response;
              // otherwise it could resume work under a stale approval level.
              showError(error);
              if (action.settle || action.resumes) {
                const reopen: Partial<OptionCardData> | undefined = action.settle ? Object.fromEntries(Object.keys(action.settle).map((key) => [key, undefined])) : undefined;
                if (reopen && (action.rule === "allow" || action.alwaysAllow)) reopen.ruleSaveError = readableError(error);
                rawDispatch({ type: "decideFailed", threadId: action.threadId, requestId: action.requestId, ...(reopen ? { settle: reopen } : {}), ...(action.resumes ? { resumes: true } : {}) });
              }
              action.onError?.(readableError(error), undefined, refusedByServer(error));
            });
          break;
        }
        case "answerCard": {
          const { host, card, inRoom } = cardTarget(action);
          // #10169: the card folded at the click. When the server did not take
          // the answer it gets its buttons back (409: settled elsewhere, and
          // the server's own patch says how).
          const reopen = (error: unknown) => {
            const where = action.threadId ?? host?.threadId;
            if ((error as { status?: number })?.status === 409 || !where) return;
            if (card?.requestId) {
              rawDispatch({ type: "decideFailed", threadId: where, requestId: card.requestId, settle: { answered: undefined }, resumes: true });
              return;
            }
            const row = host?.messages.find((candidate) => candidate.id === action.messageId);
            if (row?.card && card?.proactiveProposal) rawDispatch({ type: "messagePatched", threadId: where, message: { ...row, card: { ...row.card, answered: undefined, answeredText: undefined } } });
          };
          // 2026-10-30: a proactive proposal answers on its own route: yes
          // starts the bot's wake, no closes the card; never a typed message
          if (card?.proactiveProposal && !inRoom) {
            api(`/api/bots/${action.botId}/proactive/${card.proactiveProposal.id}`, {
              method: "POST",
              // #3457: a choice card's yes carries its switches, so a watch
              // turned off in the details stays off
              body: JSON.stringify(proactiveProposalBody(card, action.answer, action.proactiveWatches)),
            }).catch((error) => {
              reopen(error);
              showError(error);
            });
            break;
          }
          void waitForExecutionSettings(executionBotsBeforeAction, action.threadId)
            .then(() => {
              if (card?.requestId && host) {
                // allow/deny for a permission, the chosen text for a question
                // — decided from the card, never from the label (see
                // card-answer.ts). By THREAD, so a card raised inside a room
                // answers the same way a 1:1 one does.
                const response = card.skillRequest
                  ? { behavior: skillRequestBehavior(action.answer) }
                  : card.terminalRequest
                    ? { behavior: terminalRequestBehavior(action.answer) }
                    : card.meetingRequest
                      ? { behavior: meetingRequestBehavior(action.answer) }
                      : card.phoneCallConsent
                        ? { behavior: phoneCallConsentBehavior(action.answer) }
                        : answerResponse(card, action.answer);
                return api(`/api/threads/${action.threadId ?? host.threadId}/respond`, {
                  method: "POST",
                  body: JSON.stringify({
                    requestId: card.requestId,
                    ...response,
                    reviewedSha256: response.behavior === "allow" && card.skillRequest
                      ? reviewedSkillSha256(card.skillRequest)
                      : undefined,
                    ...(card.terminalRequest && response.behavior === "allow" && action.terminalDestination
                      ? { terminalDestination: action.terminalDestination }
                      : {}),
                  }),
                }).then((reply) => {
                  if (reply?.skillReceipt) rawDispatch({
                    type: "cardSettled", threadId: action.threadId ?? host.threadId,
                    requestId: card.requestId!, patch: reply.skillReceipt,
                  });
                  openCardAnswer(reply, dispatch);
                });
              }
              if (inRoom) return;
              // #4475: the card is settled where it lives (its own thread)
              // before the pick goes out as the person's message, so the
              // turn that answer starts reads it answered and the bot's other
              // questions still open; a bot's question keeps its card with
              // the pick marked, only the first-run quiz is put away
              return persistCard(action.botId, action.messageId, { answered: action.answer, ...(isFirstRunQuizCard(card) ? { dismissed: true } : {}) }, action.threadId)
                .then(() => api(`/api/bots/${action.botId}/messages`, {
                  method: "POST",
                  body: JSON.stringify({ text: action.answer, typed: false, threadId: action.threadId, ...(action.sendId ? { sendId: action.sendId } : {}) }),
                }))
                .then((body) => {
                  // #4489: a quiz hides on the click. The answer is the person's
                  // message, drawn now, replaced by this row when it lands.
                  const where = action.threadId ?? host?.threadId;
                  if (action.sendId && body?.message && where) rawDispatch({ type: "messageAdded", threadId: where, message: body.message });
                });
            })
            .catch((error) => {
              // settled already, elsewhere: the card shows the real outcome
              const settled = teamMemorySettled(error);
              const threadId = action.threadId ?? host?.threadId;
              if (action.sendId && threadId) rawDispatch({ type: "optimisticMessageRemoved", threadId, sendId: action.sendId });
              if (settled && card?.requestId && threadId) {
                rawDispatch({ type: "cardSettled", threadId, requestId: card.requestId, patch: settled.card });
                showError(settled.text);
                return;
              }
              // #10169: the server did not take it: the card keeps its buttons
              reopen(error);
              showError(error);
            });
          break;
        }
        case "skipCard": {
          // #3471: folded at once; the server closes it as skipped and tells
          // the waiting bot. A card already closed elsewhere (409) keeps
          // the server's outcome; any other failure opens it again.
          const requestId = action.requestId;
          if (requestId) rawDispatch({ type: "cardSettled", threadId: action.threadId, requestId, patch: { answered: "skipped", skipped: true } });
          const request = action.proposal
            ? api(`/api/bots/${action.proposal.botId}/proactive/${action.proposal.id}`, { method: "POST", body: JSON.stringify({ skip: true }) })
            : requestId
              ? api(`/api/threads/${action.threadId}/respond`, {
                method: "POST",
                body: JSON.stringify({ requestId, behavior: action.tool ? "deny" : "answer", skip: true }),
              })
              : Promise.resolve();
          // #10167: skipped from any X, what was typed on it goes with it
          const forget = () => { if (requestId) forgetQuestionDraft(`${action.threadId}:${requestId}`); };
          request.then(forget, (error) => {
            if (teamMemorySettled(error) || (error as { status?: number })?.status === 409) return forget();
            if (requestId) rawDispatch({ type: "cardSettled", threadId: action.threadId, requestId, patch: { answered: undefined, skipped: undefined } });
            showError(error);
          });
          break;
        }
        case "dismissCard": {
          const { host, card, inRoom } = cardTarget(action);
          if (card?.requestId && host) {
            // a question is DECLINED rather than denied — the broker refuses
            // a deny on one (see card-answer.ts)
            api(`/api/threads/${action.threadId ?? host.threadId}/respond`, {
              method: "POST",
              body: JSON.stringify({ requestId: card.requestId, ...dismissResponse(card) }),
            }).catch(() => {});
          } else if (!inRoom) {
            persistCard(action.botId, action.messageId, { dismissed: true }, action.threadId);
          }
          break;
        }
  }
}

/** The server answered that it does not take this (a 4xx with words of its own): never a send that did not get there. */
function refusedByServer(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

/** #4438: a server card's choice the server did at once names the place
 * it opens on this device (the fix card's Open the routine: its page). The
 * request said `opens`, so the server's note already says it is open. */
function openCardAnswer(response: unknown, dispatch: DispatchEnv["dispatch"]): void {
  const open = cardAnswerOpen(response);
  if (open) dispatch({ type: "showRoutines", routineId: open.routineId, ...(open.botId ? { botId: open.botId } : {}) });
}
