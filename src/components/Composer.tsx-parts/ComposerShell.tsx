import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { useChatComposerShellClass } from "@/lib/chat-bubble-width";
import { useComposerBottomSpaceStyle } from "@/lib/composer-bottom-space";
import { clearChosenBrowserPage, useOpenBrowserPage } from "@/lib/open-browser-page";
import { clearPageCiteDraft, usePageCiteDraft } from "@/lib/page-cite-draft";
import { fixSendBlock } from "@/lib/send-state";
import { effectivePlace } from "@/lib/place";
import { changeDraftAttachmentPending } from "@/lib/drafts";
import { retryAttachmentUpload } from "@/lib/attachment-uploads";
import type { CitationAttachment } from "@/lib/citations";
import type { Bot, Message } from "@/state/store";
import { ComposerAttachments } from "../ComposerAttachments";
import { ComposerCommandMenu } from "../ComposerCommandMenu";
import { ComposerSendBlock } from "../ComposerSendBlock";
import { ComposerFoldedModelRow } from "../ComposerControls";
import { QueuedComposerMessages } from "../ComposerQueuedMessages";
import { WorkplaceNotice } from "../WorkplaceNotice";
import { ComposerNotices } from "./ComposerNotices";
import { ComposerMentionMenu } from "./ComposerMentionMenu";
import { ComposerPendingStrip } from "./ComposerPendingStrip";
import { ComposerEditor } from "./ComposerEditor";
import { ComposerActionBar } from "./ComposerActionBar";
import { botPlaceholder } from "@/lib/composer-placeholder";
import { barSlotsFor, meterRows, underModel, underRow, useComposerLook } from "./composer-layout";
import { ComposerMeterScope, ContextMeter, PlanMeter, usePlanSeat } from "../ComposerMeter";
import { usagePillInBar } from "@/lib/usage-pill-preferences";
import { ComposerWarningDialogs } from "./ComposerWarningDialogs";
import { composeMessage } from "@/lib/composer-attachments";
import type { MemeAttachmentPick } from "../MemePicker";
import { withResearchSlot, type ComposerBarItem } from "@/lib/composer-bar-layout";
import {
  ComposerCustomizeChrome,
  ComposerMovable,
  useComposerCustomize,
  useComposerCustomizeLayout,
  type ComposerCustomizeApi,
} from "./ComposerCustomize";
import { ComposerPlusCluster, ComposerResearchChip } from "./ComposerPlusCluster";
import { useUiCustomize } from "@/components/ui-customize";
import { ModelPicker } from "../ModelPicker";
import { botWithViewerSettings, useViewerBotOverride, viewerLocalBotSettings } from "@/lib/viewer-bot-overrides";
import { COMPOSER_FOLDED_SLOT, COMPOSER_WIDE_ONLY } from "../ComposerControls";
import { CallButton } from "../CallView";
import { ComposerContext } from "./ComposerContext";
import { VoiceMessagePreview } from "./VoiceMessagePreview";
import { ComposerDraftPlayer, useDraftReadError } from "./DraftReadAloud";
import { sendBlockStops } from "@/lib/send-state";
import { ComposerVoiceButton } from "../ComposerVoiceButton";
import { ComposerMicButton } from "../ComposerControls";
import { noteVoiceModeUsed } from "@/lib/composer-voice";

type AnyProps = Record<string, any>;

function composeMeme(pick: MemeAttachmentPick) {
  const attachment = {
    kind: "image" as const,
    id: crypto.randomUUID(),
    path: pick.path,
    name: pick.name ?? "meme.gif",
    size: 0,
    mime: pick.mime,
    ...(pick.meme ? { meme: pick.meme } : {}),
  };
  return composeMessage("", [attachment]);
}

/** Composes the composer chrome from the extracted hooks and presentational parts. */
export function ComposerShell({
  session,
  acceptsPinnedAnswer,
  draft,
  focus,
  commands,
  queue,
  sendApi,
  voice,
  onKeyDown,
  group,
  nudgePeer,
  nudgeGroup,
  replyTo,
  onClearReply,
  members,
  aboutPage,
  waitingOverlay,
  onRetryLast,
  suggestion,
}: {
  session: AnyProps;
  acceptsPinnedAnswer: boolean;
  draft: AnyProps;
  focus: AnyProps;
  commands: AnyProps;
  queue: AnyProps;
  sendApi: AnyProps;
  voice: AnyProps;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  group?: import("@/state/store").Group;
  nudgePeer?: { id: string; name: string; threadId?: string } | null;
  nudgeGroup?: { id: string; name: string } | null;
  replyTo?: Message | null;
  onClearReply?: () => void;
  members?: Bot[];
  aboutPage?: string;
  waitingOverlay?: HTMLDivElement | null;
  onRetryLast?: () => void;
  /** The message-box suggestion drawn over the empty field (M-20261216-012). */
  suggestion?: import("react").ReactNode;
}) {
  const { bot, locked, dispatch, storeBots, config, remoteClient, threadId,
    sendState, sendBlock, busy, canSteer, composerTask,
    openQuestions, pinned, approvalBotFor, modeBot,
    perspicaxOrg, fullAccessAvailable } = session;
  // A shared bot's model and mode are this person's own here too, as on the
  // bot's card: the menu shows and saves their choice, never the owner's.
  const viewerLocal = bot ? viewerLocalBotSettings(config, bot) : false;
  const viewerOverride = useViewerBotOverride(bot?.id ?? "", viewerLocal);
  const pickerBot = viewerLocal && bot ? botWithViewerSettings(bot, viewerOverride) : bot;
  // A pinned question can take an answer typed in the composer.
  const pinnedQuestions = pinned.current?.kind === "question" ? openQuestions : [];
  const { draftId: draftIdValue, attachments, attachmentPending, failedSends, channelMode,
    editText, editAttachments, addAttachments, removeAttachment, displayPasteInChatBox,
    attachmentNotice, setAttachmentNotice, engineSupportsImages, picturesUnread } = draft;
  const {
    setCaret, setDismissedAt, setDismissedSlashAt,
    inputRef, mentionListRef, commandListRef, fileInput, modelMenu, composerRowRef,
  } = focus;
  const {
    highlight, setHighlight, commandCandidates, candidates,
    commandMotion, mentionMotion, pickCommand, pickMention,
    roomPeople, mentionEveryoneCount, learnAvailable, browserTeach,
    teachChooser, setTeachChooser, myChromeOffered, myChromeRecord, setMyChromeRecord,
    myChromeTaught, setMyChromeTaught, showInBrowser, engineCommands, groupEngineCommands,
  } = commands;
  const {
    queuedMessages, canSteerQueued, steering, interruptTurn, steerQueued, editQueued, roomSteers,
  } = queue;
  const {
    pickFiles, sendLabelFor, sendTitleFor, retroSkin, retryFailedSend,
    send, handlePaste, uploadImage, uploadFile,
  } = sendApi;
  const {
    dictation, recording, dictating, voiceNote, voiceNoting, engine,
    pressMic, releaseMic, clickMic, sendAfterDictation,
    dictationShortcut, ctaTone, startDraftWith, goalModeOn: draftGoalModeOn, leaveGoalMode, plusItems,
  } = voice;
  // Typed goal text without chips goes to the pinned card while it takes an
  // answer. A goal mode selected explicitly still belongs to the draft.
  const goalModeOn = draftGoalModeOn && (channelMode === "goal" || !acceptsPinnedAnswer || attachments.length > 0);

  const { under, modelUnder, modelOffBar, grok } = useComposerLook(Boolean(bot && !group && !remoteClient));
  // Measured Grok HTML Pages: visible placeholder stays Message <botname>.
  // Source-derived j7O9JP Message about title is the stage-chat aria-label,
  // only on the composer docked on the page (ChatView passes the live title).
  const pageTitle = !group ? aboutPage : undefined;
  const composerAria = pageTitle?.trim()
    ? t("composer.placeholder.page", { title: pageTitle.trim() })
    : !group && grok
      ? botPlaceholder(bot?.name ?? "", bot?.title)
      : t("composer.placeholder.bot", { name: group ? group.name : (bot?.name ?? "") });
  const pageCiteDraft = usePageCiteDraft(threadId);
  const openBrowserPage = useOpenBrowserPage();
  // A page chosen for this conversation does not follow the person into another one.
  useEffect(() => { clearChosenBrowserPage(); }, [threadId]);
  const pageCite = group ? null : pageCiteDraft;

  const sendMeme = (pick: MemeAttachmentPick) => {
    const body = composeMeme(pick);
    if (!body) return;
    const sendId = crypto.randomUUID();
    if (group) {
      dispatch({ type: "sendGroup", groupId: group.id, text: body, sendId, threadId, mode: "chat", typed: true });
    } else if (bot) {
      dispatch({ type: "send", botId: bot.id, text: body, sendId, threadId, typed: true });
    }
  };

  const draftReadError = useDraftReadError(draftIdValue);
  const composerShellClass = useChatComposerShellClass();
  const composerBottomSpaceStyle = useComposerBottomSpaceStyle();
  const { layout, placement } = useComposerCustomizeLayout();
  const customize = useComposerCustomize();
  // Drawn beside the + until the person moves it: the draft needs its place.
  const { ensureComposerResearch } = useUiCustomize();
  useEffect(() => {
    if (customize.customizing && sendApi.research) ensureComposerResearch();
  }, [customize.customizing, sendApi.research, ensureComposerResearch]);
  const wasRecordingMessage = useRef(false);
  useEffect(() => {
    if (wasRecordingMessage.current && !voiceNoting) {
      const row: HTMLDivElement | null = composerRowRef.current;
      row?.querySelector<HTMLButtonElement>("[data-record-message]")?.focus();
    }
    wasRecordingMessage.current = voiceNote.review && voiceNoting;
  }, [composerRowRef, voiceNote.review, voiceNoting]);

  // #10180: the chat column carries the voice review's state as an attribute,
  // so the column's touch-target rules read it directly instead of asking the
  // page with :has() at every change.
  const shellRootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const column = shellRootRef.current?.closest("[data-chat-column]");
    if (!column) return;
    column.toggleAttribute("data-voice-review-state", voiceNote.review);
    return () => column.removeAttribute("data-voice-review-state");
  }, [voiceNote.review]);

  const [memesOpen, setMemesOpen] = useState(false);
  const metered = Boolean(bot && !group && !remoteClient);
  // Settings > Appearance: the plan's limits in the message bar (#10518 A)
  const planSwitch = usagePillInBar.use() === "on";
  const meters = meterRows(layout, placement, under.meter === "one", modelUnder, planSwitch);
  const contextRing = metered && layout.order.includes("context") ? <ContextMeter align={meters.contextAlign} /> : null;
  const planRing = metered && layout.order.includes("usage") ? <PlanMeter align={meters.planAlign} /> : null;
  const slots = withResearchSlot(barSlotsFor(meters.slots, modelOffBar), Boolean(sendApi.research));
  const plusOnTrailing = slots.right.includes("plus");
  // #8501: the layout keeps the model chip out of the bar (the Dots
  // preset, or a chip the person hid): the + menu's Model row is then the
  // model's only entry, never folds away with the capsule's width, and the
  // picker mounts hidden so the menu it opens has its control to serve.
  const plusRowsForBot = Boolean(bot && !group && !remoteClient && !modelOffBar);
  const plusRowsAlways = plusRowsForBot && !(slots.left.includes("model") || slots.right.includes("model"));
  const { plusCluster, leading, aboveMeter, belowRow } = composerSlotNodes({
    research: sendApi.research, readingBot: bot ?? members?.[0], config, draftIdValue, editText, setAttachmentNotice, locked, bot, group, composerRowRef,
    fileInput, plusItems, plusRowsForBot, pickerBot, modelMenu, sendMeme, memesOpen, setMemesOpen,
    teachChooser, setTeachChooser, browserTeach, showInBrowser, myChromeOffered, myChromeRecord,
    setMyChromeRecord, myChromeTaught, setMyChromeTaught, learnAvailable, startDraftWith, engine,
    goalModeOn, leaveGoalMode, attachmentPending, plusOnTrailing, plusRowsAlways, dictating,
    voiceNoting, pressMic, releaseMic, clickMic, dictationShortcut, ctaTone, remoteClient,
    viewerLocal, threadId, layout, placement, customize, meters, contextRing, planRing, under, modelUnder, slots,
  });
  const shell = (
    <div ref={shellRootRef} data-composer-shell="" data-voice-review={voiceNote.review ? "" : undefined} className={composerShellClass} style={composerBottomSpaceStyle}>
      {/* No fill or hairline on this wrapper. The dock overlays the transcript. */}
      <ComposerNotices
        dictationError={dictation.error}
        voiceNoteError={voiceNote.error}
        readAloudError={draftReadError ? t("composer.readDraft.failed") : null}
        failedSends={failedSends}
        draftId={draftIdValue}
        onRetryFailed={retryFailedSend}
      />
      <div className="pointer-events-auto relative w-full" data-read-aloud-row="">
        {!locked && voiceNote.phase === "preview" && voiceNote.preview && (
          <VoiceMessagePreview preview={voiceNote.preview} discard={voiceNote.cancel}
            send={attachmentPending || sendBlockStops(sendBlock) ? undefined : voiceNote.sendPreview} />
        )}
        <ComposerDraftPlayer draftId={draftIdValue} />
        <WorkplaceNotice place={modeBot ? effectivePlace(modeBot, composerTask) : null} />
        {commandMotion.shown && (
          <ComposerCommandMenu
            listRef={commandListRef}
            className={commandMotion.className}
            exitProps={commandMotion.exitProps}
            items={commandCandidates}
            highlight={highlight}
            loading={group ? groupEngineCommands.loading : engineCommands.loading}
            onRefresh={group
              ? groupEngineCommands.lists.some((list: { answer: { available?: boolean } }) => list.answer.available) ? groupEngineCommands.refresh : undefined
              : engineCommands.answer?.available ? engineCommands.refresh : undefined}
            onPick={pickCommand}
            onHighlight={setHighlight}
          />
        )}
        {mentionMotion.shown && (
          <ComposerMentionMenu
            listRef={mentionListRef}
            className={mentionMotion.className}
            exitProps={mentionMotion.exitProps}
            documentTopicLimit={commands.documentTopicLimit}
            candidates={candidates}
            highlight={highlight}
            roomPeopleCount={roomPeople.length}
            mentionEveryoneCount={mentionEveryoneCount}
            onPick={pickMention}
            onHighlight={setHighlight}
          />
        )}
        <ComposerPendingStrip
          groupId={group?.id}
          bot={bot}
          pinned={pinned}
          overlay={waitingOverlay}
          threadId={threadId}
          storeBots={storeBots}
          approvalBotFor={approvalBotFor}
          onCancelTurn={interruptTurn}
        />
        {!group && openBrowserPage.chosen && (
          <div data-browser-page-chip="" className="mb-2 flex items-center gap-2 px-1">
            <span className="min-w-0 truncate rounded-full border border-hairline/50 bg-inset px-2 py-0.5 text-[12px] text-ink">{t("composer.page.chip", { title: openBrowserPage.chosen.title })}</span>
            <button type="button" className="text-[12px] text-ink-secondary hover:text-ink" onClick={clearChosenBrowserPage} aria-label={t("composer.page.remove")}>{t("composer.page.remove")}</button>
          </div>
        )}
        <ComposerAttachments
          items={attachments}
          onAdd={addAttachments}
          onRemove={removeAttachment}
          onChangeCitation={(citation: CitationAttachment) => editAttachments((current: typeof attachments) => current.map((attachment: (typeof attachments)[number]) => attachment.id === citation.id ? citation : attachment))}
          onDisplayInChatBox={displayPasteInChatBox}
          allowImages={engineSupportsImages || picturesUnread !== null}
          picturesUnread={picturesUnread}
          notice={attachmentNotice}
          onNotice={setAttachmentNotice}
          onPendingChange={(pending: boolean) => changeDraftAttachmentPending(draftIdValue, pending)}
          uploadImage={uploadImage}
          uploadFile={uploadFile}
          onRetry={retryAttachmentUpload}
        />
        <QueuedComposerMessages
          items={queuedMessages}
          onSteer={canSteerQueued && (!group || roomSteers) ? steerQueued : undefined}
          steerInterrupts={queue.steerInterrupts}
          held={Boolean(group) && busy && !roomSteers}
          steerMode={group ? "next" : "all"}
          steering={steering}
          onCancel={(queueId: string) => {
            if (group) dispatch({ type: "cancelGroupQueued", groupId: group.id, threadId, queueId });
            else if (bot) dispatch({ type: "cancelQueued", botId: bot.id, threadId, queueId });
          }}
          onEdit={locked ? undefined : editQueued}
        />
        {sendBlock && !locked && (
          <ComposerSendBlock
            block={sendBlock}
            onConnect={() => dispatch({ type: "toggleAppSettings", open: true, section: "providers" })}
            onRetry={sendState.recheck}
            onResend={onRetryLast ? () => { onRetryLast(); sendState.recheck(); } : sendState.recheck}
            onFix={bot && sendBlock.action.kind === "fix" ? async () => {
              const fix = sendBlock.action.kind === "fix" ? sendBlock.action.fix : "";
              await fixSendBlock(bot.id, bot.threadId, fix);
              onRetryLast?.();
              sendState.recheck();
            } : undefined}
          />
        )}
        <ComposerCustomizeChrome
          customizing={customize.customizing}
          api={customize}
          above={customize.customizing ? aboveMeter : null}
          below={customize.customizing ? belowRow : null}
        >
          <ComposerEditor
            bot={bot}
            group={group}
            members={members}
            storeBots={storeBots}
            roomPeople={roomPeople}
            locked={locked}
            replyTo={replyTo}
            onClearReply={onClearReply}
            pageCite={pageCite}
            onClearPageCite={pageCite ? () => clearPageCiteDraft(threadId) : undefined}
            composerRowRef={composerRowRef}
            fileInput={fileInput}
            onPickFiles={(files) => { void pickFiles(files); }}
            onSendMeme={locked ? undefined : sendMeme}
            plusItems={plusItems}
            plusRows={bot && !group && !remoteClient && !modelOffBar
              ? (close) => <ComposerFoldedModelRow bot={pickerBot} modelMenu={modelMenu} close={close} />
              : undefined}
            teachChooser={teachChooser}
            setTeachChooser={setTeachChooser}
            browserTeach={browserTeach}
            showInBrowser={showInBrowser}
            myChromeOffered={myChromeOffered}
            myChromeRecord={myChromeRecord}
            setMyChromeRecord={setMyChromeRecord}
            myChromeTaught={myChromeTaught}
            setMyChromeTaught={setMyChromeTaught}
            learnAvailable={learnAvailable}
            startDraftWith={startDraftWith}
            engine={engine}
            goalModeOn={goalModeOn}
            leaveGoalMode={leaveGoalMode}
            inputRef={inputRef}
            draftId={draftIdValue}
            onEditText={editText}
            setCaret={setCaret}
            setDismissedAt={setDismissedAt}
            setDismissedSlashAt={setDismissedSlashAt}
            handlePaste={handlePaste}
            onKeyDown={onKeyDown}
            micHold={voice.micHold}
            dictation={dictation}
            approval={undefined}
            openQuestions={pinnedQuestions}
            attachmentPending={attachmentPending}
            recording={recording}
            busy={busy}
            channelMode={channelMode}
            config={config}
            composerAria={composerAria}
            leading={leading}
            above={customize.customizing ? undefined : aboveMeter}
            suggestion={suggestion}
            below={!customize.customizing ? belowRow ?? undefined : undefined}
          >
            <ComposerActionBar
              bot={pickerBot}
              viewerLocal={viewerLocal}
              group={group}
              remoteClient={remoteClient}
              locked={locked}
              threadId={threadId}
              modelMenu={modelMenu}
              composerRowRef={composerRowRef}
              dictating={dictating}
              voiceNoting={voiceNoting}
              recording={recording}
              engine={engine}
              dictationShortcut={dictationShortcut}
              clickMic={clickMic}
              pressMic={pressMic}
              releaseMic={releaseMic}
              dictation={dictation}
              voiceNote={voiceNote}
              sendAfterDictation={sendAfterDictation}
              ctaTone={ctaTone}
              retroSkin={retroSkin}
              send={send}
              attachmentPending={attachmentPending}
              draftId={draftIdValue}
              needsGoalDescription={!group?.dm && !acceptsPinnedAnswer}
              sendBlock={sendBlock}
              busy={busy}
              canSteer={canSteer}
              sendLabelFor={sendLabelFor}
              sendTitleFor={sendTitleFor}
              nudgePeer={nudgePeer}
              nudgeGroup={nudgeGroup}
              context={contextRing}
              plan={planRing}
              trailingOrder={slots.right}
              plusSlot={plusOnTrailing ? plusCluster : undefined}
              research={sendApi.research}
              customize={customize}
            />
          </ComposerEditor>
        </ComposerCustomizeChrome>
      </div>
      <ComposerWarningDialogs
        dispatch={dispatch}
        perspicaxOrg={perspicaxOrg}
        fullAccessAvailable={fullAccessAvailable}
      />
    </div>
  );
  return metered ? (
    <ComposerMeterScope bot={bot} threadId={threadId}
      places={{ context: Boolean(contextRing), plan: Boolean(planRing), paired: meters.paired, customizing: customize.customizing }}>
      {shell}
    </ComposerMeterScope>
  ) : shell;
}

/** The plan's seat: drawn where the plan's ring is drawn, folded into the
 * context's, or the switch is on (#10518 A). Switched off with nothing to
 * bring it back, it draws no seat, in the bar or out of it. */
function PlanSeat({ node, api }: { node: ReactNode; api: ComposerCustomizeApi }) {
  const seat = usePlanSeat();
  if (!seat || !node) return null;
  return <ComposerMovable id="usage" customizing={api.customizing} api={api}>{node}</ComposerMovable>;
}

/** The plan's row out of the bar (#10385), at its saved place: over the box's
 * backdrop, or the meter's part of the row under it. The plan takes the
 * context along where one ring stands for both. The row is drawn only where
 * something stands in it (#10552 review): a switched-off plan with nothing to
 * bring it back leaves no empty band above or under the box. */
function ComposerOutMeterRow({ side, paired, context, plan, api, note, model }: {
  side: "above" | "below";
  paired: boolean;
  context: ReactNode;
  plan: ReactNode;
  api: ComposerCustomizeApi;
  note?: ReactNode;
  model?: ReactNode;
}) {
  const seat = usePlanSeat();
  const filled = paired || seat;
  const meter = (
    <>
      {paired && context ? <ComposerMovable id="context" customizing={api.customizing} api={api}>{context}</ComposerMovable> : null}
      <PlanSeat node={plan} api={api} />
    </>
  );
  if (side === "above") {
    return filled
      ? <div data-composer-above-row="" className="@container/composer relative z-[1] flex min-h-7 items-center justify-end px-2 pb-1">{meter}</div>
      : null;
  }
  return underRow(filled ? meter : null, { note: note ?? null, model: model ?? null });
}

/** Builds the bar slot nodes (plus cluster, leading items, meter rows) from shell state. */
function composerSlotNodes(p: AnyProps) {
  const { research, readingBot, config, draftIdValue, editText, setAttachmentNotice, locked, bot, group, composerRowRef,
    fileInput, plusItems, plusRowsForBot, pickerBot, modelMenu, sendMeme, memesOpen, setMemesOpen,
    teachChooser, setTeachChooser, browserTeach, showInBrowser, myChromeOffered, myChromeRecord,
    setMyChromeRecord, myChromeTaught, setMyChromeTaught, learnAvailable, startDraftWith, engine,
    goalModeOn, leaveGoalMode, attachmentPending, plusOnTrailing, plusRowsAlways, dictating,
    voiceNoting, pressMic, releaseMic, clickMic, dictationShortcut, ctaTone, remoteClient,
    viewerLocal, threadId, layout, placement, customize, meters, contextRing, planRing, under, modelUnder, slots } = p;
  const plusCluster = (
    <ComposerPlusCluster key={config?.viewer?.principalId ?? "local"}
      research={research}
      readingBot={readingBot}
      tts={config?.tts}
      draftId={draftIdValue} edit={editText} fail={setAttachmentNotice}
      locked={locked}
      bot={bot}
      group={group}
      composerRowRef={composerRowRef}
      fileInput={fileInput}
      plusItems={plusItems}
      plusRows={plusRowsForBot
        ? (close) => <ComposerFoldedModelRow bot={pickerBot} modelMenu={modelMenu} close={close} />
        : undefined}
      onSendMeme={locked ? undefined : sendMeme}
      memesOpen={memesOpen}
      setMemesOpen={setMemesOpen}
      teachChooser={teachChooser}
      setTeachChooser={setTeachChooser}
      browserTeach={browserTeach}
      showInBrowser={showInBrowser}
      myChromeOffered={myChromeOffered}
      myChromeRecord={myChromeRecord}
      setMyChromeRecord={setMyChromeRecord}
      myChromeTaught={myChromeTaught}
      setMyChromeTaught={setMyChromeTaught}
      learnAvailable={learnAvailable}
      startDraftWith={startDraftWith}
      engine={engine}
      goalModeOn={goalModeOn}
      leaveGoalMode={leaveGoalMode}
      attachmentPending={attachmentPending}
      trailing={plusOnTrailing}
      rowsAlways={plusRowsAlways}
    />
  );
  const leadingVoice = !locked && !dictating && !voiceNoting ? (
    <ComposerVoiceButton record={clickMic}
      engine={engine}
      draftId={draftIdValue}
      dictation={<ComposerMicButton onClick={clickMic} onPress={pressMic} onRelease={releaseMic} needsSetup={!engine} engine={engine} shortcut={dictationShortcut} />}
      conversation={bot && !group ? <CallButton bot={bot} tone={ctaTone} onStart={() => noteVoiceModeUsed("conversation")} /> : undefined}
    />
  ) : null;
  const leadingModel = bot && !group && !remoteClient ? (
    <span data-composer-model-chip="" className={COMPOSER_WIDE_ONLY}>
      <ModelPicker inComposer key={`lead-${bot.threadId}`} bot={pickerBot} threadId={threadId}
        viewerLocal={viewerLocal} menuControl={modelMenu}
        fallbackAnchor={() => (composerRowRef.current?.querySelector("[data-composer-plus]") as HTMLElement | null) ?? null} />
    </span>
  ) : null;
  // #8501: the chip is out of the bar, and the hidden picker still holds the
  // model menu control the + menu's Model row opens (its menu portals out).
  const hiddenModelChip = plusRowsAlways ? (
    <span key="fold-model" hidden data-composer-hidden-model-chip="">
      <ModelPicker inComposer key={`fold-${bot!.threadId}`} bot={pickerBot} threadId={threadId}
        viewerLocal={viewerLocal} menuControl={modelMenu}
        fallbackAnchor={() => (composerRowRef.current?.querySelector("[data-composer-plus]") as HTMLElement | null) ?? null} />
    </span>
  ) : null;
  const renderLeadingItem = (id: ComposerBarItem): ReactNode => {
    if (id === "usage") return <PlanSeat key="usage" node={planRing} api={customize} />;
    const node = id === "plus" ? plusCluster
      : id === "research" ? research && (research.checked || customize.customizing) && <ComposerResearchChip research={research} customizing={customize.customizing} />
      : id === "model" ? leadingModel
      : id === "context" ? contextRing
      : id === "voice" ? leadingVoice
      : null;
    if (!node) return null;
    return (
      <ComposerMovable key={id} id={id} customizing={customize.customizing} api={customize} className={id === "model" && !customize.customizing ? COMPOSER_FOLDED_SLOT : undefined}>
        {node}
      </ComposerMovable>
    );
  };
  const leading = hiddenModelChip ? [...slots.left.map(renderLeadingItem), hiddenModelChip] : slots.left.map(renderLeadingItem);
  const movable = (id: ComposerBarItem, node: ReactNode) => node && <ComposerMovable id={id} customizing={customize.customizing} api={customize}>{node}</ComposerMovable>;
  // out of the bar, the plan takes the context along where one ring stands for both
  const outMeter = (side: "above" | "below", note: ReactNode, model: ReactNode) => planRing && placement === side ? (
    <ComposerOutMeterRow side={side} paired={meters.paired} context={contextRing} plan={planRing} api={customize} note={note} model={model} />
  ) : null;
  // over the box's backdrop, which starts in this row
  const aboveMeter = outMeter("above", null, null);
  const beside = meters.byModel ? movable("context", contextRing) : null;
  const underNote = under.context && bot && !group ? <ComposerContext bot={bot} threadId={threadId} />
    : under.note && bot && !group ? t("composer.note", { name: bot.name }) : null;
  const underModelChip = modelUnder && bot ? <>{meters.byModel === "before" && beside}{underModel(layout, customize, <ModelPicker inComposer key={`under-${bot.threadId}`} bot={pickerBot} threadId={threadId} viewerLocal={viewerLocal} menuControl={modelMenu} fallbackAnchor={() => (composerRowRef.current?.querySelector("[data-composer-plus]") as HTMLElement | null) ?? null} />)}{meters.byModel === "after" && beside}</> : null;
  const belowRow = planRing && placement === "below"
    ? outMeter("below", underNote, underModelChip)
    : underRow(null, { note: underNote, model: underModelChip });
  return { plusCluster, leading, aboveMeter, belowRow };
}
