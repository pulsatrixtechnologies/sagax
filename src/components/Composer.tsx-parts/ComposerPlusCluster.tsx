import { usePromptPins } from "./usePromptPins";
import type { ReactNode, RefObject } from "react";
import { ImagePlay, Target, X } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Bot, ConfigStatus, Group } from "@/state/store";
import type { DictationEngine } from "@/lib/composer-dictation";
import type { MyChromeRecordingResult } from "@/lib/my-chrome";
import { COMPOSER_NARROW_ONLY, COMPOSER_ROWS_ALWAYS, ComposerPlusMenu, type PlusMenuItem } from "../ComposerControls";
import { useLayoutPlusItems, type ResearchToggle } from "./useLayoutPlusItems";
import { usePlusPointing } from "./usePlusPointing";
import { useDraftReadAloudItems } from "./DraftReadAloud";
import { MemePicker, type MemeAttachmentPick } from "../MemePicker";
import { TeachChooserDialog, TeachStepsDialog } from "../TeachStepsDialog";
import { MyChromeRecordDialog } from "../MyChromeRecordDialog";

/** Research, on for the next message: a press turns it off. In the Customize
 * mode it stands as it looks when on, so it can be moved or hidden. */
export function ComposerResearchChip({ research, customizing }: { research: ResearchToggle; customizing: boolean }) {
  const look = "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-accent/35 bg-accent/10 px-3 text-[13px] text-accent transition-colors";
  if (customizing) return <span data-composer-research className={look}>{t("connectApps.filter.research")}</span>;
  if (!research.checked) return null;
  return (
    <button type="button" data-composer-research aria-pressed onClick={research.toggle} className={look}>
      {t("connectApps.filter.research")}
      <X size={14} aria-hidden="true" />
    </button>
  );
}

/** The + control and the dialogs that hang off it (attach, GIF, teach, goal). */
export function ComposerPlusCluster({
  draftId, edit, fail,
  locked,
  bot,
  group,
  composerRowRef,
  fileInput,
  plusItems,
  plusRows,
  onSendMeme,
  memesOpen,
  setMemesOpen,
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
  research,
  readingBot,
  tts,
  startDraftWith,
  engine,
  goalModeOn,
  leaveGoalMode,
  attachmentPending,
  trailing = false,
  rowsAlways = false,
}: {
  draftId: string;
  edit: (text: string) => void;
  fail: (message: string) => void;
  locked: boolean;
  bot?: Bot;
  group?: Group;
  composerRowRef: RefObject<HTMLDivElement | null>;
  fileInput: RefObject<HTMLInputElement | null>;
  plusItems: PlusMenuItem[];
  plusRows?: (close: () => void) => ReactNode;
  onSendMeme?: (attachment: MemeAttachmentPick) => void;
  memesOpen: boolean;
  setMemesOpen: (open: boolean) => void;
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
  research?: ResearchToggle;
  /** Whose voice reads the draft: the bot, or a room's first bot. */
  readingBot?: Bot;
  tts?: ConfigStatus["tts"];
  startDraftWith: (command: "/learn " | "/setup ") => void;
  engine: DictationEngine | null;
  goalModeOn: boolean;
  leaveGoalMode: () => void;
  attachmentPending: boolean;
  /** The + sits right of the field (Customize): its menu ends on the +'s end edge (#8289). */
  trailing?: boolean;
  /** The folded rows never fold away (#8501): the layout keeps the model chip
   * out of the bar, so the + menu's Model row is the model's only entry. */
  rowsAlways?: boolean;
}) {
  const prompts = usePromptPins(draftId, edit, fail);
  const readDraft = useDraftReadAloudItems(draftId, prompts.open, readingBot, tts);
  // The layout's list (the Claude layout's files, connections and memory
  // switch, #8701): without GIF, teach nor listen; the default layout keeps
  // the whole list.
  const withGif: PlusMenuItem[] = onSendMeme
    ? plusItems.flatMap((item) => item.id === "attach"
      ? [item, {
        id: "gif",
        group: "add" as const,
        label: t("composer.plus.gif"),
        icon: <ImagePlay size={16} aria-hidden="true" />,
        disabled: attachmentPending || locked,
        onSelect: () => setMemesOpen(true),
      }]
      : [item])
    : plusItems;
  const pointing = usePlusPointing(withGif, bot, group);
  const { items, dialog } = useLayoutPlusItems(pointing.items, bot, group, research);
  if (locked) return null;
  const plusAnchorRef = {
    get current() { return composerRowRef.current?.querySelector<HTMLElement>("[data-composer-plus]") ?? null; },
  };
  return (
    <>
      <ComposerPlusMenu items={[...readDraft, ...prompts.items, ...items]} onOpenChange={(open) => { prompts.setOpen(open); pointing.onOpenChange(open); }} rows={plusRows} rowsClassName={rowsAlways ? COMPOSER_ROWS_ALWAYS : COMPOSER_NARROW_ONLY} align={trailing ? "end" : "start"} />
      {dialog}
      {onSendMeme && (
        <MemePicker
          open={memesOpen}
          onClose={() => setMemesOpen(false)}
          anchorRef={plusAnchorRef}
          onPick={onSendMeme}
          onUploadLocal={() => fileInput.current?.click()}
        />
      )}
      {teachChooser && bot && <TeachChooserDialog botName={bot.name}
        anchorRef={plusAnchorRef}
        onShow={browserTeach ? showInBrowser : undefined}
        onShowInMyChrome={myChromeOffered ? () => setMyChromeRecord(true) : undefined}
        onDescribe={learnAvailable ? () => startDraftWith("/learn ") : undefined} onClose={() => setTeachChooser(false)} />}
      {myChromeRecord && bot && <MyChromeRecordDialog botId={bot.id} botName={bot.name} dictationEngine={engine}
        anchorRef={plusAnchorRef}
        onDone={(result) => { setMyChromeTaught(result); setMyChromeRecord(false); }} onClose={() => setMyChromeRecord(false)} />}
      {myChromeTaught && bot && <TeachStepsDialog botId={bot.id} botName={bot.name} steps={myChromeTaught.steps} recordedAt={myChromeTaught.recordedAt}
        replay={myChromeTaught.replay} onClose={() => setMyChromeTaught(null)} />}
      {((group && !group.dm) || !group) && goalModeOn && (
        <button
          type="button"
          data-composer-goal
          aria-pressed
          aria-label={t("composer.goal.aria")}
          title={t("composer.goal.title")}
          onClick={leaveGoalMode}
          className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-accent/35 bg-accent/10 px-3 text-[13px] text-accent transition-colors"
        >
          <Target size={14} aria-hidden="true" />
          /goal
        </button>
      )}
    </>
  );
}
