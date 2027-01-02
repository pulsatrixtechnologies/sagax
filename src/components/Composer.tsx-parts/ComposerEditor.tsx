import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { currentDraftText, subscribeDraftText } from "@/lib/drafts";
import { activeLocale } from "@/lib/i18n";
import type { DictationEngine } from "@/lib/composer-dictation";
import type { ConfigStatus } from "@/state/store";
import { cn } from "@/lib/cn";
import { composerPlaceholder } from "@/lib/composer-placeholder";
import { ultracodeFromSelection } from "@/lib/ultracode-chrome";
import { isDictationHold } from "@/lib/composer-dictation";
import type { Bot, Group } from "@/state/store";
import type { RoomMentionPerson } from "@/lib/person-mentions";
import { MentionTextarea } from "../MentionTextarea";
import { ComposerPageCiteStrip } from "../PageComposerParts";
import { ComposerReplyStrip } from "../ReplyQuote";
import type { PlusMenuItem } from "../ComposerControls";
import type { MemeAttachmentPick } from "../MemePicker";
import type { MyChromeRecordingResult } from "@/lib/my-chrome";
import { groupComposerHint, jevRoomRoutingOn } from "@/lib/group-routing";
import type { PageCiteDraft } from "@/lib/page-cite-draft";
import type { Message } from "@/state/store";
import { useUiZoneProps } from "@/components/ui-customize";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { MOTION_MS } from "@/lib/motion";
import { INLINE_BOX, ONE_ROW_BOX, useComposerBox, WRAP_DRAFT_BOX } from "./composer-layout";
import { useComposerGrowth } from "./composer-growth";
import { useComposerOneRow } from "./composer-one-row";

/** The composer's field: the menu family's edge (`menu-edge`, the account
 * menu's hairline and shadow), a softer focus step, the raised fill. */
export const COMPOSER_PILL = "@container/composer relative z-[1] min-h-11 rounded-[22px] menu-edge bg-composer px-2 py-[5px] transition-colors not-focus-within:hover:border-[var(--composer-hover-edge)] focus-within:border-[var(--composer-focus-edge)]";

/** The field alone subscribes to the draft. The editor around it does not,
 * so a key does not render the action bar. */
function ComposerDraftField({
  draftId,
  inputRef,
  onEditText,
  setCaret,
  setDismissedAt,
  setDismissedSlashAt,
  ...props
}: {
  draftId: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onEditText: (next: string) => void;
  setCaret: (n: number | ((prev: number) => number)) => void;
  setDismissedAt: (v: number | null) => void;
  setDismissedSlashAt: (v: number | null) => void;
} & Omit<Parameters<typeof MentionTextarea>[0], "value" | "inputRef" | "onChange">) {
  // Read on this render only. A key must not re-render the field: the
  // textarea keeps what the person typed, and the sizer catches up next frame.
  // An edit that did not come from the field (dictation, a slash command, a
  // cleared send) writes the textarea here. The listener bails out when the
  // field already shows the text, so a key does not render.
  const text = currentDraftText(draftId);
  useEffect(() => subscribeDraftText(draftId, () => {
    const input = inputRef.current;
    const next = currentDraftText(draftId);
    if (!input || input.value === next) return;
    input.value = next;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }), [draftId, inputRef]);
  return (
    <MentionTextarea
      {...props}
      inputRef={inputRef}
      value={text}
      onChange={(e) => {
        onEditText(e.target.value);
        setCaret(e.target.selectionStart ?? e.target.value.length);
        setDismissedAt(null);
        setDismissedSlashAt(null);
      }}
    />
  );
}

export function ComposerEditor({
  bot,
  group,
  members,
  storeBots,
  roomPeople,
  locked,
  replyTo,
  onClearReply,
  pageCite,
  onClearPageCite,
  composerRowRef,
  fileInput,
  onPickFiles,
  plusItems,
  teachChooser,
  setTeachChooser,
  browserTeach,
  showInBrowser,
  myChromeOffered,
  myChromeRecord,
  setMyChromeRecord,
  myChromeTaught,
  setMyChromeTaught,
  learnAvailable,
  startDraftWith,
  engine,
  goalModeOn,
  leaveGoalMode,
  inputRef,
  draftId,
  onEditText,
  setCaret,
  setDismissedAt,
  setDismissedSlashAt,
  handlePaste,
  onKeyDown,
  micHold,
  dictation,
  approval,
  openQuestions,
  attachmentPending,
  recording,
  busy,
  channelMode,
  config,
  composerAria,
  onSendMeme,
  plusRows,
  below,
  above,
  leading,
  suggestion,
  children,
}: {
  bot?: Bot;
  group?: Group;
  members?: Bot[];
  storeBots: Bot[];
  roomPeople: RoomMentionPerson[];
  locked: boolean;
  replyTo?: Message | null;
  onClearReply?: () => void;
  /** Passage selected on an open page, waiting with the next send (#5464). */
  pageCite?: PageCiteDraft | null;
  onClearPageCite?: () => void;
  composerRowRef: RefObject<HTMLDivElement | null>;
  fileInput: RefObject<HTMLInputElement | null>;
  onPickFiles: (files: FileList | null) => void;
  plusItems: PlusMenuItem[];
  teachChooser: boolean;
  setTeachChooser: (v: boolean) => void;
  browserTeach: boolean;
  showInBrowser: () => void;
  myChromeOffered: boolean;
  myChromeRecord: boolean;
  setMyChromeRecord: (v: boolean) => void;
  myChromeTaught: MyChromeRecordingResult | null;
  setMyChromeTaught: (v: MyChromeRecordingResult | null) => void;
  learnAvailable: boolean;
  startDraftWith: (command: "/learn " | "/setup ") => void;
  engine: DictationEngine | null;
  goalModeOn: boolean;
  leaveGoalMode: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  draftId: string;
  onEditText: (next: string) => void;
  setCaret: (n: number | ((prev: number) => number)) => void;
  setDismissedAt: (v: number | null) => void;
  setDismissedSlashAt: (v: number | null) => void;
  handlePaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  micHold: { current: { at: number; started: boolean } | null };
  dictation: { stop: () => void };
  approval: unknown;
  openQuestions: { id?: string }[];
  attachmentPending: boolean;
  recording: boolean;
  busy: boolean;
  channelMode: "chat" | "goal";
  config: ConfigStatus | null | undefined;
  composerAria: string;
  /** #2121: pick a meme and send it now. */
  onSendMeme?: (attachment: MemeAttachmentPick) => void;
  /** The + menu's rows that a narrow capsule folds into it (#4093). */
  plusRows?: (close: () => void) => ReactNode;
  /** The quiet row under the box (context / usage when placement is below). */
  below?: ReactNode;
  /** Row above the box (usage when placement is above). */
  above?: ReactNode;
  /** Left-of-field controls (D-20261126-014). Built by ComposerShell. */
  leading?: ReactNode;
  /** The message-box suggestion, drawn over the field while the box is
   * empty (M-20261216-012). Built by Composer. */
  suggestion?: ReactNode;
  children?: ReactNode;
}) {
  // plusItems and related props stay on the signature so ComposerShell can
  // keep passing them while the + cluster is composed outside; unused here.
  void plusItems; void plusRows; void onSendMeme; void teachChooser; void setTeachChooser;
  void browserTeach; void showInBrowser; void myChromeOffered; void myChromeRecord;
  void setMyChromeRecord; void myChromeTaught; void setMyChromeTaught; void learnAvailable;
  void startDraftWith; void engine; void goalModeOn; void leaveGoalMode;
  const zoneProps = useUiZoneProps("composerBar");
  // the layout's box (lots D3b, D3d): one line under Claude's, its own words in a 1:1 conversation, its home's
  const { inline, centered, words, wrapDraft, oneRow } = useComposerBox(bot);
  const rowWidthRef = useRef<HTMLDivElement>(null);
  useComposerOneRow(composerRowRef, rowWidthRef, inline && Boolean(oneRow));
  const boxRef = useRef<HTMLDivElement>(null);
  // Claude's reference takes 200 ms (#11827)
  const claude = useInterfaceLayout().id === "claude";
  useComposerGrowth(boxRef, composerRowRef, draftId, claude ? MOTION_MS.ui : undefined);
  useEffect(() => {
    const row = composerRowRef.current;
    const sizer = row?.querySelector<HTMLTextAreaElement>(".mention-editor-sizer");
    if (!wrapDraft || !row || !sizer || typeof ResizeObserver === "undefined") return;

    // Always test the inline width. A second line can fit on one line again
    // above the controls, which would otherwise toggle the row forever.
    let tall = false;
    const measure = () => {
      const style = getComputedStyle(sizer);
      const line = parseFloat(style.lineHeight) + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      tall = row.hasAttribute("data-wrapped") && sizer.scrollHeight > Math.round(line);
      if (tall) return;
      row.removeAttribute("data-wrapped");
      const wrapped = row.toggleAttribute("data-wrapped", sizer.scrollHeight > Math.round(line));
      // The field takes its full-width height in the same frame, never the
      // narrow column's first.
      if (wrapped && claude && inputRef.current) inputRef.current.style.height = `${sizer.scrollHeight}px`;
    };
    // Changing the observed row inside its own resize delivery causes a loop.
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(row);
    observer.observe(sizer);
    // Deleting text on a single full-width line need not resize the sizer.
    // A key under several lines reads no layout: fewer lines do resize it.
    const onInput = () => {
      if (row.hasAttribute("data-wrapped") && !tall) schedule();
    };
    row.addEventListener("input", onInput);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      row.removeEventListener("input", onInput);
      row.removeAttribute("data-wrapped");
    };
  }, [composerRowRef, inputRef, wrapDraft, claude]);
  return (
    <div className="relative">
      {above}
      {/* App-ground from the pill midline down, full-bleed. Bubbles may
          tuck into the top half of the radius; they must not show below
          center. End at the dock's pb-12 padding: a viewport-height
          backdrop extends the document and lets focus scroll the header
          away. Only the decoration is bounded; upward menus stay free. */}
      <div
        aria-hidden
        data-composer-backdrop
        // from the box's top radius down (22 px, half of a one-line box): the row under the box sits on it too
        className="pointer-events-none absolute -left-[50vw] -right-[50vw] -bottom-4 top-[22px] bg-app [[data-page-stage-chat]_&]:hidden"
      />
    {/* #8107: the editor keeps the box's full width on its own line; the
        controls sit in a footer row below it, the + bottom-left and the
        action bar bottom-right, so a long message never wraps in a narrow
        column beside them. The box grows upward as the text grows.
        One line is 44 px tall, the reference's bar (#4152): the 32 px band,
        5 px above and below, the hairline. */}
    <div
      ref={boxRef}
      data-tour="composer"
      // the message box: a level of the mode menu opened over it stops at the menu's bottom (ModeMenuLevel.tsx)
      data-composer-box=""
      {...zoneProps}
      data-ultracode={bot && ultracodeFromSelection(bot.modelSelection) ? "" : undefined}
      data-composer-inline={inline ? "" : undefined}
      className={cn(
        COMPOSER_PILL,
        bot && ultracodeFromSelection(bot.modelSelection) && "ultracode-chrome",
        inline && (wrapDraft ? WRAP_DRAFT_BOX : oneRow ? ONE_ROW_BOX : INLINE_BOX),
        inline && centered && "[&_[data-composer-row]]:items-center",
      )}
    >
    {replyTo && (
      <ComposerReplyStrip
        message={replyTo}
        fallbackName={bot?.name}
        onClear={onClearReply}
        rowState={`${replyTo.kind}:${replyTo.channelMode ?? ""}`}
        theme={typeof document === "undefined" ? "" : (document.documentElement.dataset.skin ?? "")}
        locale={activeLocale()}
        settingsName={config?.profile?.name ?? ""}
      />
    )}
    {pageCite && <ComposerPageCiteStrip cite={pageCite} onClear={onClearPageCite} />}
    {/* as wide as the row, never taller: what composer-one-row.ts observes */}
    <div ref={rowWidthRef} aria-hidden="true" />
    <div ref={composerRowRef} data-composer-row className="flex flex-wrap items-end gap-1">
      <input
        ref={fileInput}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void onPickFiles(e.target.files);
          // same file twice in a row still fires onChange
          e.target.value = "";
        }}
      />
      {!locked && leading && (
        <div className="composer-band flex flex-wrap items-center gap-2">
          {leading}
        </div>
      )}
      {/* The field in its own positioning context: the message-box suggestion
          draws over it while the box is empty (M-20261216-012). The field's
          full-width row classes (#8107) moved here with it. */}
      <div className="order-first basis-full relative min-w-0 flex-1">
      <ComposerDraftField
      draftId={draftId}
      inputRef={inputRef}
      peers={group ? [...(members ?? []), ...roomPeople.map((person) => ({ name: person.name, person: true as const }))] : storeBots.filter((member) => member.id !== bot?.id)}
      everyone={Boolean(group && !group.dm)}
      // the message is composed in the writer's language, not the UI's
      dir="auto"
      rows={1}
      onEditText={onEditText}
      setCaret={setCaret}
      setDismissedAt={setDismissedAt}
      setDismissedSlashAt={setDismissedSlashAt}
      onPaste={handlePaste}
      onKeyUp={(e) => {
        setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0);
        // letting go of the shortcut after a hold ends the dictation
        if (e.key.toLowerCase() === "d" || e.key === "Meta" || e.key === "Control") {
          const hold = micHold.current;
          micHold.current = null;
          if (hold?.started && isDictationHold(hold.at, Date.now())) dictation.stop();
        }
      }}
      onClick={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
      onKeyDown={onKeyDown}
      // an upload in flight must not disable the box: a disabled element
      // drops keyboard focus and never gets it back, so the writer had to
      // click the input again after every pasted image (#1014). send()
      // already refuses while an attachment is pending. A pending
      // approval does not disable it either (2026-10-29).
      disabled={locked}
      aria-busy={bot?.awaitingThreadSnapshot || undefined}
      placeholder={composerPlaceholder({
        approval: Boolean(approval),
        question: openQuestions.length > 0,
        attachmentPending,
        recording,
        busy,
        groupName: group?.name,
        goalMode: channelMode === "goal",
        groupHint: () => groupComposerHint(group!, members ?? [], { jevOn: jevRoomRoutingOn(config) }),
        botName: bot?.name ?? "",
        botTitle: bot?.title,
        layout: words,
      })}
      aria-label={composerAria}
        className="block w-full resize-none overflow-y-auto bg-transparent chat-input-text px-1 py-1.5 focus:outline-none"
      />
      {suggestion}
      </div>
      {children}
    </div>
    </div>
    {below}
    </div>
  );
}
