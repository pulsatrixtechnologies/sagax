import { useRef } from "react";
import { api } from "@/state/store";
import { pinnedFreeTextQuestion } from "@/lib/pending-question";
import { sendFirstFollowUp } from "@/lib/follow-up-composer";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { personalizeEntry } from "@/lib/personalize-preferences";
import { COMPOSER_ATTACH_EVENT } from "./Composer.tsx-parts/constants";
import type { ComposerProps } from "./Composer.tsx-parts/types";
import { ComposerSuggestion, type ComposerSuggestionController } from "./Composer.tsx-parts/ComposerSuggestion";

import { useComposerSession } from "./Composer.tsx-parts/useComposerSession";
import { useComposerFocus } from "./Composer.tsx-parts/useComposerFocus";
import { useComposerDraftState } from "./Composer.tsx-parts/useComposerDraft";
import { useComposerCommands } from "./Composer.tsx-parts/useComposerCommands";
import { useComposerQueue } from "./Composer.tsx-parts/useComposerQueue";
import { useComposerSend } from "./Composer.tsx-parts/useComposerSend";
import { useComposerVoice } from "./Composer.tsx-parts/useComposerVoice";
import { useComposerKeyDown } from "./Composer.tsx-parts/useComposerKeyDown";
import { ComposerShell } from "./Composer.tsx-parts/ComposerShell";
import { useComposerChromeBind } from "./Composer.tsx-parts/composer-chrome";

// The one switch of lot L2b: read from the personalize registry the
// Appearance row also reads (M-20261216-012), never a second copy of the key.
const composerSuggestionChoice = personalizeEntry("composerSuggestions").choice;

/** Asked by the desktop mascot's balloon (FloatingBots.tsx): `detail.botId`'s composer opens its file picker. */
export { COMPOSER_ATTACH_EVENT };
export { interruptTurnAction } from "./Composer.tsx-parts/useComposerQueue";

/** Renders the editable message composer and its pending attachments. */
export function Composer({
  bot: profile,
  group,
  members,
  onEditLast,
  lastPrompt,
  nudgePeer = null,
  nudgeGroup = null,
  replyTo,
  onClearReply,
  onConsumeReply,
  onRestoreReply,
  aboutPage,
  waitingOverlay,
  focusOnOpen = true,
  onRetryLast,
  suggestions,
}: ComposerProps) {
  const session = useComposerSession({ profile, group, members });
  const { bot, threadId } = session;
  const acceptsPinnedAnswer = pinnedFreeTextQuestion(session.pinned.current) !== null;

  const draftId = group
    ? `group:${group.id}:${group.threadId}`
    : `bot:${bot?.id ?? ""}:${bot?.threadId ?? ""}`;

  const focus = useComposerFocus({ draftId, focusOnOpen, replyTo });

  const draft = useComposerDraftState({
    draftId,
    bot,
    group,
    onRestoreReply,
    inputRef: focus.inputRef,
    setCaret: focus.setCaret,
    setDismissedAt: focus.setDismissedAt,
    imageTargetsSupport: session.imageTargetsSupport,
  });

  useComposerChromeBind(draftId, () => ({
    draftId,
    caret: focus.caretRef.current,
    group,
    members: members ?? [],
    channelMode: draft.channelMode,
    images: session.imageTargetsSupport,
  }));

  const commands = useComposerCommands({
    text: draft.text,
    caret: focus.caret,
    setCaret: focus.setCaret,
    editText: draft.editText,
    setChannelMode: draft.setChannelMode,
    bot,
    group,
    members,
    storeBots: session.storeBots,
    config: session.config,
    instances: session.instances,
    routines: session.routines,
    ownerOrAdmin: session.ownerOrAdmin,
    remoteClient: session.remoteClient,
    threadId,
    draftId,
    api,
    dispatch: session.dispatch as never,
    dismissedAt: focus.dismissedAt,
    setDismissedAt: focus.setDismissedAt,
    dismissedSlashAt: focus.dismissedSlashAt,
    setDismissedSlashAt: focus.setDismissedSlashAt,
    inputRef: focus.inputRef,
    mentionListRef: focus.mentionListRef,
    commandListRef: focus.commandListRef,
  });

  const queue = useComposerQueue({
    threadId,
    draftId,
    draftIdRef: focus.draftIdRef,
    inputRef: focus.inputRef,
    fileInput: focus.fileInput,
    bot,
    group,
    busy: session.busy,
    locked: session.locked,
    canSteer: session.canSteer,
    steerImages: session.steerImages,
    groupBusyBotId: session.groupBusyBotId,
    approval: session.approval,
    dispatch: session.dispatch as never,
  });

  const sendApi = useComposerSend({
    draftId,
    setText: draft.setText,
    attachments: draft.attachments,
    setAttachments: draft.setAttachments,
    editText: draft.editText,
    editAttachments: draft.editAttachments,
    channelMode: draft.channelMode,
    setChannelMode: draft.setChannelMode,
    attachmentPending: draft.attachmentPending,
    engineSupportsImages: draft.engineSupportsImages,
    imageTargetsSupport: session.imageTargetsSupport,
    locked: session.locked,
    busy: session.busy,
    canSteer: session.canSteer,
    autoRoutesBusySend: session.autoRoutesBusySend,
    sendBlock: session.sendBlock,
    sendState: session.sendState,
    bot,
    group,
    threadId,
    replyTo,
    onConsumeReply,
    onRestoreReply,
    restoreDraft: draft.restoreDraft,
    addAttachments: draft.addAttachments,
    dispatch: session.dispatch as never,
    getState: session.getState as never,
    config: session.config,
    threads: session.threads,
    currentBotId: session.currentBotId,
    sendLabel: session.sendLabel,
    interruptTurn: queue.interruptTurn,
    runLoopCommand: commands.runLoopCommand,
    runGoalSubcommand: commands.runGoalSubcommand,
    runTypedAppCommand: commands.runTypedAppCommand,
    goalStatus: commands.goalStatus,
    inputRef: focus.inputRef,
    setCaret: focus.setCaret,
    setAttachmentNotice: draft.setAttachmentNotice,
    refocusInput: focus.refocusInput,
    pinned: session.pinned,
  });

  const voice = useComposerVoice({
    bot,
    group,
    remoteClient: session.remoteClient,
    capabilities: session.capabilities,
    threadId,
    draftId,
    text: draft.text,
    caret: focus.caret,
    setCaret: focus.setCaret,
    editText: draft.editText,
    editAttachments: draft.editAttachments,
    setChannelMode: draft.setChannelMode,
    typedGoalText: draft.typedGoalText,
    effectiveChannelMode: draft.effectiveChannelMode,
    learnAvailable: commands.learnAvailable,
    browserTeach: commands.browserTeach,
    myChromeOffered: commands.myChromeOffered,
    setTeachChooser: commands.setTeachChooser,
    setMyChromeRecord: commands.setMyChromeRecord,
    showInBrowser: commands.showInBrowser,
    fileInput: focus.fileInput,
    inputRef: focus.inputRef,
    dispatch: session.dispatch as never,
    send: sendApi.send,
    personName: session.config?.profile?.name?.trim() || session.config?.viewer?.name?.trim() || "",
  });

  // M-20261216-012, lot L2b: with the switch on (and follow-up suggestions
  // themselves on), the empty box shows the newest finished reply's
  // suggestions instead of chips under the reply. Tab fills, Enter sends;
  // off, the chips and the Tab that sends stay exactly as they are
  // (D-20261216-035, D-20261216-036). A box docked on a page shows none.
  const suggestionSwitchedOn = composerSuggestionChoice.use() === "on";
  const followUpsShown = followUpSuggestions.use() === "on";
  const suggestionOn = Boolean(suggestions) && !aboutPage && suggestionSwitchedOn && followUpsShown;
  const suggestionCtl = useRef<ComposerSuggestionController | null>(null);
  const suggestionBlocked = suggestions === undefined || Boolean(session.approval) || voice.recording
    || draft.attachmentPending || acceptsPinnedAnswer || suggestions.unavailable;

  const restoresPrompt = useInterfaceLayout().chords === "dots";
  const onKeyDown = useComposerKeyDown({
    commandPickerOpen: commands.commandPickerOpen,
    mentionPickerOpen: commands.mentionPickerOpen,
    commandCandidates: commands.commandCandidates,
    candidates: commands.candidates,
    highlight: commands.highlight,
    setHighlight: commands.setHighlight,
    pickCommand: commands.pickCommand,
    pickMention: commands.pickMention,
    slash: commands.slash,
    mention: commands.mention,
    setDismissedSlashAt: focus.setDismissedSlashAt,
    setDismissedAt: focus.setDismissedAt,
    onClearReply,
    replyTo,
    recording: voice.recording,
    busy: session.busy,
    locked: session.locked,
    // the Dots layout's list: Up brings the previous prompt back and edits nothing (#8717)
    onEditLast: restoresPrompt ? lastPrompt ? () => { draft.editText(lastPrompt); focus.setCaret(lastPrompt.length); } : undefined : onEditLast,
    interruptTurn: queue.interruptTurn,
    sendKey: session.sendKey,
    canSteer: group ? queue.roomSteers : session.canSteer,
    steerAgainUntilRef: queue.steerAgainUntilRef,
    pendingCount: queue.pendingCount,
    steerQueued: queue.steerQueued,
    send: sendApi.send,
    dictation: voice.dictation,
    micHold: voice.micHold,
    pressMic: voice.pressMic,
    toggleMic: voice.toggleMic,
    draftId,
    editText: draft.editText,
    setCaret: focus.setCaret,
    parsesGoal: !group?.dm,
    acceptsPinnedAnswer,
    // a box docked on a page covers the conversation: no choice is shown there
    sendSuggestion: aboutPage ? undefined
      : suggestionOn ? () => suggestionCtl.current?.fill() ?? false
      : () => sendFirstFollowUp(draftId, focus.inputRef.current),
    dismissSuggestion: suggestionOn ? () => suggestionCtl.current?.dismiss() ?? false : undefined,
  });

  return (
    <ComposerShell
      session={session}
      acceptsPinnedAnswer={acceptsPinnedAnswer}
      draft={draft}
      focus={focus}
      commands={commands}
      queue={queue}
      sendApi={sendApi}
      voice={voice}
      onKeyDown={onKeyDown}
      group={group}
      nudgePeer={nudgePeer}
      nudgeGroup={nudgeGroup}
      replyTo={replyTo}
      onClearReply={onClearReply}
      members={members}
      aboutPage={aboutPage}
      waitingOverlay={waitingOverlay}
      onRetryLast={onRetryLast}
      suggestion={suggestionOn && suggestions ? (
        <ComposerSuggestion
          draftId={draftId}
          messages={suggestions.messages}
          unavailable={suggestionBlocked}
          inputRef={focus.inputRef}
          controllerRef={suggestionCtl}
        />
      ) : null}
    />
  );
}
