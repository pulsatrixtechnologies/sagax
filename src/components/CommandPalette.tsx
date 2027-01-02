// ⌘K palette, grouped like the reference design's quick search: Recent,
// Conversations, Bots, Messages, Navigation, Settings, Goal, Help, each under
// its heading, with the shortcut at the right edge. The rows and the search
// live in src/lib/palette-commands.ts; this file owns the open state, the
// global chord, the transcript search and the actions, so App.tsx only mounts it.
// A layout whose two search chords are split (interface-layout.ts `search`,
// #8696): ⌘⇧F opens it on the bots alone, and ⌘K's Messages end with a row
// that goes on into older messages, page after page, as far as they go.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AppWindow,
  Bot as BotIcon,
  CalendarClock,
  CircleStop,
  Compass,
  Folder,
  History,
  Keyboard,
  MessageSquare,
  Network,
  Puzzle,
  ScrollText,
  Search,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Target,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";
import { openBot, type Bot, type Group } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { useShowThreads } from "@/lib/thread-preferences";
import { useAdvancedMode } from "@/lib/interface-mode";
import { useProjectsOn } from "@/lib/project-view";
import { COMPOSER_INPUT_SELECTOR, focusComposerAutomatically } from "@/lib/composer-focus";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { isPaletteToggle } from "@/lib/layout-chords";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { usePiecePosition } from "./ui-customize/UiCustomizeMode";
import { filteredSections, messageTitle, SearchFilters, SearchDate, SearchPreview, type Filter } from "./CommandPalette.tsx-parts/SearchFilters";
import { PaletteEmpty } from "./CommandPalette.tsx-parts/PaletteEmpty";
import { usePaletteTranscriptSearch } from "@/components/CommandPalette.tsx-parts/usePaletteTranscriptSearch";
import { landOnSearchHit } from "@/lib/focus-message";
import { navigate } from "@/lib/view-transitions";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { requestAbout } from "@/lib/about-ui";
import { requestReleaseNotes } from "@/lib/release-notes-ui";
import { setComposerChannelMode } from "@/lib/drafts";
import { useAllArtifacts } from "@/lib/artifacts";
import { openArtifact } from "@/lib/artifact-events";
import { viewerActorId, viewerCanCreateBots } from "@/lib/viewer";
import { requestBotHistory } from "@/lib/panel-visibility";
import { readableError } from "@/lib/plain-error";
import { hitPlace, type SearchHit } from "@/lib/search-hit";
import { peopleDmPeer, personInitials } from "@/lib/people-dm";
import { useOrgPeople } from "@/lib/perspicax-org";
import {
  buildPaletteSections,
  latestGoalRun,
  loadPaletteRecents,
  PALETTE_RECENTS_KEY,
  paletteCategoryLabel,
  rememberPaletteRecent,
  type PaletteAction,
  type PaletteItem,
} from "@/lib/palette-commands";
import { OPEN_PALETTE_EVENT, type PaletteScope } from "@/lib/command-palette-open";
import { openBotProfile } from "@/lib/open-bot-profile";
import { BotAvatar, InitialsAvatar } from "@/components/Avatar";
import { PersonAvatar } from "@/components/MessageAuthor";
import { TypedSearch, openTyped } from "./CommandPalette.tsx-parts/TypedSearch";
import { GroupAvatarStack } from "@/components/GroupPanel";
import { groupPictureUrl } from "../../shared/bot-avatar";

export { OPEN_PALETTE_EVENT, openCommandPalette } from "@/lib/command-palette-open";

const ICONS: Record<PaletteAction["kind"], LucideIcon> = {
  bot: BotIcon,
  room: Users,
  message: MessageSquare,
  olderMessages: History,
  artifact: AppWindow,
  conversation: MessageSquare,
  page: AppWindow,
  project: Folder,
  newConversation: SquarePen,
  newBot: UserPlus,
  routines: CalendarClock,
  projects: Folder,
  teamMap: Network,
  myProfile: UserRound,
  connectApps: Puzzle,
  settings: Settings,
  botSettings: SlidersHorizontal,
  botHistory: History,
  goalStart: Target,
  goalStatus: Activity,
  goalStop: CircleStop,
  shortcuts: Keyboard,
  releaseNotes: ScrollText,
  tour: Compass,
};

const AVATAR = 28;
const NO_DIALOG: { current: HTMLElement | null } = { current: null };

function focusComposer(): void {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[data-tour="composer"] textarea')?.focus());
}

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1 pl-3" aria-hidden="true">
      {keys.map((key) => (
        <kbd
          key={key}
          className="min-w-[20px] rounded-md border border-hairline/40 px-1.5 py-0.5 text-center font-sans text-[11px] leading-none text-ink-secondary"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}

function requestedScope(event: Event): PaletteScope {
  const asked = (event as CustomEvent<PaletteScope>).detail;
  return asked === "bots" || asked === "chats" ? asked : "all";
}

/** The dialog's name and its field's words, by what it lists. */
const PALETTE_NAMES = {
  all: { aria: "palette.aria", placeholder: "palette.placeholder" },
  bots: { aria: "palette.bots.aria", placeholder: "palette.bots.placeholder" },
  chats: { aria: "shortcuts.item.searchPastChats", placeholder: "shortcuts.item.searchPastChats" },
} as const;

/** Soft round chip behind an action icon (reference quick search).
 * Uses raised-hover: on the default skins raised equals card, so a raised
 * chip would disappear into the panel. */
function IconChip({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span
      data-palette-icon-chip=""
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-raised-hover text-ink-secondary"
      aria-hidden="true"
    >
      <Icon size={14} strokeWidth={2} />
    </span>
  );
}

function RoomLeading({
  group,
  viewerId,
  people,
  bots,
  size = AVATAR,
}: {
  group: Group;
  viewerId: string;
  people: ReturnType<typeof useOrgPeople>;
  bots: Bot[];
  size?: number;
}) {
  const peer = peopleDmPeer(group, viewerId, people);
  if (peer) {
    return <PersonAvatar avatarUrl={peer.avatarUrl} initials={peer.initials} size={size} />;
  }
  const members = group.memberIds
    .map((id) => bots.find((bot) => bot.id === id))
    .filter((bot): bot is Bot => Boolean(bot));
  // M-20261207-033: the group's own picture first, drawn by the group's avatar
  if (members.length > 0 || groupPictureUrl(group)) {
    return <GroupAvatarStack members={members} size={size} picture={group.avatarUrl} />;
  }
  return <InitialsAvatar initials={personInitials(group.name)} size={size} />;
}

function MessageResult({ hit }: { hit: SearchHit }) {
  return <>
    <span className="flex items-center gap-2 truncate text-[13px] font-medium text-ink">
      <IconChip icon={MessageSquare} />
      {hitPlace(hit)}
      {hit.task ? <span className="font-normal text-ink-secondary"> · {hit.task}</span> : null}
    </span>
    <span className="line-clamp-2 pl-10 text-[12.5px] text-ink-secondary">
      {hit.snippet.slice(0, hit.matchStart)}
      {hit.matchLength > 0 && <mark className="rounded-sm bg-accent/25 px-0.5 text-ink">
        {hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)}
      </mark>}
      {hit.snippet.slice(hit.matchStart + hit.matchLength)}
    </span>
  </>;
}

function leading(item: PaletteItem, viewerId: string, orgPeople: ReturnType<typeof useOrgPeople>, bots: Bot[], groups?: Group[], size = AVATAR) {
  if (groups && item.action.kind === "message") {
    const { botId, groupId } = item.action.hit;
    const bot = bots.find(candidate => candidate.id === botId);
    if (bot) return <BotAvatar bot={bot} size={size} animated={false} motion="none" />;
    const group = groups.find(candidate => candidate.id === groupId);
    if (group) return <RoomLeading group={group} viewerId={viewerId} people={orgPeople} bots={bots} size={size} />;
  }
  const Icon = ICONS[item.action.kind];
  // Recent rows keep the bot's or conversation's own avatar (not a generic chip).
  if (item.action.kind === "bot") {
    return <BotAvatar bot={item.action.bot} size={AVATAR} animated={false} motion="none" />;
  }
  if (item.action.kind === "room") {
    return (
      <RoomLeading
        group={item.action.group}
        viewerId={viewerId}
        people={orgPeople}
        bots={bots}
      />
    );
  }
  return <IconChip icon={Icon} />;
}

/** The day a row of the split search shows. */
function rowDate(action: PaletteAction, artifacts: ReturnType<typeof useAllArtifacts>["artifacts"]): number | undefined {
  if (action.kind === "message") return action.hit.at;
  if (action.kind === "bot") return action.bot.messages.at(-1)?.at;
  if (action.kind === "room") return action.group.messages.at(-1)?.at;
  if (action.kind === "artifact") return artifacts?.find(file => file.id === action.artifactId)?.updatedAt;
  return action.kind === "routines" ? action.at : undefined;
}

function usePaletteFocus(open: boolean) {
  const searchOrigin = useRef<HTMLElement | null>(null);
  const toConversation = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) return;
    const active = document.activeElement;
    if (toConversation.current) {
      // Choosing the conversation already on screen opens nothing that takes focus.
      const input = document.querySelector<HTMLTextAreaElement>(COMPOSER_INPUT_SELECTOR);
      if (input && (active === document.body || active === searchOrigin.current)) focusComposerAutomatically(input, false);
    } else if (active === document.body) searchOrigin.current?.focus();
    searchOrigin.current = null;
    toConversation.current = false;
  }, [open]);
  // The field takes focus before the modal effect runs. Keep the original
  // control across scope changes, including a second shortcut in the palette.
  const rememberOrigin = useCallback(() => {
    if (!dialogRef.current && document.activeElement instanceof HTMLElement) searchOrigin.current = document.activeElement;
  }, []);
  return { dialogRef, rememberOrigin, toConversation };
}

export function CommandPalette({
  onOpenChange,
  onNewConversation,
}: {
  onOpenChange?: (open: boolean) => void;
  /** ⌘N's "new conversation" picker lives in App.tsx. */
  onNewConversation?: () => void;
}) {
  const state = useStoreFields("config", "activeView", "groups", "selectedId", "bots", "routines");
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const advanced = useAdvancedMode();
  const projects = useProjectsOn();
  const orgPeople = useOrgPeople();
  const viewerId = viewerActorId(state.config);
  const layout = useInterfaceLayout();
  const split = layout.search === "split";
  const filterPosition = usePiecePosition("searchFilters");
  const filters = filterPosition !== "hidden" && split;
  const tiles = usePiecePosition("searchTiles");
  const dates = usePiecePosition("searchDates");
  const [filter, setFilter] = useState<Filter>("all");
  // hidden filters narrow nothing; they never change what the search finds
  const category = filters ? filter : "all";
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<PaletteScope>("all");
  const scopeNow = useRef<PaletteScope>("all");
  scopeNow.current = scope;
  const [query, setQuery] = useState("");
  const [recents, setRecents] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const { dialogRef, rememberOrigin, toConversation } = usePaletteFocus(open);
  // the split search keeps Tab inside and hears Escape from anywhere in it;
  // the other layouts hand the hook nothing and keep their keyboard
  useModalDialog(open && layout.search !== "one" ? dialogRef : NO_DIALOG, () => setOpen(false));

  // The chord fires from anywhere: Shell's app-wide shortcuts (⌘N, ⌘1 to ⌘9)
  // set the precedent of not guarding against focused inputs, and a
  // modifier chord never collides with typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteToggle(e)) {
        rememberOrigin();
        e.preventDefault();
        // from a narrowed search, ⌘K shows everything instead of closing
        const narrowed = scopeNow.current !== "all";
        setScope("all");
        setOpen((o) => narrowed || !o);
      }
    };
    // the sidebar's search field asks for the palette without a chord;
    // ⌘⇧F asks for the bots alone where the layout splits the two chords
    const onRequest = (event: Event) => {
      rememberOrigin();
      setScope(requestedScope(event));
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onRequest);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onRequest);
    };
  }, [rememberOrigin]);

  // fresh palette every open; stale queries from last time would flash
  useEffect(() => {
    // the transcript search resets itself when the palette closes or the
    // scope changes (its effect watches open, q and scope)
    if (!open) return;
    setFilter("all");
    setQuery("");
    setCursor(0);
    setRecents(loadPaletteRecents());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === PALETTE_RECENTS_KEY) setRecents(loadPaletteRecents());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [open, scope]);

  useEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);

  const q = query.trim().toLowerCase();

  // transcript hits, older-messages cursor and searchOlder live in the part hook
  const { messageHits, older, searching, searchOlder } = usePaletteTranscriptSearch(open && (category === "all" || category === "messages"), q, scope);

  useEffect(() => setCursor(0), [q]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [cursor, messageHits]);

  const selectedGroup =
    state.activeView === "chat" ? state.groups.find((group) => group.id === state.selectedId) : undefined;
  const selectedBot =
    state.activeView === "chat" ? state.bots.find((bot) => bot.id === state.selectedId) : undefined;
  const goalGroup = selectedGroup && !selectedGroup.dm && !selectedGroup.peopleDm ? selectedGroup : undefined;
  const isMac = useMemo(() => isMacPlatform(), []);
  // Favorites of every bot, fetched while the palette is open.
  const { artifacts } = useAllArtifacts(open);

  const baseSections = useMemo(
    () =>
      open
        ? buildPaletteSections({
          bots: state.bots.filter((bot) => !bot.hidden),
          groups: state.groups,
          artifacts: artifacts ?? [],
          query,
          messageHits: q ? messageHits : [],
          scope,
          everyArtifact: split,
          olderMessages: (split || scope === "chats") && Boolean(q) && older !== undefined && !searching,
          recents,
          isMac,
          desktop: Boolean(window.ogb),
          canCreateBots: viewerCanCreateBots(state.config),
          advanced,
          projects,
          ...(selectedBot ? { currentBotId: selectedBot.id } : {}),
          ...(goalGroup
            ? { goal: { groupId: goalGroup.id, threadId: goalGroup.threadId, latest: latestGoalRun(goalGroup) } }
            : {}),
        })
        : [],
    [open, state.bots, state.groups, artifacts, query, q, messageHits, recents, isMac, advanced, projects, selectedBot, goalGroup, scope, split, older, searching],
  );

  const sections = useMemo(() => split && open && scope === "all"
    ? filteredSections(baseSections, category, q, state.bots, state.groups, state.routines)
    : baseSections, [baseSections, split, category, open, scope, q, state.bots, state.groups, state.routines]);

  if (!open) return null;

  // flat cursor across sections; each row needs its absolute index
  const entries: PaletteItem[] = sections.flatMap((section) => section.items);
  // hits arriving or rows filtering away can strand the cursor past the end
  const selected = entries.length ? Math.min(cursor, entries.length - 1) : 0;

  const run = async (action: PaletteAction) => {
    switch (action.kind) {
      case "message":
        try {
          await landOnSearchHit(action.hit, state, dispatch, showThreads);
        } catch (error) {
          dispatch({ type: "error", message: readableError(error) });
        }
        return;
      case "olderMessages":
        searchOlder();
        return;
      case "bot":
        navigate(() => openBot(dispatch, action.bot, showThreads));
        return;
      case "artifact":
        openArtifact({ botId: action.botId, artifactId: action.artifactId, title: action.title });
        return;
      case "room":
        navigate(() => dispatch({ type: "select", id: action.group.id }));
        return;
      case "conversation": case "page": case "project":
        openTyped(action, dispatch, state.bots);
        return;
      case "newConversation":
        onNewConversation?.();
        return;
      case "newBot":
        // 2026-10-27: New bot opens Create a bot (the wizard's first screen)
        dispatch({ type: "openBotWizard" });
        return;
      case "routines":
        dispatch(action.routineId ? { type: "showRoutines", routineId: action.routineId, botId: action.botId } : { type: "showRoutines" });
        return;
      case "projects":
        dispatch({ type: "showProjects" });
        return;
      case "teamMap":
        dispatch({ type: "showTeamMap" });
        return;
      case "myProfile":
        dispatch({ type: "showProfile" });
        return;
      case "connectApps":
        dispatch({ type: "togglePlugins", open: true });
        return;
      case "settings":
        if (action.section === "about") {
          requestAbout();
          return;
        }
        dispatch({ type: "toggleAppSettings", open: true, ...(action.section ? { section: action.section } : {}) });
        return;
      case "botSettings":
        openBotProfile(dispatch, action.botId);
        return;
      case "botHistory":
        dispatch({ type: "toggleSettings", open: true, botId: action.botId });
        requestBotHistory(action.botId);
        return;
      case "goalStart":
        setComposerChannelMode(`group:${action.groupId}:${action.threadId}`, "goal");
        focusComposer();
        return;
      case "goalStatus":
        dispatch({ type: "focusMessage", threadId: action.threadId, messageId: action.messageId });
        return;
      case "goalStop":
        dispatch({ type: "interruptGroup", groupId: action.groupId, threadId: action.threadId });
        return;
      case "shortcuts":
        dispatch({ type: "toggleShortcuts", open: true });
        return;
      case "releaseNotes":
        requestReleaseNotes("browse");
        return;
      case "tour":
        dispatch({ type: "toggleTour", open: true });
        return;
    }
  };

  const activate = (item: PaletteItem) => {
    // going on into older messages keeps the palette open, on the same rows
    if (item.action.kind === "olderMessages") {
      // its row leaves the list while it searches: keep the focus in the dialog
      input.current?.focus();
      void run(item.action);
      return;
    }
    if (!/^(file|routine|thread|page|project):/.test(item.id)) setRecents(rememberPaletteRecent(item.id));
    toConversation.current = ["message", "bot", "room", "conversation"].includes(item.action.kind);
    setOpen(false);
    void run(item.action);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      // shield the window listeners other modals hang their own Esc on
      e.stopPropagation();
      setOpen(false);
    } else if (split && e.target !== input.current) {
      return;
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor(entries.length ? (selected + 1) % entries.length : 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor(entries.length ? (selected - 1 + entries.length) % entries.length : 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = entries[selected];
      if (entry) activate(entry);
    }
  };

  const row = (item: PaletteItem, index: number, recent: boolean) => {
    const hit = item.action.kind === "message" ? item.action.hit : null;
    const at = !split || dates === "hidden" ? undefined : rowDate(item.action, artifacts);
    const label = recent ? paletteCategoryLabel(item) : item.label;
    // A message hit of the split search: the mascot alone fills the tile's
    // slot and a sent message names the bot's role (reference).
    const mascot = hit !== null && item.group === "messages";
    // Bots: name + role. Actions: title + where it acts. Recent keeps the
    // "Category: Command" line alone with the entity's own avatar.
    const stackDetail = !recent && item.detail ? item.detail : undefined;
    const stacked = Boolean(stackDetail) || (item.action.kind === "bot" && !recent);
    return (
      <button
        key={`${recent ? "recent:" : ""}${item.id}`}
        type="button"
        id={`command-palette-option-${index}`}
        role="option"
        aria-selected={index === selected}
        data-palette-row={item.id}
        data-palette-older={item.action.kind === "olderMessages" ? "" : undefined}
        data-palette-selected={index === selected ? "" : undefined}
        ref={index === selected ? selectedRef : undefined}
        onClick={() => activate(item)}
        // mousemove, not mouseenter: rows shifting under a resting pointer
        // (hits arriving) must not steal the keyboard selection
        onMouseMove={() => setCursor(index)}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl px-3 text-left",
          // 48 px, one line of words or two
          split ? "min-h-12 py-1.5" : "py-2.5",
          hit && !split && "flex-col items-stretch gap-0.5",
          // raised-hover contrasts with card on every skin (raised equals card
          // on the two default skins, so a raised band was invisible)
          index === selected ? "bg-raised-hover" : "hover:bg-raised-hover/50",
        )}
      >
        {split ? (
          <>
            {dates === "start" && <SearchDate at={at} />}
            {/* a mascot is a drawing of its own: hundreds of rows only pay for those on screen */}
            {tiles !== "hidden" && <span className={cn(tiles === "end" && "order-1", "flex size-8 shrink-0 items-center justify-center rounded-[10px] [content-visibility:auto] [overflow-clip-margin:16px] [&_[data-palette-icon-chip]]:bg-transparent [&_[data-palette-icon-chip]_svg]:size-[18px]", !mascot && "bg-ink/[0.08]")}>{leading(item, viewerId, orgPeople, state.bots, state.groups, mascot ? 32 : AVATAR)}</span>}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13px] font-medium leading-[18px] text-ink">{mascot ? messageTitle(hit, state.bots.find(bot => bot.id === hit.botId)?.title) : label}</span>
              <span className="truncate text-[12px] leading-[18px] text-ink-secondary">{hit && item.group === "messages" ? <SearchPreview hit={hit} /> : item.detail}</span>
            </span>
            {dates === "end" && <SearchDate at={at} />}
            {item.shortcut && <Keys keys={item.shortcut} />}
          </>
        ) : hit ? (
          <MessageResult hit={hit} />
        ) : (
          <>
            {leading(item, viewerId, orgPeople, state.bots)}
            {stacked ? (
              <span
                data-palette-row-stack={item.action.kind === "bot" ? "bot" : "action"}
                className="flex min-w-0 flex-1 flex-col"
              >
                <span className="truncate text-[14px] leading-[18px] text-ink">{label}</span>
                {stackDetail ? (
                  <span className="truncate text-[12px] leading-[15px] text-ink-secondary">{stackDetail}</span>
                ) : null}
              </span>
            ) : (
              <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{label}</span>
            )}
            {item.shortcut && <Keys keys={item.shortcut} />}
          </>
        )}
      </button>
    );
  };

  if (layout.search === "typed" && scope === "all") return <TypedSearch dialogRef={dialogRef} query={query} onQuery={setQuery} base={baseSections} searching={searching} state={state} projects={projects} viewerId={viewerId} onActivate={activate} onClose={() => setOpen(false)} />;

  let index = 0;
  return (
    <div
      className={cn("fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-6 pt-[14vh]", split && "max-sm:items-end max-sm:p-3")}
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
      onKeyDown={onKeyDown}
    >
      <div
        ref={dialogRef}
        tabIndex={split ? -1 : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t(PALETTE_NAMES[scope].aria)}
        data-command-palette=""
        data-palette-scope={scope}
        className={cn("flex max-h-[min(560px,78vh)] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-hairline/50 bg-card shadow-2xl shadow-black/60",
          // one height whatever it lists: the field under the list never moves while the person types
          split && "outline-none max-sm:max-h-full sm:h-[min(560px,78vh)]")}
      >
        <div className={cn("flex items-center gap-3 border-hairline/40 px-5 py-4", split ? "order-last border-t" : "border-b")}>
          <Search size={20} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <input
            ref={input}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(PALETTE_NAMES[scope].placeholder)}
            aria-label={t(PALETTE_NAMES[scope].placeholder)}
            aria-controls="command-palette-list"
            aria-activedescendant={entries.length ? `command-palette-option-${selected}` : undefined}
            className="w-full bg-transparent text-[16px] leading-6 text-ink placeholder:text-ink-secondary focus:outline-none"
          />
        </div>
        {filters && scope === "all" && <SearchFilters bottom={filterPosition === "end"} value={filter} onChange={next => {
          setFilter(next);
          setCursor(0);
          input.current?.focus();
        }} />}
        <div id="command-palette-list" role="listbox" aria-label={t(PALETTE_NAMES[scope].aria)} className="min-h-0 flex-1 overflow-y-auto p-2 pb-3">
          {entries.length === 0 && (
            <PaletteEmpty query={query} searching={searching} hint={scope === "all" && category === "all"} prompt={scope === "chats" ? t("palette.empty.chats") : undefined} />
          )}
          {sections.map((section, sectionIndex) => (
            <div key={`${section.group}:${section.label}`} role="group" aria-label={section.label}>
              <div
                className={cn(
                  // sentence-case section labels (reference); no uppercase
                  "px-3 pb-1 text-[12px] font-medium text-ink-secondary",
                  sectionIndex === 0 ? "pt-1.5" : "mt-1 border-t border-hairline/30 pt-2.5",
                )}
              >
                {section.label}
              </div>
              {section.items.map((item) => row(item, index++, section.group === "recent"))}
            </div>
          ))}
          {q && searching && entries.length > 0 && (
            <div className="px-3 py-2 text-[12px] text-ink-secondary">{t("palette.searching")}</div>
          )}
        </div>
      </div>
    </div>
  );
}
