import { modelReadsPictures } from "../../shared/picture-read";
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
  // boolean per member (group.memberImageSupport) computed from the engine the
  // member runs on; when that engine is not in the viewer's instance list, read
  // that boolean instead of looking it up. Only the boolean reaches the wire,
  // never the owner's engine id.
  const botSupportsImages = (candidate?: Bot) => {
    if (!candidate) return false;
    const own = instances.find((instance) => instance.instanceId === candidate.modelSelection.instanceId);
    if (own) return Boolean(own.capabilities?.images);
    if (candidate.publicProfile) return group?.memberImageSupport?.[candidate.id] === true;
    // upstream #8829: an engine list that was not read (empty) is unknown,
    // not a no. The picture goes up and the server decides, unless the room
    // already said this member's engine opens none.
    return instances.length === 0 && group?.memberImageSupport?.[candidate.id] !== false;
  };
  // A direct chat whose own engine takes no pictures can still attach one
  // when the bot's photo model is available and can read it. A room does not.
  const photoChoiceReads = (candidate?: Bot) => {
    const photo = candidate?.imageModelSelection;
    if (!photo?.instanceId || !photo.model) return false;
    const engine = instances.find((instance) => instance.instanceId === photo.instanceId);
    if (!engine || engine.capabilities?.images !== true || engine.snapshot.state !== "available") return false;
    const option = engine.models.options.find((row) => row.id === photo.model);
    return modelReadsPictures(option);
  };
  const imageTargetsSupport = (message: string, mode: SendMode) => {
    if (!group) return botSupportsImages(bot) || photoChoiceReads(bot);
    if (mode === "goal") {
      return botSupportsImages(goalCoordinatorForComposer(message, members, group, viewerId) ?? undefined);
    }
    return roomTakesImages(group, roomRespondersForComposer(message, members, group), botSupportsImages);
  };
  return { botSupportsImages, imageTargetsSupport };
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
  return route.type === "sendGroup" ? { ...route, ...common, mode } : { ...route, ...common };
}
