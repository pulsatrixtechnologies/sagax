// Simulate the independent card decision before exercising the service.
// Subsequent submissions cannot change the saved preview.
import { draftRevisionOf, scheduledSendPreviewOf } from "../../shared/scheduled-send.ts";
import { approveScheduledSend, type ScheduledSendApproveInput, type ScheduledSendRules } from "./scheduled-send-service.ts";
import { ScheduledSendStore } from "./scheduled-send-store.ts";

export function savePreview(store: ScheduledSendStore, input: ScheduledSendApproveInput) {
  const { botId, threadId, messageId, previous, draft, connector, account, time, approvalId } = input;
  const person = input.actor.person;
  const revision = draftRevisionOf({
    source: { botId, threadId, messageId, ...(previous ? { previous } : {}) },
    id: ScheduledSendStore.newId(), approvedBy: person, draft, connector, account, time,
    ...(input.attachments ? { attachments: input.attachments } : {}),
  });
  store.saveApproval({ person, draftKey: input.draftKey ?? messageId, preview: scheduledSendPreviewOf({ ...revision, approvalId }) });
}

export function submit(store: ScheduledSendStore, input: ScheduledSendApproveInput, rules: ScheduledSendRules) {
  if (!store.approval(input.actor.person, input.approvalId)) savePreview(store, input);
  return approveScheduledSend(store, input, rules);
}
