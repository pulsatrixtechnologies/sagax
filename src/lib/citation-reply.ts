import type { Action } from "@/state/store";
import { composeMessage, type ImageAttachment } from "./composer-attachments";
import {
  appendComposerDraft, appendDraftAttachments, currentDraftAttachments, isDraftAttachmentPending,
  replaceDraftAttachment, subscribeToAttachmentPending,
} from "./drafts";
import { withCitationComment, type CitationAttachment } from "./citations";

/** A reply sends to the current conversation; its quote keeps its original source. */
export function citationReplyAction(citation: CitationAttachment, ownerType: "bot" | "group", ownerId: string, threadId: string, images: ImageAttachment[] = []): Action {
  const text = citation.comment?.trim() ?? "";
  const quote = withCitationComment(citation, "");
  const draftId = `${ownerType}:${ownerId}:${threadId}`;
  const send = {
    text: composeMessage(text, [quote, ...images]), threadId, sendId: crypto.randomUUID(), typed: true as const,
    onError: () => { appendComposerDraft(draftId, text); appendDraftAttachments(draftId, [quote, ...images]); },
  };
  return ownerType === "bot" ? { type: "send", botId: ownerId, ...send } : { type: "sendGroup", groupId: ownerId, mode: "chat", ...send };
}

export function sendCitationReply(dispatch: (action: Action) => void, citation: CitationAttachment,
  ownerType: "bot" | "group", ownerId: string, threadId: string): void {
  const draftId = `${ownerType}:${ownerId}:${threadId}`;
  const send = (images: ImageAttachment[]) => dispatch(citationReplyAction(citation, ownerType, ownerId, threadId, images));
  const pending = currentDraftAttachments(draftId).filter(item => item.kind === "image" && item.uploading);
  if (!pending.length || !isDraftAttachmentPending(draftId)) return send([]);

  // Keep the original destination and chip identities across thread switches.
  const unsubscribe = subscribeToAttachmentPending(draftId, () => {
    if (isDraftAttachmentPending(draftId)) return;
    unsubscribe();
    const chips = currentDraftAttachments(draftId);
    const ready = chips.filter((item): item is ImageAttachment =>
      item.kind === "image" && !!item.path && !item.uploadError && !item.uploading && pending.some(old => old.id === item.id));
    if (ready.length !== pending.length) {
      appendComposerDraft(draftId, citation.comment ?? "");
      appendDraftAttachments(draftId, [withCitationComment(citation, "")]);
      return;
    }
    for (const image of ready) replaceDraftAttachment(draftId, image.id, null);
    send(ready);
  });
}
