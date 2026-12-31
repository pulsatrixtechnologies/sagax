// A project's page in the Grok Bot layout (D-20261220-109, D-20261220-113,
// #11368): a conversation of the layout, not a Tools page. The reference app
// has no page of its own for a project: a project is a conversation, and an
// empty one opens on a welcome, measured in the installed app: a 52px tile, the
// name 26/32 medium, the description 14/20 in grey, a row of chips (12/16, a
// 0.5px ring), then the actions, 12px apart, at the left of the message column
// and just over the message box, 72px clear of the top. The project's settings
// stand in the panel on the right. What Sagax adds (where the project works, its
// instructions, its files, its conversations) takes that language: the chips
// and the panel hold them, and each fact shows once.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, FileText, Paperclip, Pencil, Settings } from "lucide-react";

import type { Bot } from "@/state/store";
import { useChatColumnClass, useChatComposerShellClass } from "@/lib/chat-bubble-width";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { ProjectPlaceWords } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { BotAvatar } from "../Avatar";
import { CHAT_PILL_AVATAR_PX, CHAT_PILL_CLASS, PillName } from "../BotHeaderPill";
import { ChatBottomEdge, ChatHeaderBar, HEADER_CONTROLS_RESERVE_VAR } from "../ChatHeaderBar";
import { COMPOSER_PILL } from "../Composer.tsx-parts/ComposerEditor";
import { ComposerSendButton } from "../ComposerControls";
import { PageLookProvider, PageTopStrip } from "../content-page";
import { DetailPanel } from "../DetailPanel";
import { useUiCustomize } from "../ui-customize";
import { ProjectFilesCard, ProjectInstructionsCard, type InstructionsDraft } from "./ProjectContentCards";
import { useProjectControls } from "./ProjectCreations";
import { ProjectPlaceLine } from "./ProjectPlaceLine";
import { ProjectTile } from "./ProjectTile";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
/** The reference's chip: 3px over a 12/16 line, a 0.5px ring, the elevated fill, 200px at most (wider here: it holds a folder). */
const CHIP = cn("inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full border-[0.5px] border-hairline bg-elevated px-2 py-[3px] text-[12px] leading-4 text-ink-secondary transition-colors duration-micro ease-out-quint hover:text-ink motion-reduce:transition-none touch:min-h-11 touch:px-3", FOCUS);
const ACTION = cn("ui-button ui-button-md inline-flex items-center gap-1.5 touch:min-h-11", FOCUS);
const QUIET_ACTION = cn(ACTION, "bg-transparent text-ink-secondary hover:bg-hover hover:text-ink");

const CORNER_EYES = "@max-[600px]/chathead:[&_.ui-movable-hide]:absolute @max-[600px]/chathead:[&_.ui-movable-hide]:-right-1.5 @max-[600px]/chathead:[&_.ui-movable-hide]:-top-1.5 @max-[600px]/chathead:[&_.ui-movable-hide]:z-[1] @max-[600px]/chathead:[&_.ui-movable-hide]:m-0 @max-[600px]/chathead:[&_.ui-movable-hide]:border-[0.5px] @max-[600px]/chathead:[&_.ui-movable-hide]:border-circle-ring @max-[600px]/chathead:[&_.ui-movable-hide]:bg-elevated";

/** The head of a page of this layout: the floating bar of its conversations over the page. */
export function ProjectHead({ onBack, center, children }: { onBack?: ReactNode; center?: ReactNode; children?: ReactNode }) {
  // On narrow headers let the bot shrink in the space between the actual controls, and set each eye on its control's
  // corner instead of beside it: the bot's name gets that room, and the head keeps its one row, so the page stays still.
  const customizing = useUiCustomize().active;
  const reserve = customizing ? "188px" : "108px";
  return (
    <ChatHeaderBar data-project-header="" start={onBack} center={center} className={customizing ? CORNER_EYES : undefined}
      startClassName={customizing ? "shrink-0 max-w-none" : undefined}
      centerClassName={customizing && center ? "min-w-0 [&>.ui-movable]:min-w-0 @max-[600px]/chathead:static @max-[600px]/chathead:max-w-none!" : undefined}
      style={{ [HEADER_CONTROLS_RESERVE_VAR]: reserve } as CSSProperties}>
      {children}
    </ChatHeaderBar>
  );
}

export function ProjectBack({ onBack }: { onBack: () => void }) {
  return <button type="button" data-page-back="" onClick={onBack} aria-label={t("projects.back")} title={t("projects.back")} className={CIRCLE_CLOSE_BUTTON}><ArrowLeft {...CIRCLE_ICON} aria-hidden="true" /></button>;
}

type Section = "instructions" | "files";
/** What opened the panel: a chip's section (none from the gear), and whether the person asked to write. */
type PanelRequest = { section?: Section; write?: boolean };

/** The instructions being written, by project, until they are saved or cancelled: leaving the page loses no word. */
const drafts = new Map<string, string>();
function useHeldDraft(botId: string, projectId: string): InstructionsDraft {
  const key = `${botId}:${projectId}`;
  const [draft, setDraft] = useState<string | null>(() => drafts.get(key) ?? null);
  const hold = useCallback((next: string | null) => {
    // an empty editor is not worth holding past the page: brought back later, it would hide what is saved
    if (next) drafts.set(key, next);
    else drafts.delete(key);
    setDraft(next);
  }, [key]);
  return [draft, hold];
}

/** Where the head draws its controls: its left end, its centre, its right end. */
const HEAD_SLOTS = [["back"], ["bot"], ["details", "more"]];
/** The welcome's two rows: the chips, then the actions. */
const WELCOME_SLOTS = [["place"], ["instructions", "files", "edit"]];

export function ProjectConversationPage({ bot, project, words, menu, content, fresh, draft, onDraft, sending, error, onStart, onBack, onEdit, onPlace, dialogs }: {
  bot: Bot;
  project: ProjectFolder;
  words: ProjectPlaceWords;
  /** The project's "..." (RowMenu). */
  menu: ReactNode;
  /** The tabs and what they list. */
  content: ReactNode;
  /** Nothing in it yet: the welcome and its actions, no tabs. */
  fresh: boolean;
  draft: string;
  onDraft: (text: string) => void;
  sending: boolean;
  error: string | null;
  onStart: () => void;
  onBack: () => void;
  onEdit: () => void;
  onPlace: () => void;
  dialogs: ReactNode;
}) {
  const head = useProjectControls("projectHead", HEAD_SLOTS);
  const page = useProjectControls("projectPage");
  const facts = useProjectControls("projectFacts", fresh ? WELCOME_SLOTS : undefined);
  const [panel, setPanel] = useState<PanelRequest | null>(null);
  const root = useRef<HTMLElement>(null);
  // the button that opened the panel, drawn again since or not; the gear when its chip is gone
  const opener = () => root.current?.querySelector<HTMLElement>(panel?.section ? `[data-project-open-${panel.section}]` : "[data-project-details-toggle]")
    ?? root.current?.querySelector<HTMLElement>("[data-project-details-toggle]");
  // held out of the panel, so closing it keeps what was being written
  const instructionsDraft = useHeldDraft(bot.id, project.id);
  const column = useChatColumnClass();
  const dock = useChatComposerShellClass();
  const files = project.project?.files ?? 0;
  const instructed = (project.project?.instructions?.bytes ?? 0) > 0;
  const description = project.project?.description?.trim();

  const headControls = head.render((id, label) => {
    if (id === "back") return <ProjectBack onBack={onBack} />;
    if (id === "bot") {
      return (
        <div data-project-bot="" className={CHAT_PILL_CLASS}>
          <span className="flex shrink-0 items-center"><BotAvatar bot={bot} size={CHAT_PILL_AVATAR_PX} motion="none" motionKey={0} animated={false} /></span>
          <PillName name={bot.name} label={bot.title} />
        </div>
      );
    }
    if (id === "details") {
      return (
        <button type="button" data-project-details-toggle="" aria-expanded={panel !== null} aria-label={label} title={label} onClick={() => setPanel(panel ? null : {})}
          className={cn(CIRCLE_CLOSE_BUTTON, panel && "bg-circle-hover")}><Settings {...CIRCLE_ICON} aria-hidden="true" /></button>
      );
    }
    return <PageLookProvider value="profile">{menu}</PageLookProvider>;
  });
  const headOf = (id: string) => headControls.filter((control) => control.key === id);

  const factControls = facts.render((id, label) => {
    if (id === "place") {
      return (
        <button type="button" data-project-change-place="" aria-label={`${words.label}. ${t("projects.place.change")}`} title={`${words.title}\n${t("projects.place.change")}`} onClick={onPlace} className={CHIP}>
          <ProjectPlaceLine words={words} className="text-[12px] text-inherit" />
        </button>
      );
    }
    if (id === "instructions") {
      const Icon = <FileText size={fresh ? 14 : 12} className="shrink-0" aria-hidden="true" />;
      return <button type="button" data-project-open-instructions="" onClick={() => setPanel({ section: "instructions", write: !instructed })} className={fresh ? ACTION : CHIP}>{Icon}{instructed ? label : t("projects.instructions.add")}</button>;
    }
    if (id === "files") {
      const Icon = <Paperclip size={fresh ? 14 : 12} className="shrink-0" aria-hidden="true" />;
      return <button type="button" data-project-open-files="" onClick={() => setPanel({ section: "files" })} className={fresh ? QUIET_ACTION : CHIP}>{Icon}{files ? t(files === 1 ? "projects.files.one" : "projects.files.many", { count: files }) : t("projects.files.add")}</button>;
    }
    // the reference offers it on the welcome only; the "..." menu always holds it
    return fresh ? <button type="button" data-project-open-edit="" onClick={onEdit} className={QUIET_ACTION}><Pencil size={14} aria-hidden="true" />{label}</button> : null;
  });

  const startPlaceholder = t("projects.start", { name: project.name });
  const blocks = page.render((id) => {
    if (id === "identity") {
      return (
        <div data-project-identity="" className="flex min-w-0 flex-col items-start gap-3">
          <ProjectTile project={project} size={52} flat />
          <div className="flex w-full min-w-0 flex-col items-start gap-1">
            <h1 className="m-0 text-[26px] font-medium leading-8 tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">{project.name}</h1>
            {description
              ? <p className="m-0 whitespace-pre-wrap text-[14px] leading-5 text-ink-secondary [overflow-wrap:anywhere]">{description}</p>
              : <button type="button" data-project-add-description="" onClick={onEdit} className={cn("min-h-6 rounded-md py-0.5 text-[13px] leading-[18px] text-ink-secondary hover:text-ink", FOCUS)}>{t("projects.description.add")}</button>}
          </div>
        </div>
      );
    }
    if (id === "facts") {
      if (!factControls.length) return null;
      // the welcome keeps the reference's two rows: the chips, then the actions
      const chips = fresh ? factControls.filter((control) => control.key === "place") : factControls;
      const actions = fresh ? factControls.filter((control) => control.key !== "place") : [];
      return (
        <div {...facts.props} role="group" aria-label={t("projects.facts")} className="flex min-w-0 flex-col gap-3">
          {chips.length > 0 && <div className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</div>}
          {actions.length > 0 && <div data-project-actions="" className="flex flex-wrap items-center gap-2 pt-1">{actions}</div>}
        </div>
      );
    }
    if (id === "content") return fresh ? null : <div className="flex min-w-0 flex-col gap-2 pt-3">{content}</div>;
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {error && <p role="alert" className="m-0 px-2 text-[13px] leading-[18px] text-danger">{error}</p>}
        <form data-project-start="" className={cn(COMPOSER_PILL, "pointer-events-auto flex items-center gap-1 focus-within:outline-2 focus-within:outline-focus")} onSubmit={(event) => { event.preventDefault(); onStart(); }}>
          <input value={draft} disabled={sending} onChange={(event) => onDraft(event.target.value)} placeholder={startPlaceholder} aria-label={startPlaceholder}
            className="h-8 min-w-0 flex-1 text-ellipsis bg-transparent px-2 text-[15px] leading-[22px] text-ink outline-none placeholder:text-ink-tertiary" />
          {draft.trim() && <ComposerSendButton onClick={onStart} disabled={sending} queued={false} label={t("projects.startSend")} title={t("projects.startSend")} />}
        </form>
      </div>
    );
  });
  // the message box is docked while it is the page's last element; moved up, it takes its place in the column
  const docked = blocks.at(-1)?.key === "start" ? blocks.at(-1) : null;
  const flow = docked ? blocks.slice(0, -1) : blocks;

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1">
      <main ref={root} data-project-page={project.id} data-project-look="conversation" className="relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink">
        <PageTopStrip />
        <div {...head.props} className="content-card-body relative flex min-h-0 flex-1 flex-col">
          <ProjectHead onBack={headOf("back")} center={headOf("bot")}>
            {headControls.filter((control) => control.key !== "back" && control.key !== "bot")}
          </ProjectHead>
          <div {...page.props} className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-4 pb-6 pt-[72px]">
              <div data-project-column="" className={cn(column, "shrink-0", fresh && "mt-auto")}>{flow}</div>
            </div>
            {docked && <ChatBottomEdge><div className={dock}><div className="pointer-events-auto">{docked}</div></div></ChatBottomEdge>}
          </div>
        </div>
      </main>
      {panel && <ProjectDetails key={project.id} bot={bot} project={project} at={panel} draft={instructionsDraft} returnFocus={opener} onClose={() => setPanel(null)} />}
      {dialogs}
    </div>
  );
}

/** "Project settings", the reference's own panel: its sections are the bot panel's cards. */
function ProjectDetails({ bot, project, at, draft, returnFocus, onClose }: {
  bot: Bot;
  project: ProjectFolder;
  at: PanelRequest;
  draft: InstructionsDraft;
  returnFocus: () => HTMLElement | null | undefined;
  onClose: () => void;
}) {
  const sections = useProjectControls("projectDetails");
  const customizing = useUiCustomize().active;
  // hidden from the panel, a section still opens from its own chip, as the bot's history does from the command palette
  const asked = at.section && !customizing && !sections.list.includes(at.section) ? at.section : null;
  const card = (id: string) => id === "instructions"
    ? <ProjectInstructionsCard botId={bot.id} project={project} held={draft} write={at.write} onLoaded={onLoaded} />
    : <ProjectFilesCard botId={bot.id} project={project} onLoaded={onLoaded} />;
  const body = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(0);
  const onLoaded = () => setLoaded((count) => count + 1);
  // Once the person scrolls, points or types in the panel, its content arriving late no longer moves it.
  const used = useRef(false);
  useEffect(() => {
    used.current = false;
    const panel = body.current?.closest<HTMLElement>("[data-detail-panel-body]");
    if (!at.section || !panel) return;
    // Focus follows what was asked: the editor to write (it takes the focus itself when it is only being drawn), else the section.
    const wanted = panel.querySelector<HTMLElement>(`[data-project-card-section="${at.section}"]`);
    const editor = at.write ? wanted?.querySelector<HTMLElement>("[data-project-instructions-editor]") : null;
    (editor ?? wanted)?.focus({ preventScroll: true });
    const use = () => { used.current = true; };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const name of events) panel.addEventListener(name, use, { passive: true });
    return () => { for (const name of events) panel.removeEventListener(name, use); };
  }, [at]);
  // Reveal the section, and again as the cards' content arrives: before it, there is little to scroll (#11435).
  useEffect(() => {
    const panel = body.current?.closest<HTMLElement>("[data-detail-panel-body]");
    const section = at.section && panel?.querySelector(`[data-project-card-section="${at.section}"]`);
    if (!panel || !section || used.current) return;
    // The panel slides in. Scrolling ancestors here would move the window too.
    const target = section.getBoundingClientRect();
    const viewport = panel.getBoundingClientRect();
    panel.scrollTop += Math.min(target.top - viewport.top, Math.max(0, target.bottom - viewport.bottom));
  }, [at, loaded]);
  return (
    <DetailPanel label={t("projects.details")} title={t("projects.details")} returnFocus={returnFocus} onClose={onClose} data-project-details="">
      <div ref={body} {...sections.props} className="flex flex-col gap-5 px-3 py-4">
        {asked && card(asked)}
        {sections.render(card)}
      </div>
    </DetailPanel>
  );
}
