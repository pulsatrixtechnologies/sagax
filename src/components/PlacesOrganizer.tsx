import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppWindow, Folder, FolderPlus, MoreHorizontal, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "./ConfirmDialog";
import { t } from "@/lib/i18n";
import { setLibraryPage } from "@/lib/library-page";
import { fetchPageCatalog } from "@/lib/page-catalog";
import { openPage, useOpenPage } from "@/lib/open-page";
import { projectList } from "@/lib/projects";
import { useProjectsOn } from "@/lib/project-view";
import { userSectionId } from "@/lib/sidebar-layout";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useWebPanels } from "@/lib/web-panel-preferences";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useRecentDays } from "./RecentThreads";
import { FIELD } from "./SettingsPrimitives";
import { crossBotPinnedThreads, type AttentionThread } from "./SidebarBotActivity";
import { useConnectedApps } from "./SidebarFoot";
import { SidebarPlaces, type SidebarPlace } from "./SidebarPlaces";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { ThreadSectionAction } from "./ThreadMenu";
import { UiMovableBlock, useUiCustomize } from "./ui-customize";

type Arrangement = { names: string[]; pins: string[]; membership: Record<string, string> };
type Shortcut = SidebarPlace & { pinned: boolean };
const DRAG = "application/x-sagax-place";
const MOVE_TO_SECTION = "sagax-places-move";
/** Asks the left column to put `id` in one of the person's sections. */
export const moveToSection = (id: string) => window.dispatchEvent(new CustomEvent(MOVE_TO_SECTION, { detail: id }));
export function conversationKey(entry: AttentionThread) {
  return entry.kind + ":" + (entry.kind === "bot" ? entry.botId : entry.groupId) + ":" + entry.task.threadId;
}

// Keep only references. A disconnected app or inaccessible conversation cannot be opened from saved state.
function read(key: string): Arrangement {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    if (Array.isArray(data?.names) && data.names.every((name: unknown) => typeof name === "string") &&
        Array.isArray(data.pins) && data.membership && typeof data.membership === "object") return data;
  } catch { /* storage unavailable */ }
  return { names: [], pins: [], membership: {} };
}

function useArrangement(viewer: string, onNavigate?: () => void) {
  const key = "sagax.places.v1:" + viewer;
  const [saved, setSaved] = useState(() => read(key));
  const [editing, edit] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof fetchPageCatalog>>>([]);
  const hasFiles = Object.keys(saved.membership).some(id => id.startsWith("file:"));
  useEffect(() => {
    if (!hasFiles) return;
    let live = true;
    void fetchPageCatalog().then(pages => { if (live) setCatalog(pages); }).catch(() => {
      if (live) setCatalog([]);
    });
    return () => { live = false; };
  }, [hasFiles]);
  // the library page offers its own rows a place among these sections
  useEffect(() => {
    const move = (event: Event) => edit((event as CustomEvent<string>).detail);
    window.addEventListener(MOVE_TO_SECTION, move);
    return () => window.removeEventListener(MOVE_TO_SECTION, move);
  }, []);
  const dispatch = useStoreDispatch();
  const apps = useConnectedApps();
  const panels = useWebPanels();
  const open = useOpenPage();
  const projects = useProjectsOn();
  const bots = useStoreSelector(state => state.bots);
  const save = (next: Arrangement) => {
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* keep this session usable */ }
  };
  const navigate = (openShortcut: () => void) => () => {
    onNavigate?.();
    openShortcut();
  };
  const shortcuts: Shortcut[] = [
    ...apps.map(app => ({
      key: "app:" + app.key, label: app.name, icon: AppWindow, pinned: saved.pins.includes(app.key),
      onSelect: navigate(() => dispatch({ type: "togglePlugins", open: true, page: "manage", focusApps: [app.key] })),
    })),
    ...panels.map(panel => ({
      key: "page:" + panel.id, label: panel.name, icon: AppWindow, pinned: true,
      active: open?.pageId === panel.page.pageId,
      onSelect: navigate(() => void openPage({ ...panel.page, title: panel.name })),
    })),
    ...catalog.filter(page => !panels.some(panel => panel.page.pageId === page.id)).map(page => ({
      key: "file:" + page.id, label: page.title, icon: AppWindow, pinned: false,
      onSelect: navigate(() => setLibraryPage(page.artifact
        ? { kind: "artifact", artifactId: page.artifact.id, botId: page.botId, threadId: page.threadId, title: page.title }
        : { kind: "page", pageId: page.id, botId: page.botId, threadId: page.threadId, title: page.title })),
    })),
    ...(projects ? projectList(bots, viewer).map(({ bot, project }) => ({
      key: "project:" + bot.id + ":" + project.id, label: project.name, icon: Folder, pinned: false,
      onSelect: navigate(() => dispatch({ type: "showProjects", botId: bot.id, projectId: project.id })),
    })) : []),
  ];
  const move = (id: string, name: string) => {
    const membership = { ...saved.membership };
    if (id && name) membership[id] = name;
    else delete membership[id];
    const pins = id.startsWith("app:") && name ? saved.pins.filter(key => key !== id.slice(4)) : saved.pins;
    save({ ...saved, membership, pins, names: name && !saved.names.includes(name) ? [...saved.names, name] : saved.names });
    edit(null);
  };
  const remove = (name: string) => save({
    ...saved, names: saved.names.filter(value => value !== name),
    membership: Object.fromEntries(Object.entries(saved.membership).filter(([, value]) => value !== name)),
  });
  const menu: SidebarMenuItem[] = [
    { key: "new-section", label: t("sidebar.section.new"), icon: <FolderPlus size={16} />, onSelect: () => edit("") },
    ...apps.map(app => {
      const pinned = saved.pins.includes(app.key);
      return {
        key: "pin:" + app.key, label: t(pinned ? "sidebar.places.unpin" : "sidebar.places.pin", { name: app.name }),
        icon: pinned ? <PinOff size={16} /> : <Pin size={16} />,
        onSelect: () => {
          const membership = { ...saved.membership };
          delete membership["app:" + app.key];
          save({ ...saved, membership, pins: pinned ? saved.pins.filter(id => id !== app.key) : [...saved.pins, app.key] });
        },
      };
    }),
    ...shortcuts.filter(item => !item.pinned && !item.key.startsWith("file:") && !saved.membership[item.key]).map(item => ({
      key: item.key, label: item.label, subtitle: t("sidebar.places.move"), icon: <item.icon size={16} />, onSelect: () => edit(item.key),
    })),
  ];
  return { onNavigate, shortcuts, names: saved.names, assigned: (id: string) => saved.membership[id], menu, move, edit, editing, remove };
}

const Organizer = createContext<ReturnType<typeof useArrangement> | null>(null);
export function useOrganizer() { return useContext(Organizer)!; }

export function PlacesOrganizer({ viewer, onNavigate, children }: { viewer: string; onNavigate?: () => void; children: ReactNode }) {
  const value = useArrangement(viewer, onNavigate);
  return <Organizer.Provider value={value}>
    {children}
    {value.editing !== null && <SectionDialog id={value.editing} />}
  </Organizer.Provider>;
}

function SectionDialog({ id }: { id: string }) {
  const { edit, names, move, assigned } = useOrganizer();
  const close = () => edit(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const [name, setName] = useState("");
  const clean = name.trim();
  const exists = names.some(value => value.toLowerCase() === clean.toLowerCase());
  const save = () => { if (clean && !exists) move(id, clean); };
  return <ConfirmDialog open tone="neutral" title={t(id ? "sidebar.places.move" : "sidebar.section.new")}
    onCancel={close} onConfirm={save} confirmDisabled={!clean || exists} confirmLabel={t("common.save")}
    extra={<form className="flex flex-col gap-2" onSubmit={event => { event.preventDefault(); save(); }}>
      {id && names.length > 0 && <div className="flex max-h-[35dvh] flex-col gap-1 overflow-y-auto">
        {names.map(value => <button type="button" key={value} className="ui-button min-w-0 shrink-0" onClick={() => move(id, value)}><span className="min-w-0 truncate" title={value}>{value}</span></button>)}
      </div>}
      {assigned(id) && <button type="button" className="ui-button" onClick={() => move(id, "")}>{t("sidebar.places.remove")}</button>}
      <input ref={input} data-places-name="" className={FIELD} aria-label={t("sidebar.places.namePlaceholder")} placeholder={t("sidebar.places.namePlaceholder")}
        value={name} onChange={event => setName(event.target.value)} />
      {exists && <p role="alert">{t("sidebar.places.exists")}</p>}
    </form>} />;
}

export function OrganizeMenu({ create = [] }: { create?: SidebarPlace[] }) {
  const { menu } = useOrganizer();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const items: SidebarMenuItem[] = [
    ...create.map((choice, index) => ({ key: "create-" + choice.key, label: choice.label, icon: <choice.icon size={16} />, onSelect: choice.onSelect, ...(index === 0 ? { heading: t("sidebar.places.create") } : {}) })),
    ...menu.map((item, index) => index === 0 && create.length ? { ...item, separatorBefore: true } : item),
  ];
  return <><span data-places-organize="" className="opacity-0 touch:opacity-100 group-hover/library:opacity-100 focus-within:opacity-100">
    <SidebarPopoverMenu placement="below-start" inlineTarget={slot} restoreOnSelect ariaLabel={t("sidebar.places.organize")} items={items}
      renderTrigger={() => <span className="flex size-7 items-center justify-center rounded-md hover:bg-sidebar-hover"><Plus size={16} /></span>} />
  </span>
    <div ref={setSlot} data-places-create-menu="" className="mt-1 empty:hidden" />
  </>;
}

export function PlaceItem(props: { item: Shortcut } | { id: string; children: ReactNode }) {
  const { edit } = useOrganizer();
  const id = "item" in props ? props.item.key : props.id;
  const move = () => edit(id);
  return <div data-places-item={id} draggable={"item" in props} onDragStartCapture={event => event.dataTransfer.setData(DRAG, id)}>
    {"item" in props ? <div className="group/shortcut flex items-center">
      <div className="min-w-0 flex-1"><SidebarPlaces divider={false} places={[props.item]} /></div>
      <button type="button" className="ui-icon-button size-7 opacity-0 touch:opacity-100 group-hover/shortcut:opacity-100 focus-visible:opacity-100"
        aria-label={t("sidebar.places.move")} onClick={move}><MoreHorizontal size={14} /></button>
    </div> : <ThreadSectionAction.Provider value={move}>{props.children}</ThreadSectionAction.Provider>}
  </div>;
}

const sectionId = (name: string) => userSectionId("places:" + name);

export function PlacesSections({ unreadFilter, pinned, recents, renderThread }: { unreadFilter?: ReactNode; pinned: ReactNode; recents: ReactNode; renderThread: (entry: AttentionThread) => ReactNode }) {
  const { names } = useOrganizer();
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const zone = (customize.active ? customize.draft : layout).zones.sidebar;
  const ids = orderedOf(zone, ["placesPinned", ...(unreadFilter ? ["unreadFilter"] : []), ...names.map(sectionId), "placesRecents"]);
  const { active, ensureSidebarSections } = customize;
  useEffect(() => {
    if (active) ensureSidebarSections(["placesPinned", ...names.map(sectionId), "placesRecents", "placesMore", "placesAll"]);
  }, [active, ensureSidebarSections, names]);
  const builtIn = (id: string) => {
    if (id === "unreadFilter") return <UiMovableBlock key={id} zoneId="sidebar" id={id} list={ids} label={t("ui.customize.item.unreadFilter")}>
      {unreadFilter}
    </UiMovableBlock>;
    const pins = id === "placesPinned";
    return <UiMovableBlock key={id} zoneId="sidebar" id={id} list={ids} nestedControls={!pins} label={t(pins ? "sidebar.section.pinned" : "sidebar.recents.title")}>
      {pins ? pinned : recents}
    </UiMovableBlock>;
  };
  if (!names.length) return ids.map(builtIn);
  return <SectionRows ids={ids} renderThread={renderThread} builtIn={builtIn} />;
}

function SectionRows({ ids, renderThread, builtIn }: {
  ids: string[];
  renderThread: (entry: AttentionThread) => ReactNode;
  builtIn: (id: string) => ReactNode;
}) {
  const { names, shortcuts, assigned, move, remove } = useOrganizer();
  const bots = useStoreSelector(state => state.bots);
  const groups = useStoreSelector(state => state.groups);
  const queued = useStoreSelector(state => state.pendingQueued);
  const recent = useRecentDays();
  const threads = [...crossBotPinnedThreads(bots, groups, queued), ...recent.flatMap(day => day.entries)];
  return ids.map(id => {
    if (id === "unreadFilter" || id === "placesPinned" || id === "placesRecents") return builtIn(id);
    const name = names.find(value => sectionId(value) === id)!;
    return <UiMovableBlock key={id} zoneId="sidebar" id={id} list={ids} label={name}>
      <section data-places-section="" aria-label={name} className="mb-2"
        onDragOver={event => { if (event.dataTransfer.types.includes(DRAG)) event.preventDefault(); }}
        onDrop={event => {
          const item = event.dataTransfer.getData(DRAG);
          if (!item) return;
          event.preventDefault();
          event.stopPropagation();
          move(item, name);
        }}>
        <div className="group/heading flex h-8 items-center justify-between px-3 text-xs text-sidebar-ink-secondary">
          <h3 className="truncate">{name}</h3>
          <SidebarPopoverMenu placement="below-start" ariaLabel={name} items={[{ key: "remove", label: t("sidebar.places.delete"), icon: <Trash2 size={16} />, onSelect: () => remove(name) }]}
            renderTrigger={() => <span className="flex size-7 items-center justify-center"><MoreHorizontal size={14} /></span>} />
        </div>
        {shortcuts.filter(item => assigned(item.key) === name).map(item => <PlaceItem key={item.key} item={item} />)}
        {threads.filter(entry => assigned(conversationKey(entry)) === name).map(entry => <div key={conversationKey(entry)}>{renderThread(entry)}</div>)}
      </section>
    </UiMovableBlock>;
  });
}
