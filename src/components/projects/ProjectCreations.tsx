import { useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronRight, Download, FileText, MessageCircle, Package, RefreshCw } from "lucide-react";

import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { threadFileUrl } from "@/lib/chat-files";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { setLibraryPage } from "@/lib/library-page";
import { relativeTime } from "@/lib/memory";
import { openProjectConversation } from "@/lib/project-view";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { defaultZoneOrder, zoneComponent } from "@/lib/ui-layout/registry";
import { viewerActorId } from "@/lib/viewer";
import type { LocaleKey } from "@/locales";
import { FileGlyph, PageRowGlyph } from "../bot-settings/LibraryGlyph";
import { PageSearch } from "../content-page";
import { PILL_TAB } from "../PillTabs";
import { UiMovable, useUiCustomize, useUiZoneProps } from "../ui-customize";
import { UiMovableBlock } from "../ui-customize/UiMovableBlock";
import { ProjectCard } from "./ProjectContentCards";
import { projectMembers, useProjectCreations, type Creation } from "./useProjectCreations";

type Zone = "projectTabs" | "creationTools" | "creationFilters" | "creationRow" | "projectHead" | "projectPage" | "projectFacts" | "projectDetails" | "projectList" | "inboxPage" | "inboxPanes";
/** Zones whose elements take the whole width (UiMovableBlock). */
const BLOCKS: ReadonlySet<Zone> = new Set(["creationTools", "projectPage", "projectDetails", "inboxPanes"]);
/** The blocks that hold elements to hide or move in their turn; the others take no click in the mode. */
const NESTED: ReadonlySet<string> = new Set(["creationTools.search", "creationTools.filters", "creationTools.results", "projectPage.facts", "projectPage.content", "inboxPanes.list"]);

/** A zone of the project pages, or of the Inbox page (#11389), in the person's order, without what she hid: `render` draws the elements that have
 * something to show, each hideable and movable in the Customize mode. `slots`: the ids each place of the page holds, when
 * the zone is drawn in several. */
export function useProjectControls(zoneId: Zone, slots?: readonly (readonly string[])[]) {
  const saved = useUiLayout();
  const { active, draft } = useUiCustomize();
  const props = useUiZoneProps(zoneId);
  const list = orderedOf((active ? draft : saved).zones[zoneId], defaultZoneOrder(zoneId));
  const render = (draw: (id: string, label: string) => ReactNode) => list.flatMap(id => {
    const label = t(zoneComponent(zoneId, id)!.labelKey as LocaleKey);
    const control = draw(id, label);
    return control ? [{ id, label, control }] : [];
  }).map(({ id, label, control }, _index, drawn) => {
    // the moves step among what is drawn, never over an element with nothing to show
    const options = { zoneId, id, list: drawn.map(entry => entry.id), label };
    const place = slots?.find(ids => ids.includes(id));
    const slot = place && options.list.filter(other => place.includes(other));
    return BLOCKS.has(zoneId)
      ? <UiMovableBlock key={id} {...options} nestedControls={NESTED.has(`${zoneId}.${id}`)}>{control}</UiMovableBlock>
      : <UiMovable key={id} {...options} slot={slot} inertContent>{control}</UiMovable>;
  });
  return { props, list, render };
}

export function ProjectTabs({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { bots, config } = useStoreFields("bots", "config");
  const viewer = viewerActorId(config);
  const members = useMemo(() => projectMembers(bots, viewer, projectId), [bots, viewer, projectId]);
  const scope = members.map(bot => [bot.id, bot.tasks.map(task => task.threadId)]);
  return <Tabs key={JSON.stringify([viewer, projectId, scope])} members={members} viewer={viewer}>{children}</Tabs>;
}

function Tabs({ members, viewer, children }: { members: ReturnType<typeof projectMembers>; viewer: string; children: ReactNode }) {
  const tabs = useProjectControls("projectTabs");
  // Grok Bot: the layout's text tabs (PillTabs' measures), no line under them
  const pills = useInterfaceLayout().projectPages === "conversation";
  const customizing = useUiCustomize().active;
  const [choice, choose] = useState("conversations");
  const tab = tabs.list.includes(choice) ? choice : tabs.list[0];
  const { rows, loading, failed, retry } = useProjectCreations(members, viewer);
  return <>
    <div {...tabs.props} className={pills ? cn("flex flex-wrap gap-0.5", !customizing && "-mx-2") : "flex flex-wrap gap-4 border-b border-border"}>
      {tabs.render((id, label) => (
        <button type="button" data-project-tab={id} aria-pressed={tab === id} onClick={() => choose(id)}
          className={pills ? PRESSED_TAB : "min-h-11 border-b-2 border-transparent text-[14px] text-ink-secondary hover:text-ink aria-pressed:border-current aria-pressed:font-semibold aria-pressed:text-accent-text motion-safe:transition-colors"}>
          {label}{id === "creations" && rows.length > 0 ? ` (${rows.length})` : ""}
        </button>
      ))}
    </div>
    {tab === "conversations" && children}
    {tab === "creations" && (loading ? <p role="status">{t("projects.loading")}</p>
      : rows.length ? <Creations rows={rows} /> : (
        <CreationsNotice plain={pills}>
          {failed ? <>
            <p role="alert" className="my-2 text-[14px]">{t("projects.creations.error")}</p>
            <button type="button" data-project-retry="" onClick={retry} className="flex min-h-11 items-center gap-2 rounded-full bg-hover px-4 text-[13px]">
              <RefreshCw size={14} aria-hidden />{t("chat.retry")}
            </button>
          </> : <>
            <p data-project-empty="" className="mt-2 text-[14px]">{t("projects.creations.empty")}</p>
            <p className="mt-1 text-[12px] text-ink-secondary">{t("projects.creations.hint")}</p>
          </>}
        </CreationsNotice>
      ))}
  </>;
}

/** Nothing to list, or the listing failed. Grok Bot: the words alone, the tab above already names them. */
function CreationsNotice({ plain, children }: { plain: boolean; children: ReactNode }) {
  return plain ? <div data-project-creations-notice="">{children}</div>
    : <ProjectCard id="creations" title={t("projects.creations.title")} icon={Package}>{children}</ProjectCard>;
}

/** PillTabs' tab as a pressed button. */
const PRESSED_TAB = cn(PILL_TAB, "text-ink-secondary hover:text-ink aria-pressed:bg-hover aria-pressed:text-ink motion-reduce:transition-none touch:min-h-11 touch:px-3");

function Creations({ rows }: { rows: Creation[] }) {
  const tools = useProjectControls("creationTools");
  const filters = useProjectControls("creationFilters");
  const actions = useProjectControls("creationRow");
  const pills = useInterfaceLayout().projectPages === "conversation";
  const [query, setQuery] = useState("");
  const [selected, select] = useState("all");
  const filter = tools.list.includes("filters") && filters.list.includes(selected) ? selected : "all";
  const search = tools.list.includes("search") ? query.trim().toLocaleLowerCase() : "";
  const visible = rows.filter(row => (filter === "all" || filter === row.item.kind)
    && [row.name, row.bot, row.conversation].some(value => value?.toLocaleLowerCase().includes(search)));
  return <div {...tools.props} className="@container -mt-0.5 flex min-w-0 flex-col gap-2.5">
    {tools.render((id, label) => {
      if (id === "search") return <div className={pills ? "flex [&>label]:max-w-none" : "flex [&>label]:h-11 [&>label]:max-w-none [&>label]:gap-4 [&>label]:rounded-xl [&>label]:bg-hover"}>
        <PageSearch label={label} placeholder={label} value={query} onChange={setQuery} />
      </div>;
      if (id === "filters") return <div {...filters.props} className="flex flex-wrap gap-1.5">
        {filters.render((kind, text) => <button type="button" data-project-filter={kind} aria-pressed={filter === kind}
          onClick={() => select(kind)} className={pills ? PRESSED_TAB : "min-h-11 rounded-full bg-hover px-3 text-[13px] text-ink aria-pressed:bg-ink aria-pressed:text-app motion-safe:transition-colors"}>{text}</button>)}
      </div>;
      if (!actions.list.length) return null;
      if (!visible.length) return <p role="status" className="py-4 text-center text-[13px] text-ink-secondary">{t("chat.find.noResults")}</p>;
      return <ul data-project-deliverables="">
        {visible.map(row => <li key={JSON.stringify([row.botId, row.threadId, row.item.key])} data-project-deliverable={row.name}
          {...actions.props} className="flex min-w-0 flex-col border-t border-border py-1 @[580px]:flex-row @[580px]:items-center @[580px]:gap-3">
          {actions.render(action => <RowAction row={row} source={action === "source"} />)}
        </li>)}
      </ul>;
    })}
  </div>;
}

function RowAction({ row, source }: { row: Creation; source: boolean }) {
  const dispatch = useStoreDispatch();
  const { item, botId, threadId, name } = row;
  if (source) return <button type="button" data-project-source={threadId} onClick={() => openProjectConversation(dispatch, botId, threadId)}
    className="flex min-h-11 min-w-0 items-center gap-2 pl-8 text-left text-[13px] font-medium text-accent-text hover:underline @[580px]:max-w-[38%] @[580px]:pl-0">
    <MessageCircle size={14} className="shrink-0" aria-hidden />
    <span className="wrap-anywhere">{row.conversation || t("projects.conversation.untitled")}</span>
    <ChevronRight size={14} className="shrink-0" aria-hidden />
  </button>;
  const file = item.kind === "file";
  const stamp = relativeTime(item.at);
  const Action = file ? Download : ArrowUpRight;
  const body = <>
    {file ? <FileGlyph file={item.file} threadId={threadId} /> : item.kind === "page"
      ? <PageRowGlyph page={item.page} /> : <FileText size={18} className="shrink-0 text-ink-secondary" aria-hidden />}
    <span className="min-w-0 flex-1 wrap-anywhere">
      <span className="block text-[14px] font-medium group-hover:underline">{name}</span>
      <span className="mt-1 block text-[12px] text-ink-secondary">
        {t(file ? "botPanel.library.kind.file" : item.kind === "page" ? "botPanel.library.kind.page" : "botPanel.library.kind.document")} · {row.bot} · {stamp.charAt(0).toLocaleUpperCase() + stamp.slice(1)}
      </span>
    </span>
    <Action size={16} className="shrink-0 text-ink-secondary" aria-hidden />
  </>;
  const style = "group flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-ink";
  if (file) return <a className={style} href={threadFileUrl(threadId, item.file.id)} download={name}>{body}</a>;
  const open = (opener: HTMLElement) => {
    const origin = { botId, threadId, title: name, opener };
    setLibraryPage(item.kind === "page" ? { ...origin, kind: "page", pageId: item.page.id }
      : { ...origin, kind: "artifact", artifactId: item.artifact.id });
  };
  const href = item.kind === "page" && (item.page.url ?? item.page.tokenPath);
  return href ? <a className={style} href={href} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(event.currentTarget);
  }}>{body}</a> : <button type="button" className={style} onClick={event => open(event.currentTarget)}>{body}</button>;
}
