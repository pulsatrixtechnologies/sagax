// ⌘K palette, grouped like the reference design's quick search: Recent,
// Conversations, Bots, Messages, Navigation, Settings, Goal, Help, each under
// its heading, with the shortcut at the right edge. The rows and the search
// live in src/lib/palette-commands.ts; this file owns the open state, the
// global chord, the transcript search and the actions, so App.tsx only mounts it.
// A layout whose two search chords are split (interface-layout.ts `search`,
// #8696): ⌘⇧F opens it on the bots alone, and ⌘K's Messages end with a row
// that goes on into older messages, page after page, as far as they go.
import { useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  AppWindow,
  Bot as BotIcon,
  CalendarClock,
  CircleStop,
  Compass,
  History,
  Keyboard,
  MessageSquare,
  Network,
  Puzzle,
  ScrollText,
  Search,
  SearchX,
  Settings,
  SlidersHorizontal,
  SquarePen,
  Target,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";
import { api, openBot, type Bot, type Group } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { useShowThreads } from "@/lib/thread-preferences";
import { useAdvancedMode } from "@/lib/interface-mode";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { appendOlderHits, type SearchHit, type SearchPage } from "@/lib/search-hit";
import { useInterfaceLayout } from "@/lib/interface-layout";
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
import { peopleDmPeer, personInitials } from "@/lib/people-dm";
import { useOrgPeople } from "@/lib/perspicax-org";
import {
  buildPaletteSections,
  latestGoalRun,
  loadPaletteRecents,
  paletteCategoryLabel,
  rememberPaletteRecent,
  type PaletteAction,
  type PaletteItem,
} from "@/lib/palette-commands";
import { OPEN_PALETTE_EVENT, type PaletteScope } from "@/lib/command-palette-open";
import { openBotProfile } from "@/lib/open-bot-profile";
import { BotAvatar, InitialsAvatar } from "@/components/Avatar";
import { PersonAvatar } from "@/components/MessageAuthor";
import { GroupAvatarStack } from "@/components/GroupPanel";
import { groupPictureUrl } from "../../shared/bot-avatar";

export { OPEN_PALETTE_EVENT, openCommandPalette } from "@/lib/command-palette-open";

const ICONS: Record<PaletteAction["kind"], LucideIcon> = {
  bot: BotIcon,
  room: Users,
  message: MessageSquare,
  olderMessages: History,
  artifact: AppWindow,
  newConversation: SquarePen,
  newBot: UserPlus,
  routines: CalendarClock,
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
/** Transcript hits asked per page, the first one and each older one. */
const HITS_PAGE = 12;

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
}: {
  group: Group;
  viewerId: string;
  people: ReturnType<typeof useOrgPeople>;
  bots: Bot[];
}) {
  const peer = peopleDmPeer(group, viewerId, people);
  if (peer) {
    return <PersonAvatar avatarUrl={peer.avatarUrl} initials={peer.initials} size={AVATAR} />;
  }
  const members = group.memberIds
    .map((id) => bots.find((bot) => bot.id === id))
    .filter((bot): bot is Bot => Boolean(bot));
  // M-20261207-033: the group's own picture first, drawn by the group's avatar
  if (members.length > 0 || groupPictureUrl(group)) {
    return <GroupAvatarStack members={members} size={AVATAR} picture={group.avatarUrl} />;
  }
  return <InitialsAvatar initials={personInitials(group.name)} size={AVATAR} />;
}

export function CommandPalette({
  onOpenChange,
  onNewConversation,
}: {
  onOpenChange?: (open: boolean) => void;
  /** ⌘N's "new conversation" picker lives in App.tsx. */
  onNewConversation?: () => void;
}) {
  const state = useStoreFields("config", "activeView", "groups", "selectedId", "bots");
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const advanced = useAdvancedMode();
  const orgPeople = useOrgPeople();
  const viewerId = viewerActorId(state.config);
  const split = useInterfaceLayout().search === "split";
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<PaletteScope>("all");
  const scopeNow = useRef<PaletteScope>("all");
  scopeNow.current = scope;
  const [query, setQuery] = useState("");
  const [messageHits, setMessageHits] = useState<SearchHit[]>([]);
  // where a search of older messages starts; undefined: nothing older is left
  const [older, setOlder] = useState<number | undefined>(undefined);
  const [searching, setSearching] = useState(false);
  // one per query: an answer for an earlier query is dropped
  const searchTicket = useRef(0);
  const [recents, setRecents] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const selectedRef = useRef<HTMLButtonElement>(null);

  // The chord fires from anywhere: Shell's app-wide shortcuts (⌘N, ⌘1 to ⌘9)
  // set the precedent of not guarding against focused inputs, and a
  // modifier chord never collides with typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        // from the bots search, ⌘K shows everything instead of closing
        const fromBots = scopeNow.current === "bots";
        setScope("all");
        setOpen((o) => fromBots || !o);
      }
    };
    // the sidebar's search field asks for the palette without a chord;
    // ⌘⇧F asks for the bots alone where the layout splits the two chords
    const onRequest = (event: Event) => {
      setScope((event as CustomEvent<PaletteScope>).detail === "bots" ? "bots" : "all");
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onRequest);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onRequest);
    };
  }, []);

  // fresh palette every open; stale queries from last time would flash
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setMessageHits([]);
    setOlder(undefined);
    setSearching(false);
    setCursor(0);
    setRecents(loadPaletteRecents());
  }, [open, scope]);

  useEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);

  const q = query.trim().toLowerCase();

  // Same debounce pattern as the sidebar search: names answer instantly
  // from local state, transcript hits arrive a beat later, and a stale
  // response for an outdated query is dropped.
  useEffect(() => {
    searchTicket.current += 1;
    // the bots search reads names only: no transcript request
    if (!open || !q || scope === "bots") {
      setMessageHits([]);
      setOlder(undefined);
      setSearching(false);
      return;
    }
    // Results for the previous query must not remain clickable while the
    // debounce and request for this query are pending.
    setMessageHits([]);
    setOlder(undefined);
    setSearching(true);
    let alive = true;
    const timer = setTimeout(() => {
      api(`/api/search?q=${encodeURIComponent(q)}&limit=${HITS_PAGE}`)
        .then((result: SearchPage) => {
          if (!alive) return;
          setMessageHits(result.hits ?? []);
          setOlder(result.older);
        })
        .catch(() => alive && setMessageHits([]))
        .finally(() => alive && setSearching(false));
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, q, scope]);

  // The next page of the same search, from the oldest row shown. No floor
  // on the date and no ceiling on the count: it ends when the server says
  // nothing older is left. A failure keeps the row, to try again.
  const searchOlder = () => {
    if (older === undefined || searching) return;
    const ticket = searchTicket.current;
    const before = older;
    setSearching(true);
    api(`/api/search?q=${encodeURIComponent(q)}&limit=${HITS_PAGE}&before=${before}`)
      .then((result: SearchPage) => {
        if (ticket !== searchTicket.current) return;
        const next = appendOlderHits(messageHits, result, before);
        setMessageHits(next.hits);
        setOlder(next.older);
      })
      .catch(() => undefined)
      .finally(() => ticket === searchTicket.current && setSearching(false));
  };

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

  const sections = useMemo(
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
          olderMessages: split && Boolean(q) && older !== undefined && !searching,
          recents,
          isMac,
          desktop: Boolean(window.ogb),
          canCreateBots: viewerCanCreateBots(state.config),
          advanced,
          ...(selectedBot ? { currentBotId: selectedBot.id } : {}),
          ...(goalGroup
            ? { goal: { groupId: goalGroup.id, threadId: goalGroup.threadId, latest: latestGoalRun(goalGroup) } }
            : {}),
        })
        : [],
    [open, state.bots, state.groups, artifacts, query, q, messageHits, recents, isMac, advanced, selectedBot, goalGroup, scope, split, older, searching],
  );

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
      case "newConversation":
        onNewConversation?.();
        return;
      case "newBot":
        // 2026-10-27: New bot opens Create a bot (the wizard's first screen)
        dispatch({ type: "openBotWizard" });
        return;
      case "routines":
        dispatch({ type: "showRoutines" });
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
      void run(item.action);
      return;
    }
    setRecents(rememberPaletteRecent(item.id));
    setOpen(false);
    void run(item.action);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      // shield the window listeners other modals hang their own Esc on
      e.stopPropagation();
      setOpen(false);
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

  const leading = (item: PaletteItem) => {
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
          bots={state.bots}
        />
      );
    }
    return <IconChip icon={Icon} />;
  };

  const row = (item: PaletteItem, index: number, recent: boolean) => {
    const hit = item.action.kind === "message" ? item.action.hit : null;
    const label = recent ? paletteCategoryLabel(item) : item.label;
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
          "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left",
          hit && "flex-col items-stretch gap-0.5",
          // raised-hover contrasts with card on every skin (raised equals card
          // on the two default skins, so a raised band was invisible)
          index === selected ? "bg-raised-hover" : "hover:bg-raised-hover/50",
        )}
      >
        {hit ? (
          <>
            <span className="flex items-center gap-2 truncate text-[13px] font-medium text-ink">
              <IconChip icon={MessageSquare} />
              {hit.name}
              {hit.task ? <span className="font-normal text-ink-secondary"> · {hit.task}</span> : null}
            </span>
            <span className="line-clamp-2 pl-10 text-[12.5px] text-ink-secondary">
              {hit.snippet.slice(0, hit.matchStart)}
              <mark className="rounded-sm bg-accent/25 px-0.5 text-ink">
                {hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)}
              </mark>
              {hit.snippet.slice(hit.matchStart + hit.matchLength)}
            </span>
          </>
        ) : (
          <>
            {leading(item)}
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

  let index = 0;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-6 pt-[14vh]"
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
      onKeyDown={onKeyDown}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(scope === "bots" ? "palette.bots.aria" : "palette.aria")}
        data-command-palette=""
        data-palette-scope={scope}
        className="flex max-h-[min(560px,78vh)] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-hairline/50 bg-card shadow-2xl shadow-black/60"
      >
        <div className="flex items-center gap-3 border-b border-hairline/40 px-5 py-4">
          <Search size={20} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(scope === "bots" ? "palette.bots.placeholder" : "palette.placeholder")}
            aria-label={t(scope === "bots" ? "palette.bots.placeholder" : "palette.placeholder")}
            aria-controls="command-palette-list"
            aria-activedescendant={entries.length ? `command-palette-option-${selected}` : undefined}
            className="w-full bg-transparent text-[16px] leading-6 text-ink placeholder:text-ink-secondary focus:outline-none"
          />
        </div>
        <div id="command-palette-list" role="listbox" aria-label={t(scope === "bots" ? "palette.bots.aria" : "palette.aria")} className="min-h-0 flex-1 overflow-y-auto p-2 pb-3">
          {entries.length === 0 && (
            <div className="flex flex-col items-center gap-1.5 px-3 py-8 text-center">
              {q && searching ? (
                <span className="text-[13px] text-ink-secondary">{t("palette.searching")}</span>
              ) : (
                <>
                  <SearchX size={20} className="text-ink-secondary" aria-hidden="true" />
                  <span className="text-[13px] text-ink">
                    {q ? t("palette.empty.query", { query: query.trim() }) : t("palette.empty.none")}
                  </span>
                  {q && scope !== "bots" && <span className="text-[12px] text-ink-secondary">{t("palette.empty.hint")}</span>}
                </>
              )}
            </div>
          )}
          {sections.map((section, sectionIndex) => (
            <div key={section.group} role="group" aria-label={section.label}>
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
