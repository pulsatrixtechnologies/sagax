import { ComposerResearchChip } from "./ComposerPlusCluster";
import type { ResearchToggle } from "./useLayoutPlusItems";
import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import { Component, createRef, useRef, type ReactNode, type RefObject } from "react";
import { useDraftFilled } from "@/lib/drafts";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ArrowUp, Clock } from "lucide-react";
import { t } from "@/lib/i18n";
import { sendBlockStops, type SendBlock } from "@/lib/send-state";
import type { Bot, Group } from "@/state/store";
import { ModelPicker, type ComposerModelMenuControl } from "../ModelPicker";
import { CallButton } from "../CallView";
import { NudgeButton } from "../NudgeButton";
import { ComposerVoiceButton } from "../ComposerVoiceButton";
import { noteVoiceModeUsed } from "@/lib/composer-voice";
import {
  COMPOSER_FOLDED_SLOT,
  COMPOSER_WIDE_ONLY,
  ComposerCtaSeat,
  ComposerMicButton,
  ComposerSendButton,
  DictationChip,
  VoiceNoteChip,
} from "../ComposerControls";
import type { botCtaColors } from "@/lib/voice-cta";
import type { ComposerBarItem } from "@/lib/composer-bar-layout";
import { ComposerMovable, type ComposerCustomizeApi } from "./ComposerCustomize";
import { usePlanSeat } from "../ComposerMeter";

type CtaTone = ReturnType<typeof botCtaColors> | null;
type DictationEngine = "native" | "xai" | null;

/** Send, and the voice seat it shares. This is the only bar piece that
 * reads whether the draft is empty, so the model chip stays put on each key
 * and on the first character. */
function ComposerLiveSend({
  draftId,
  retro = false,
  voice,
  send,
  attachmentPending,
  sendBlock,
  busy,
  canSteer,
  ctaTone,
  sendLabelFor,
  sendTitleFor,
  needsGoalDescription,
}: {
  draftId: string;
  retro?: boolean;
  voice?: ReactNode;
  send: () => void;
  attachmentPending: boolean;
  sendBlock: unknown;
  busy: boolean;
  canSteer: boolean;
  ctaTone: CtaTone;
  sendLabelFor: () => string;
  sendTitleFor: () => string;
  needsGoalDescription: boolean;
}) {
  const filled = useDraftFilled(draftId, needsGoalDescription);
  const { composer } = useInterfaceLayout();
  const blocked = sendBlockStops(sendBlock as SendBlock | null);
  if (retro) {
    return (
      <button
        onClick={() => send()}
        disabled={attachmentPending || !filled}
        data-r98-send=""
        aria-label={sendLabelFor()}
        title={sendTitleFor()}
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink hover:brightness-110"
      >
        {busy && !canSteer ? <Clock size={15} /> : <ArrowUp size={17} />}
        <span className="r98-send-label">{t("chat.send")}</span>
      </button>
    );
  }
  const button = (
    <ComposerSendButton
      onClick={() => send()}
      disabled={attachmentPending || !filled || blocked}
      tone={ctaTone}
      queued={busy && !canSteer}
      label={sendLabelFor()}
      title={sendTitleFor()}
    />
  );
  if (voice) return <ComposerCtaSeat typed={filled} send={button} voice={voice} />;
  return !filled && composer.hideEmptySend ? null : button;
}

export function ComposerActionBar({
  bot,
  viewerLocal = false,
  group,
  remoteClient,
  locked,
  threadId,
  modelMenu,
  composerRowRef,
  dictating,
  voiceNoting,
  recording,
  engine,
  dictationShortcut,
  clickMic,
  pressMic,
  releaseMic,
  dictation,
  voiceNote,
  sendAfterDictation,
  ctaTone,
  retroSkin,
  send,
  attachmentPending,
  draftId,
  needsGoalDescription,
  sendBlock,
  busy,
  canSteer,
  sendLabelFor,
  sendTitleFor,
  nudgePeer,
  nudgeGroup,
  context,
  plan,
  trailingOrder = ["model", "context", "usage", "voice"],
  plusSlot,
  research,
  customize,
}: {
  bot?: Bot;
  /** A shared bot: the menu shows and saves this person's model and mode. */
  viewerLocal?: boolean;
  group?: Group;
  remoteClient: boolean;
  locked: boolean;
  threadId: string;
  modelMenu: RefObject<ComposerModelMenuControl | null>;
  composerRowRef: RefObject<HTMLDivElement | null>;
  dictating: boolean;
  voiceNoting: boolean;
  recording: boolean;
  engine: DictationEngine;
  dictationShortcut: string;
  clickMic: () => void;
  pressMic: () => void;
  releaseMic: () => void;
  dictation: {
    seconds: number;
    levels: number[];
    phase: string;
    stop: () => void;
    cancel: () => void;
  };
  voiceNote: {
    review?: boolean;
    seconds: number;
    bars: number[];
    phase: string;
    cancel: () => void;
    finish: () => void | Promise<void>;
  };
  sendAfterDictation: { current: boolean };
  ctaTone: CtaTone;
  retroSkin: boolean;
  send: () => void;
  attachmentPending: boolean;
  draftId: string;
  needsGoalDescription: boolean;
  sendBlock: unknown;
  busy: boolean;
  canSteer: boolean;
  sendLabelFor: () => string;
  sendTitleFor: () => string;
  nudgePeer?: { id: string; name: string; threadId?: string } | null;
  nudgeGroup?: { id: string; name: string } | null;
  /** The context's ring, and the plan's, where the bar draws them (#10385). */
  context?: ReactNode;
  plan?: ReactNode;
  /** Right-of-field movable items in order (D-20261126-014). */
  trailingOrder?: readonly ComposerBarItem[];
  /** The + cluster when the layout puts it right of the field. */
  plusSlot?: ReactNode;
  research?: ResearchToggle;
  customize?: ComposerCustomizeApi;
}) {
  const customizing = Boolean(customize?.customizing);
  // switched off with nothing to bring it back, the plan draws no seat (#10518 A)
  const planSeat = usePlanSeat();
  const wrap = (id: ComposerBarItem, node: ReactNode) => {
    if (!node) return null;
    if (!customize) return node;
    return (
      <ComposerMovable id={id} customizing={customizing} api={customize} className={id === "model" && !customizing ? COMPOSER_FOLDED_SLOT : undefined}>
        {node}
      </ComposerMovable>
    );
  };

  const modelChip = bot && !group && !remoteClient ? (
    // M-20261126-104: the model chip sits inside the message box again.
    // #2106: picking writes the bot's model for every thread. #4093: a narrow
    // box folds the chip away; the + menu's Model row opens the same menu
    // through menuControl.
    <span data-composer-model-chip="" className={COMPOSER_WIDE_ONLY}>
      <ModelPicker inComposer key={bot.threadId} bot={bot} threadId={threadId}
        viewerLocal={viewerLocal} menuControl={modelMenu}
        fallbackAnchor={() => composerRowRef.current?.querySelector<HTMLElement>("[data-composer-plus]") ?? null} />
    </span>
  ) : null;

  const liveSend = (voice?: ReactNode, retro = false) => (
    <ComposerLiveSend
      draftId={draftId}
      retro={retro}
      voice={voice}
      send={send}
      attachmentPending={attachmentPending}
      sendBlock={sendBlock}
      busy={busy}
      canSteer={canSteer}
      ctaTone={ctaTone}
      sendLabelFor={sendLabelFor}
      sendTitleFor={sendTitleFor}
      needsGoalDescription={needsGoalDescription}
    />
  );
  // the mic grows back into its seat once a dictation is over (#11695)
  const dictated = useRef(false);
  if (dictating) dictated.current = true;
  const voiceControl = locked || dictating || voiceNoting ? null : (
    <ComposerVoiceButton record={clickMic}
      arriving={dictated.current}
      engine={engine}
      draftId={draftId}
      dictation={<ComposerMicButton onClick={clickMic} onPress={pressMic} onRelease={releaseMic} needsSetup={!engine} engine={engine} shortcut={dictationShortcut} />}
      conversation={bot && !group ? <CallButton bot={bot} tone={ctaTone} onStart={() => noteVoiceModeUsed("conversation")} /> : undefined}
    />
  );
  // Send stays fixed at the end of the bar (D-20261126-014). Voice moves with
  // the order; when it is the last trailing item it still shares the CTA seat
  // with Send (the default look).
  const voiceOnTrailing = trailingOrder.includes("voice");
  const voiceIsLast = voiceOnTrailing && trailingOrder[trailingOrder.length - 1] === "voice";

  const slot = (id: ComposerBarItem): ReactNode => {
    switch (id) {
      case "plus": return wrap("plus", plusSlot ?? null);
      case "research": return research && (research.checked || customize?.customizing)
        ? wrap("research", <ComposerResearchChip research={research} customizing={Boolean(customize?.customizing)} />) : null;
      case "model": return wrap("model", modelChip);
      case "context": return wrap("context", context);
      case "usage": return wrap("usage", planSeat ? plan : null);
      case "voice":
        if (!voiceControl) return null;
        if (voiceIsLast) {
          // Hibou 98 draws its own Send, and a locked field has none. The
          // seat stays on voice, the same as when this bar did not read the
          // draft: a standard Send here stacked a second button on the retro one.
          if (retroSkin || locked) {
            return <ComposerCtaSeat typed={false} send={null} voice={wrap("voice", voiceControl)} />;
          }
          return liveSend(wrap("voice", voiceControl));
        }
        return wrap("voice", voiceControl);
      default: return null;
    }
  };

  return (
    <DictationMeters dictating={dictating}>
    {/* D-20261204-015: no Stop here; the activity line above the bar holds
        it (TurnPresence), and Escape or a typed "stop" still end the turn. */}
    {trailingOrder.map((id) => <span key={id} className="contents">{slot(id)}</span>)}
  {!locked && dictating && (
    <DictationChip
      seconds={dictation.seconds}
      levels={dictation.levels}
      processing={dictation.phase === "processing"}
      onStop={dictation.stop}
      onCancel={dictation.cancel}
      onSend={() => {
        sendAfterDictation.current = true;
        if (recording) dictation.stop();
      }}
      sendTone={ctaTone}
    />
  )}
  {!locked && voiceNoting && voiceNote.phase !== "preview" && (
    <VoiceNoteChip review={voiceNote.review}
      seconds={voiceNote.seconds}
      bars={voiceNote.bars}
      sending={voiceNote.phase === "sending"}
      onCancel={voiceNote.cancel}
      onSend={() => void voiceNote.finish()}
      sendTone={ctaTone}
    />
  )}
  {retroSkin && !locked && liveSend(undefined, true)}
  {/* Send fixed at the end when voice is absent from this side or not last. */}
  {!dictating && !voiceNoting && !retroSkin && !voiceIsLast && !locked ? liveSend() : null}
    {nudgePeer && <NudgeButton principalId={nudgePeer.id} name={nudgePeer.name} threadId={nudgePeer.threadId} />}
    {!nudgePeer && nudgeGroup && <NudgeButton groupId={nudgeGroup.id} name={nudgeGroup.name} />}
    </DictationMeters>
  );
}

type BarProps = { dictating: boolean; children: ReactNode };
type MeterPlaces = Map<HTMLElement, number>;

/** Read the rings before React swaps the microphone and capsule. Only
 * persistent rings travel, in either direction, with the capsule's spring. */
export class DictationMeters extends Component<BarProps> {
  private bar = createRef<HTMLDivElement>();
  private running: Animation[] = [];

  override getSnapshotBeforeUpdate(previous: BarProps): MeterPlaces | null {
    const bar = this.bar.current;
    if (!bar || previous.dictating === this.props.dictating) return null;
    const places: MeterPlaces = new Map();
    if (!prefersReducedMotion()) {
      for (const meter of bar.querySelectorAll<HTMLElement>("[data-composer-meter]")) {
        places.set(meter, meter.getBoundingClientRect().left);
      }
    }
    return places;
  }

  override componentDidUpdate(_props: BarProps, _state: unknown, places: MeterPlaces | null): void {
    if (!places) return;
    this.stop();
    for (const [meter, left] of places) {
      if (!meter.isConnected || !meter.animate) continue;
      const delta = left - meter.getBoundingClientRect().left;
      if (!delta) continue;
      this.running.push(meter.animate([
        { translate: `${delta}px`, easing: EASE.springOut },
        { translate: `${-Math.sign(delta) * 3}px`, offset: 0.62, easing: EASE.springOut },
        { translate: "0px" },
      ], { duration: MOTION_MS.enter }));
    }
  }

  private stop(): void {
    for (const animation of this.running) animation.cancel();
    this.running = [];
  }

  override componentWillUnmount(): void {
    this.stop();
  }

  override render(): ReactNode {
    return <div ref={this.bar} data-composer-actions className="composer-band flex items-center gap-2 ml-auto">{this.props.children}</div>;
  }
}
