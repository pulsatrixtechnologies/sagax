// The shell's capture key (Cmd+Shift+0 by default, electron/screen-capture-hotkey.mjs)
// hands one PNG to the page: it lands as a picture in the open bot's
// composer draft (src/lib/screen-capture-to-bot.ts), opening the first bot
// when none is open. Nothing is sent by itself.
import { useEffect, useRef } from "react";

import { appendDraftAttachments, changeDraftAttachmentPending, currentDraftAttachments, replaceDraftAttachment } from "@/lib/drafts";
import { activeAttachmentCeilings, assertLayoutAttachment } from "@/lib/layout-attachments";
import { handoffAttachmentImagePreview, imageAttachmentFromFile, optimisticImageAttachment, releaseAttachmentImagePreview } from "@/lib/composer-attachments";
import { t } from "@/lib/i18n";
import { captureErrorKey, captureFile, captureTarget } from "@/lib/screen-capture-to-bot";
import { navigate } from "@/lib/view-transitions";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";
import { botOpensTo, openBot, type Bot } from "@/state/store";

export function useScreenCaptureToBot(showThreads: boolean): void {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const latest = useRef(showThreads);
  latest.current = showThreads;

  useEffect(() => window.ogb?.onScreenCapture?.((capture) => {
    const now = getState();
    const threads = latest.current;
    if ("error" in capture) {
      dispatch({ type: "error", message: t(captureErrorKey(capture)) });
      return;
    }
    const target = captureTarget({ selectedId: now.selectedId, bots: now.bots, instances: now.instances, opensTo: (candidate) => botOpensTo(candidate as Bot, threads) });
    if (!target) {
      dispatch({ type: "error", message: t("screenCapture.noBot") });
      return;
    }
    const bot = now.bots.find((candidate) => candidate.id === target.botId)!;
    if (target.open) navigate(() => openBot(dispatch, bot, threads));
    if (!target.images) {
      dispatch({ type: "error", message: t("screenCapture.noImages", { bot: bot.name }) });
      return;
    }
    const { draftId } = target;
    const file = captureFile(capture.png);
    // #8699: the layout's own count for one message, before the picture is made
    try {
      assertLayoutAttachment(activeAttachmentCeilings(), file, currentDraftAttachments(draftId));
    } catch (refused) {
      dispatch({ type: "error", message: (refused as Error).message });
      return;
    }
    let optimistic: ReturnType<typeof optimisticImageAttachment> = null;
    try {
      optimistic = optimisticImageAttachment(file);
    } catch {
      dispatch({ type: "error", message: t("screenCapture.tooLarge") });
      return;
    }
    if (!optimistic) return;
    const placeholder = optimistic;
    appendDraftAttachments(draftId, [placeholder]);
    changeDraftAttachmentPending(draftId, true);
    void imageAttachmentFromFile(file, placeholder)
      .then((completed) => {
        if (!completed) {
          replaceDraftAttachment(draftId, placeholder.id, null);
          releaseAttachmentImagePreview(placeholder);
          return;
        }
        handoffAttachmentImagePreview(completed.path, completed.previewUrl);
        if (!replaceDraftAttachment(draftId, placeholder.id, completed)) releaseAttachmentImagePreview(completed);
      })
      .catch(() => {
        replaceDraftAttachment(draftId, placeholder.id, null);
        releaseAttachmentImagePreview(placeholder);
        dispatch({ type: "error", message: t("screenCapture.uploadFailed") });
      })
      .finally(() => changeDraftAttachmentPending(draftId, false));
  }), [dispatch, getState]);
}
