import { directChatAcceptsPicture, engineTakesPictures, mainModelReadsPictures } from "../../shared/picture-read";
import { ApiError, type Action, type AppState, type Bot, type Group } from "@/state/store/model";
import { forgetAttachmentUploads } from "./attachment-uploads";
import { isNetworkOffline, requeueFailedComposerSend, sendFailedUnanswered, takeFailedComposerSendForRetry, type FailedComposerSend } from "./drafts";
import { goalCoordinatorForComposer, roomRespondersForComposer, roomTakesImages } from "./group-routing";
import { t } from "./i18n";

type SendMode = "chat" | "goal";
export type RetryRoute = { type: "send"; botId: string } | { type: "sendGroup"; groupId: string };
export type RetryAction = Extract<Action, { type: "send" | "sendGroup" }>;

type RetryDeps = {
  imageTargetsSupport: (message: string, mode: SendMode) => boolean | undefined;
  streamDown: () => boolean;
  isCurrentPerson: () => boolean;
  showRefusal: (reason: string) => void;
  onDeferred: () => void;
};

export function composerImageTargetsSupport(
  instances: AppState["instances"],
  bot: Bot | undefined,
  group: Group | undefined,
  members: Bot[],
  viewerId: string | undefined,
) {
  // #7048: a bot the viewer knows only through the room (someone else's,
  // shared with them) comes from its public profile (groupMemberBots), which
  // names no engine, so its own frame never answers. The server sends a
  // boolean per member (group.memberImageSupport) computed with the same
  // picture test from the model the member runs on; when its engine is not in
  // the viewer's instance list, read that boolean instead of looking it up. Only the boolean reaches the wire,
  // never the owner's engine id.
  const botSupportsImages = (candidate?: Bot) => {
    if (!candidate) return false;
    const own = instances.find((instance) => instance.instanceId === candidate.modelSelection.instanceId);
    // The same answer as Bot > Model: the engine must take pictures, and a
    // pinned row known not to read them does not, even on an engine that does.
    // Under Auto the server's answer is the answer: the one on the bot, else the room's for this member.
    if (own) return mainModelReadsPictures(own, candidate.modelSelection, undefined, candidate.autoPictures ?? group?.memberImageSupport?.[candidate.id]);
    if (candidate.publicProfile) return group?.memberImageSupport?.[candidate.id] === true;
    // An engine list that was not read (empty) is unknown, not a no. The
    // picture goes up and the server decides, unless the room already said
    // this member reads none.
    return instances.length === 0 && group?.memberImageSupport?.[candidate.id] !== false;
  };
  // A direct chat whose own model takes no pictures can still attach one
  // when the bot's photo model is available and can read it. Paste, send,
  // drop, retry, the queue and a screen capture share that answer. A room
  // does not count the photo model.
  const imageTargetsSupport = (message: string, mode: SendMode) => {
    if (!group) return directChatAcceptsPicture(instances, bot);
    if (mode === "goal") {
      return botSupportsImages(goalCoordinatorForComposer(message, members, group, viewerId) ?? undefined);
    }
    return roomTakesImages(group, roomRespondersForComposer(message, members, group, viewerId), botSupportsImages);
  };
  // The engine takes pictures but the model in use reads text only, or Auto
  // has none that reads them: the composer keeps the picture and says this
  // line, instead of turning it into a file. A room has no model control, so
  // its line names the bot.
  const botReadsTextOnly = (candidate?: Bot) => {
    const own = candidate && instances.find((instance) => instance.instanceId === candidate.modelSelection.instanceId);
    return Boolean(own) && engineTakesPictures(own) && !mainModelReadsPictures(own, candidate!.modelSelection, undefined, candidate!.autoPictures ?? group?.memberImageSupport?.[candidate!.id]);
  };
  const textOnlyLine = (message: string, mode: SendMode): string | null => {
    if (imageTargetsSupport(message, mode)) return null;
    if (!group) return botReadsTextOnly(bot) ? t(bot!.modelSelection.auto ? "composer.error.autoTextOnly" : "composer.error.modelTextOnly") : null;
    const targets = mode === "goal"
      ? [goalCoordinatorForComposer(message, members, group, viewerId) ?? undefined]
      : roomRespondersForComposer(message, members, group, viewerId);
    const reader = targets.find(botReadsTextOnly);
    return reader ? t(reader.modelSelection.auto ? "composer.error.roomAutoTextOnly" : "composer.error.roomTextOnly", { bot: reader.name }) : null;
  };
  return { botSupportsImages, imageTargetsSupport, textOnlyLine };
}

export function sendRefusalReason(reason: string, failure: unknown): string {
  return failure instanceof ApiError && failure.body?.code === "body_too_large" ? t("composer.error.bodyTooLarge") : reason;
}

export function buildFailedSendRetry(
  route: RetryRoute,
  draftId: string,
  failed: FailedComposerSend,
  deps: RetryDeps,
): RetryAction | null {
  const mode = failed.channelMode ?? "chat";
  if (failed.requestText.includes("<attached-image ")) {
    const supported = deps.imageTargetsSupport(failed.requestText, mode);
    if (supported === undefined) deps.onDeferred();
    else if (!supported) deps.showRefusal(t("composer.error.noImages"));
    if (!supported) return null;
  }
  const removeStored = takeFailedComposerSendForRetry(draftId, failed.id);
  const common = {
    sendId: failed.sendId,
    text: failed.requestText,
    replyToId: failed.replyToId,
    threadId: failed.threadId,
    onSent: () => {
      removeStored();
      forgetAttachmentUploads(failed.attachmentIds ?? []);
    },
    onError: (reason: string, failure?: unknown) => {
      const offline = isNetworkOffline();
      const unanswered = sendFailedUnanswered(failure, offline || deps.streamDown());
      if (!deps.isCurrentPerson()) {
        if (!unanswered) removeStored();
        return true;
      }
      const serverDown = unanswered && !offline;
      requeueFailedComposerSend(draftId, { ...failed, offline: unanswered, serverDown: serverDown ? true : undefined });
      if (unanswered) deps.onDeferred();
      else {
        removeStored();
        deps.showRefusal(sendRefusalReason(reason, failure));
      }
      return true;
    },
  };
  // typed in the message box, sent again from its waiting line: a cancel
  // puts the words back in the box, as for the first send
  return route.type === "sendGroup" ? { ...route, ...common, mode, typed: true } : { ...route, ...common, fromMessageBox: true, typed: true };
}
