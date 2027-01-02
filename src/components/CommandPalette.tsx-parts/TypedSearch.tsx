// The Claude layout's search (interface layout `search: "typed"`, #10941): one
// window at the centre, a field, the kinds of things as tabs, then what waits
// for the person, the latest conversations and a few actions; while they type,
// every kind that matches. The rows come from the palette's own sections, the
// recents and the page catalogue: nothing here is a second index.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Bot as BotIcon, CalendarClock, CornerDownLeft, FileText, GalleryVerticalEnd, MessageCirclePlus, MessageSquare, MessagesSquare, UserPlus, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { setLibraryPage } from "@/lib/library-page";
import { navigate } from "@/lib/view-transitions";
import { fetchPageCatalog } from "@/lib/page-catalog";
import type { PaletteAction, PaletteItem, PaletteSection } from "@/lib/palette-commands";
import { rankFuzzy } from "@/lib/palette-rank";
import { projectList } from "@/lib/projects";
import { plainPreviewText } from "@/lib/plain-preview";
import type { SearchHit } from "@/lib/search-hit";
import { scheduleLabelCompact } from "@/lib/schedule-label";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import type { LocaleKey } from "@/locales";
import type { Action, AppState } from "@/state/store";
import type { PublishedPageSummary } from "../../../shared/published-pages";
import { useRecentDays } from "../RecentThreads";
import { attentionOwnerName, conversationJump, type AttentionThread } from "../SidebarBotActivity";

export const SEARCH_TYPES = ["all", "pages", "conversations", "bots", "projects", "scheduled"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];
const TYPE_LABELS: Record<SearchType, LocaleKey> = {
  all: "connectApps.filter.all",
  pages: "palette.typed.pages",
  conversations: "sidebar.places.conversations",
  bots: "palette.group.bots",
  projects: "projects.title",
  scheduled: "sidebar.places.scheduled",
};
/** Under All each kind shows its best few; its own tab lists them all. */
const FEW = 5;

const ICONS: Partial<Record<PaletteAction["kind"], LucideIcon>> = {
  conversation: MessagesSquare, message: MessageSquare, page: FileText, artifact: FileText, bot: BotIcon,
  project: GalleryVerticalEnd, projects: GalleryVerticalEnd, routines: CalendarClock, newConversation: MessageCirclePlus, newBot: UserPlus,
};

type Row = PaletteItem & { mark?: "waiting" | "unread" };
type Section = { label: string; rows: Row[] };

const waits = (entry: AttentionThread) => entry.task.activity === "waiting-on-you";

function conversationRow(entry: AttentionThread): Row {
  const ownerId = entry.kind === "bot" ? entry.botId : entry.groupId;
  return {
    id: `thread:${ownerId}:${entry.task.threadId}`, group: "conversations",
    label: plainPreviewText(threadTitleForDisplay(entry.task.title)).trim() || t("task.newShort"),
    detail: attentionOwnerName(entry), words: [attentionOwnerName(entry)],
    action: { kind: "conversation", entry },
    ...(waits(entry) ? { mark: "waiting" as const } : entry.task.unread ? { mark: "unread" as const } : {}),
  };
}

export interface TypedSearchInput {
  type: SearchType;
  query: string;
  threads: readonly AttentionThread[];
  pages: readonly PublishedPageSummary[];
  /** The palette's own sections: bots, rooms, messages, navigation, actions. */
  base: readonly PaletteSection[];
  state: Pick<AppState, "bots" | "routines">;
  projects: boolean;
  viewerId: string;
}

/** What the window lists. Pure. */
export function typedSections({ type, query, threads, pages, base, state, projects, viewerId }: TypedSearchInput): Section[] {
  const q = query.trim();
  const items = base.flatMap((section) => section.items);
  const fit = (rows: Row[]) => (q ? rankFuzzy(rows, q, (row) => ({ label: row.label, words: row.words })) : rows);
  const cut = (rows: Row[]) => (type === "all" ? rows.slice(0, FEW) : rows);
  const section = (label: LocaleKey, rows: Row[]): Section[] => (rows.length ? [{ label: t(label), rows }] : []);
  const conversations = threads.map(conversationRow);
  const kinds: Record<Exclude<SearchType, "all">, () => Section[]> = {
    conversations: () => [
      ...section("sidebar.places.conversations", cut(fit([...conversations, ...items.filter((item) => item.action.kind === "room")]))),
      ...(q ? section("palette.group.messages", cut(items.filter((item) => item.action.kind === "message"))) : []),
    ],
    pages: () => section("palette.typed.pages", cut(fit([...pages].sort((a, b) => b.updatedAt - a.updatedAt).map((page) => ({
      id: `page:${page.id}`, group: "artifacts", label: page.title || t("pages.untitled"),
      detail: page.sharedBy ?? state.bots.find((bot) => bot.id === page.botId)?.name, words: [], action: { kind: "page", page },
    }))))),
    bots: () => section("palette.group.bots", cut(fit([...new Map(items.filter((item) => item.action.kind === "bot").map((item) => [item.id, item])).values()]))),
    projects: () => section("projects.title", projects ? cut(fit(projectList(state.bots, viewerId).map(({ bot, project }) => ({
      id: `project:${bot.id}:${project.id}`, group: "navigation", label: project.name, detail: bot.name, words: [project.project?.description ?? ""],
      action: { kind: "project", botId: bot.id, projectId: project.id },
    })))) : []),
    scheduled: () => section("sidebar.places.scheduled", cut(fit(state.routines.map((routine) => ({
      id: `routine:${routine.id}`, group: "navigation", label: routine.name, words: [],
      detail: [scheduleLabelCompact(routine.schedule), state.bots.find((bot) => bot.id === routine.botId)?.name].filter(Boolean).join(" · "),
      action: { kind: "routines", routineId: routine.id, botId: routine.botId, at: routine.updatedAt },
    }))))),
  };
  if (type !== "all") return kinds[type]();
  if (q) {
    const commands = items.filter((item) => item.group !== "messages" && !["bot", "room", "message", "artifact"].includes(item.action.kind));
    return [...kinds.conversations(), ...kinds.bots(), ...kinds.pages(), ...kinds.projects(), ...kinds.scheduled(), ...section("palette.typed.actions", fit(commands))];
  }
  const asking = conversations.filter((row) => row.mark).sort((a, b) => Number(b.mark === "waiting") - Number(a.mark === "waiting")).slice(0, FEW);
  const latest = conversations.filter((row) => !asking.includes(row)).slice(0, FEW);
  const actions = (["newConversation", "newBot"] as const).flatMap((kind) => items.find((item) => item.action.kind === kind) ?? []);
  return [...section("palette.typed.attention", asking), ...section("sidebar.recents.title", latest), ...section("palette.typed.actions", actions)];
}

/** The found words, with a little of what stands before them: a result is one line. */
const LEAD = 18;
function Found({ hit }: { hit: SearchHit }) {
  const before = hit.snippet.slice(0, hit.matchStart);
  const words = before.length > LEAD ? "\u2026" + before.slice(-LEAD).replace(/^\S*\s/, "") : before;
  return <>{words}{hit.matchLength > 0 && <mark className="rounded-sm bg-accent/20 px-0.5 text-ink">{hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)}</mark>}{hit.snippet.slice(hit.matchStart + hit.matchLength)}</>;
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-ink/20 px-1 font-sans text-[11px] leading-none text-ink-secondary">{children}</kbd>;
}

/** Opens what only this window lists, where each opens everywhere else. */
export function openTyped(action: Extract<PaletteAction, { kind: "conversation" | "page" | "project" }>, dispatch: (action: Action) => void, bots: AppState["bots"]): void {
  if (action.kind === "conversation") navigate(() => dispatch(conversationJump(action.entry, bots)));
  else if (action.kind === "project") dispatch({ type: "showProjects", botId: action.botId, projectId: action.projectId });
  else if (action.page.sharedBy !== undefined) { if (action.page.url) window.open(action.page.url, "_blank", "noopener,noreferrer"); }
  else {
    const { id, artifact, botId, threadId } = action.page;
    const title = action.page.title || t("pages.untitled");
    setLibraryPage(artifact ? { kind: "artifact", artifactId: artifact.id, botId, threadId, title } : { kind: "page", pageId: id, botId, threadId, title });
  }
}

export function TypedSearch({ dialogRef: dialog, query, onQuery, base, searching, state, projects, viewerId, onActivate, onClose }: {
  /** The palette holds the window: focus, Tab and Escape. */
  dialogRef: RefObject<HTMLDivElement | null>;
  query: string;
  onQuery: (next: string) => void;
  base: readonly PaletteSection[];
  searching: boolean;
  state: TypedSearchInput["state"];
  projects: boolean;
  viewerId: string;
  onActivate: (item: PaletteItem) => void;
  onClose: () => void;
}) {
  const [type, setType] = useState<SearchType>("all");
  const [cursor, setCursor] = useState(0);
  const [pages, setPages] = useState<PublishedPageSummary[]>([]);
  const chosen = useRef<HTMLButtonElement>(null);
  const days = useRecentDays();
  useEffect(() => {
    let live = true;
    void fetchPageCatalog().then((all) => { if (live) setPages(all); }).catch(() => { /* the other kinds stand without them */ });
    return () => { live = false; };
  }, []);
  const types = SEARCH_TYPES.filter((each) => each !== "projects" || projects);
  const threads = useMemo(() => days.flatMap((day) => day.entries), [days]);
  const sections = typedSections({ type, query, threads, pages, base, state, projects, viewerId });
  const rows = sections.flatMap((section) => section.rows);
  const at = rows.length ? Math.min(cursor, rows.length - 1) : 0;
  useEffect(() => { chosen.current?.scrollIntoView({ block: "nearest" }); }, [at]);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => { strip.current?.querySelector("[aria-pressed='true']")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [type]);
  const pick = (next: SearchType) => { setType(next); setCursor(0); };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const field = event.currentTarget;
    const edge = field.selectionStart === field.selectionEnd && (event.key === "ArrowLeft" ? field.selectionStart === 0 : field.selectionEnd === field.value.length);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length) setCursor((at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && edge && !event.shiftKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const step = (event.key === "ArrowRight" ? 1 : -1) * (getComputedStyle(field).direction === "rtl" ? -1 : 1);
      pick(types[(types.indexOf(type) + step + types.length) % types.length]!);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[at];
      if (row) onActivate(row);
    }
  };

  let index = 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t("palette.aria")} tabIndex={-1} data-command-palette="" data-palette-typed=""
        className="flex h-[min(570px,calc(100dvh-48px))] w-full max-w-[668px] flex-col overflow-hidden rounded-[18px] border border-ink/15 bg-composer text-[14px] text-ink shadow-2xl shadow-black/40 outline-none">
        <div className="flex items-center gap-3 px-6 pb-1.5 pt-4">
          <input autoFocus value={query} onChange={(event) => { onQuery(event.target.value); setCursor(0); }} onKeyDown={onKeyDown}
            placeholder={t("sidebar.search")} aria-label={t("palette.placeholder")} aria-controls="command-palette-list"
            aria-activedescendant={rows.length ? `command-palette-option-${at}` : undefined}
            className="h-7 min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-secondary" />
          <button type="button" data-palette-close="" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}
            className="-mr-1 flex size-7 items-center justify-center rounded-lg outline-none hover:bg-ink/10 focus-visible:ring-2 focus-visible:ring-focus"><X size={18} strokeWidth={1.6} aria-hidden="true" /></button>
        </div>
        <div ref={strip} role="group" aria-label={t("palette.typed.changeType")} data-native-scrollbar="" className="flex shrink-0 gap-1 overflow-x-auto border-b border-ink/15 px-6 pb-3.5">
          {types.map((each) => (
            <button key={each} type="button" data-search-type={each} aria-pressed={type === each} onClick={() => { pick(each); dialog.current?.querySelector("input")?.focus(); }}
              className={cn("h-7 shrink-0 scroll-mx-8 rounded-lg px-2.5 outline-none transition-colors first:-ml-px focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus", type === each ? "bg-ink/15" : "hover:bg-ink/5")}>
              {t(TYPE_LABELS[each])}
            </button>
          ))}
        </div>
        <div id="command-palette-list" role="listbox" aria-label={t("palette.aria")} className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3 pt-2">
          {sections.map((section) => (
            <div key={section.label} role="group" aria-label={section.label} className="pt-3.5">
              <div className="flex h-7 items-center px-3.5 text-[13px] text-ink-secondary">{section.label}</div>
              {section.rows.map((row) => {
                const here = index++;
                const on = here === at;
                const Icon = ICONS[row.action.kind] ?? CornerDownLeft;
                const hit = row.action.kind === "message" ? row.action.hit : null;
                return (
                  <button key={row.id} ref={on ? chosen : undefined} type="button" id={`command-palette-option-${here}`} role="option" aria-selected={on}
                    data-palette-row={row.id} data-palette-selected={on ? "" : undefined} tabIndex={-1}
                    onClick={() => onActivate(row)} onMouseMove={() => { if (!on) setCursor(here); }}
                    className={cn("flex h-9 w-full items-center gap-2.5 rounded-lg px-3.5 text-left outline-none", on && "bg-ink/15")}>
                    <span className="relative flex shrink-0">
                      <Icon size={17} strokeWidth={1.6} aria-hidden="true" />
                      {row.mark && <span data-palette-mark={row.mark} className={cn("absolute -right-1 -top-1 size-[7px] rounded-full", row.mark === "waiting" ? "bg-unread" : "bg-[var(--places-unread,var(--color-unread))]")} />}
                    </span>
                    <span className={cn("truncate", hit ? "min-w-[60%] flex-1" : "min-w-0")}>{hit ? <Found hit={hit} /> : row.label}</span>
                    {row.mark && <span className="sr-only">{t(row.mark === "waiting" ? "task.waiting" : "task.unread")}</span>}
                    {row.detail && !hit && row.group !== "navigation" && <span className="min-w-0 shrink truncate text-ink-secondary">· {row.detail}</span>}
                    {row.detail && !hit && row.id.startsWith("routine:") && <span className="min-w-0 shrink truncate text-ink-secondary">· {row.detail}</span>}
                    {hit && <span className="min-w-0 truncate text-ink-secondary">· {hit.name}</span>}
                    {on ? <span aria-hidden="true" className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-md bg-accent text-accent-ink"><CornerDownLeft size={14} strokeWidth={2} /></span>
                      : row.shortcut && <span aria-hidden="true" className="ml-auto flex shrink-0 gap-1">{row.shortcut.map((key) => <Key key={key}>{key}</Key>)}</span>}
                  </button>
                );
              })}
            </div>
          ))}
          {rows.length === 0 && <p role="status" className="px-3.5 py-6 text-ink-secondary">{t(searching && query.trim() ? "palette.searching" : "palette.typed.none")}</p>}
        </div>
        <div aria-hidden="true" data-palette-keys="" className="flex h-[42px] shrink-0 items-center gap-5 border-t border-ink/15 px-6 text-[13px] text-ink-secondary max-sm:hidden">
          <span className="flex items-center gap-2">{t("common.close")}<Key>Esc</Key></span>
          <span className="flex items-center gap-2">{t("palette.typed.changeType")}<span className="flex gap-1"><Key>←</Key><Key>→</Key></span></span>
          <span className="flex items-center gap-2">{t("palette.typed.move")}<span className="flex gap-1"><Key>↑</Key><Key>↓</Key></span></span>
          <span className="ml-auto flex items-center gap-2">{t("botCatalog.action.open")}<Key>↵</Key></span>
        </div>
      </div>
    </div>
  );
}
