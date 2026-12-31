// @ts-nocheck
/** dispatchSecretResume (#1388). Pure move from server/index.ts. */
import { isCustomSecret, savedSecretText } from "../host/custom-secrets.ts";
import { isTurnAdmissionBlocked } from "../turns/turn-dispatch-guard.ts";
import type { OutboundLayerStore } from "../outbound-features.ts";
import type { RoomWork } from "../turns/room-work-asker.ts";
import { PRODUCT_KEY_TARGET } from "../../shared/credential-request.ts";
type OutsideVoice = ReturnType<typeof import("./outsideVoice.ts").createOutsideVoice>;
export type Host = Record<string, any>;

export function createDispatchSecretResume(getHost: () => Host): any {
function dispatchSecretResume(entry: SecretResumeEntry) {
  const host = getHost();
  const owner = host.connectorThread(entry.botId, entry.threadId);
  if (!owner) return;
  const customCard = host.secretMessage(entry.botId, entry.threadId, entry.messageId)?.secret;
  const prompt = entry.prompt ?? (
    customCard?.target === PRODUCT_KEY_TARGET
      ? host.credentialUpdateText(entry.label, entry.outcome, customCard)
      : isCustomSecret(customCard)
      ? (entry.outcome === "provided"
        ? `Sagax secret update: ${savedSecretText(entry.label, host.customSecretVault.savedFor(entry.messageId))} Continue the task that paused for it.`
        : `Sagax secret update: the person declined to provide ${entry.label}. Continue without it if you can, or say briefly what you cannot do. Do not ask for it in chat.`)
      : (entry.outcome === "provided"
        ? `Sagax credential update: the user securely provided ${entry.label}. Continue the task that paused for it. You do not receive the secret and must not ask them to paste it into chat.`
        : `Sagax credential update: the user declined to provide ${entry.label}. Continue without it if possible, or briefly explain the limitation. Do not ask them to paste it into chat.`));
  if (!host.canAdmitDirectTurn(entry.botId, entry.threadId)) {
    host.pendingSecretResumes.set(`${entry.threadId}:${entry.messageId}`, entry);
    return;
  }
  if (owner.group) {
    const groupId = owner.group.id;
    const operation = host.beginGroupTurnOperation(groupId, entry.threadId, [entry.botId]);
    const previous = host.groupQueues.get(entry.threadId) ?? Promise.resolve();
    const next = previous.then(async () => {
      if (operation.cancelled) return;
      const current = host.connectorThread(entry.botId, entry.threadId);
      if (!current?.group) return;
      if (current.bot.busy) {
        host.pendingSecretResumes.set(`${entry.threadId}:${entry.messageId}`, entry);
        return;
      }
      host.botmailConfined.setOff({ confined: entry.confined }, entry.threadId);
      await host.runGroupMemberTurn(
        current.group.id,
        entry.threadId,
        entry.botId,
        0,
        new Set(),
        prompt,
        (message) => host.markSecretResumeFailed(entry.threadId, entry.messageId, message),
        () => operation.cancelled,
        () => host.groupProviderHandshakeStarted(operation),
        () => host.groupProviderHandshakeSettled(operation),
        undefined,
        undefined,
        undefined,
        0,
        entry.messageId,
      );
    });
    const tracked = next.finally(() => host.finishGroupTurnOperation(groupId, operation));
    host.groupQueues.set(
      entry.threadId,
      tracked.catch((error) => {
        host.markSecretResumeFailed(
          entry.threadId,
          entry.messageId,
          error instanceof Error ? error.message : String(error),
        );
      }),
    );
    return;
  }
  const speaker = host.threadContinuationSpeaker(entry.threadId);
  host.botmailConfined.setOff({ confined: entry.confined }, entry.threadId);
  void host.startTurn(entry.botId, prompt, {
    threadId: entry.threadId,
    cardContinuation: true, ...(entry.provenance ? { provenance: entry.provenance } : {}), ...(entry.confined ? { confined: entry.confined } : {}),
    onDispatchError: (message) => host.markSecretResumeFailed(entry.threadId, entry.messageId, message),
    ...(speaker ? { speaker } : {})
  }).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    if (isTurnAdmissionBlocked(error)) {
      host.pendingSecretResumes.set(`${entry.threadId}:${entry.messageId}`, entry);
    } else {
      host.markSecretResumeFailed(entry.threadId, entry.messageId, message);
    }
  });
}
  return dispatchSecretResume;
}

/** A call that ended, or a purchase, wakes the bot: as what the turn of its row was, however late, and as what was said on
 * a call with someone from outside the organization is (`called`: the number that was talked with; outsideVoice.ts). */
export function createWakeFromOutbound(getHost: () => Host, outsideVoice: OutsideVoice) {
  return (botId: string, threadId: string, messageId: string, prompt: string, called?: string): void => {
    const host = getHost();
    const confined = called === undefined ? undefined : outsideVoice({ from: called, numbers: [called] });
    const row = host.store.messageById(threadId, messageId);
    host.dispatchSecretResume({ botId, threadId, messageId, label: "outbound", outcome: "provided", prompt, provenance: "unproven", ...host.botmailConfined.setOff({ ...(row ? { messages: [row] } : { threadId }), ...(confined ? { confined } : {}) }) });
  };
}

/** The rows of calls and purchases as they are written: one posted by a room's turn keeps what that turn answers, so
 * its end wakes the bot for the same person. A row written with its result comes after the turn: it keeps an empty
 * one, which names nobody, where a row of an earlier release has none. `workOf`: undefined outside a room. */
export function outboundRows(store: OutboundLayerStore, workOf: (threadId: string) => RoomWork | undefined): OutboundLayerStore {
  return {
    messagesFor: (threadId) => store.messagesFor(threadId),
    patchMessage: (threadId, messageId, patch) => store.patchMessage(threadId, messageId, patch),
    appendMessage: (threadId, message) => {
      const work = workOf(threadId);
      return store.appendMessage(threadId, work ? { ...message, roomWork: message.outbound?.result ? {} : work } : message);
    },
  };
}
