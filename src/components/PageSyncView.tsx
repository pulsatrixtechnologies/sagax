import { ArrowLeft, ChevronRight, Database, FileText, GitBranch, GitCompare, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { usePageLiveUpdates } from "@/lib/page-live-updates";
import { shellTopbar } from "@/lib/shell-facts";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import type { PublishedPageSummary as Page } from "../../shared/published-pages";
import { PAGE_ACTION_BUTTON, PAGE_PRIMARY_BUTTON, PAGE_ROW, PageBody, PageEmpty, PageMenuItem, PageMenuSeparator, PageMenuSwitch } from "./content-page";
import { PLAIN_CARD, PLAIN_FIELD } from "./SettingsPrimitives";
import { useLibraryZone } from "./library-tabs";
import { UiMovable, useUiCustomize } from "./ui-customize";
import { PageSyncConflict } from "./PageSyncConflict";
import { failure, type Sync } from "./usePageSync";
import { MyGithubConnection, useMyConnections } from "./settings/MyConnectionsSettings";

const card = PLAIN_CARD + " min-w-0 gap-3 border border-hairline p-4! sm:p-5!";
const button = PAGE_ACTION_BUTTON + " justify-center";
const heading = "text-[18px] font-semibold";
const hint = "text-[13px] text-ink-secondary";
// In Customize each part keeps its width and a card's corners: the handle and
// the eye stand on its edges.
const PART = "ui-movable-block flex w-full rounded-2xl! [&>.ui-movable-handle]:absolute [&>.ui-movable-handle]:-left-3 [&>.ui-movable-hide]:absolute [&>.ui-movable-hide]:-right-3 [&>.ui-movable-hide]:z-1 [&>.ui-movable-hide]:bg-app";
/** Parts that hold other parts: those stay in reach in Customize, and their
 * eye stands at the top, clear of the eyes inside. */
const GROUPS = ["syncList", "syncOptions"];

/** Keyboard focus after a change: the page's name over its comparison, never
 * the whole card. */
export function focusSyncDetail(within: ParentNode | null | undefined = document) {
  const title = within?.querySelector<HTMLElement>("[data-sync-page]");
  title?.focus({ preventScroll: true });
  return title;
}

function Parts({ items }: { items: Record<string, [string, ReactNode]> }) {
  const list = orderedOf(useLibraryZone(), Object.keys(items));
  return list.map(id => id === "make" ? <div key={id}>{items[id][1]}</div> : <UiMovable key={id} zoneId="library" id={id} label={items[id][0]} list={list} inertContent={!GROUPS.includes(id)} className={id === "syncEntry" ? undefined : GROUPS.includes(id) ? PART + " [&>.ui-movable-hide]:top-0" : PART}>
    <div className="min-w-0 flex-1">{items[id][1]}</div>
  </UiMovable>);
}

export function SyncEntry({ open, make }: { open(): void; make: ReactNode }) {
  return <Parts items={{
    syncEntry: [t("pageSync.title"), <button data-sync-entry="" className={PAGE_ACTION_BUTTON + " mb-4"} onClick={open}><GitBranch size={16} />GitHub<ChevronRight size={14} /></button>],
    ...(make ? { make: [t("library.makeNew"), make] as [string, ReactNode] } : {}),
  }} />;
}

function Switches({ sync, id, menu = false }: { sync: Sync; id: string; menu?: boolean }) {
  const choice = sync.status?.pages[id];
  const disabled = sync.busy || !sync.status;
  return <Parts items={{
    syncPage: [t("pageSync.sync"), <PageMenuSwitch icon={RefreshCw} disabled={disabled} checked={!!choice?.synced}
      onChange={synced => void sync.change(id, { synced })}>{t(menu ? "pageSync.menu" : "pageSync.sync")}</PageMenuSwitch>],
    syncRecords: [t("pageSync.records"), <><PageMenuSwitch icon={Database} disabled={disabled} checked={!!choice?.includeRecords}
      onChange={includeRecords => void sync.change(id, { includeRecords })}>{t("pageSync.records")}</PageMenuSwitch>
      {choice?.includeRecords && <p className={hint + (menu ? " max-w-64 px-3 pb-2" : " pb-2")}>{t("pageSync.recordsWarning")}</p>}</>],
  }} />;
}

export function SyncMenu({ sync, id, compare, inView }: { sync: Sync; id: string; compare(): void; inView: boolean }) {
  const { refresh } = sync;
  useEffect(() => { if (!inView) void refresh(); }, [refresh, inView]);
  if (sync.status && !Object.hasOwn(sync.status.states, id)) return null;
  return <>
    <PageMenuSeparator />
    <Switches sync={sync} id={id} menu />
    <PageMenuItem icon={GitCompare} onClick={compare}>{t(sync.status && !sync.status.repository ? "pageSync.choose" : "pageSync.compare")}</PageMenuItem>
    {!inView && sync.error && <p role="alert" className="max-w-64 px-3 text-danger">{sync.error}</p>}
    <PageMenuSeparator />
  </>;
}

/** A one-person server has no connection card of its own: connect_github
 * posts the code and the link in a chat with a bot. */
function AskBot() {
  return <div className={card} data-sync-ask-bot=""><h2 className={heading}>{t("myConnections.github.notConnected")}</h2><p>{t("pageSync.askBot")}</p></div>;
}

function Connection({ sync }: { sync: Sync }) {
  const { data } = useMyConnections(undefined, () => false);
  if (!data || data.github.state === "connected") return null;
  return <div className={card}><MyGithubConnection initial={data} onConnected={() => { if (sync.status?.repository) void sync.retry(); }} /></div>;
}

function Repository({ sync }: { sync: Sync }) {
  const repo = sync.status?.repository;
  const [mode, setMode] = useState<"read" | "edit" | "remove">("read");
  const [problem, setProblem] = useState("");
  const root = useRef<HTMLElement | null>(null);
  const step = repo ? mode : "choose";
  const drawn = useRef(step);
  const acted = useRef(false);
  // Each step replaces the control that opened it: keep the focus inside,
  // unless the repository changed on another device.
  useEffect(() => {
    if (drawn.current === step) return;
    drawn.current = step;
    setProblem("");
    if (acted.current) root.current?.querySelector<HTMLElement>("input, button")?.focus();
    acted.current = false;
  }, [step]);
  const go = (next: typeof mode) => { acted.current = true; setMode(next); };
  const hold = (node: HTMLElement | null) => { root.current = node; };
  // Escape leaves the step, then the view.
  function escape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    const field = root.current?.querySelector("input");
    if (!repo && !field?.value) return;
    event.preventDefault();
    if (repo) go("read");
    else if (field) field.value = "";
  }
  const cancel = <button type="button" disabled={sync.busy} className={button} onClick={() => go("read")}>{t("common.cancel")}</button>;
  async function save(value: string | null) {
    acted.current = true;
    const refused = await sync.repository(value);
    setProblem(refused);
    if (refused) acted.current = false;
    else setMode("read");
  }
  if (repo && mode === "read") return <div ref={hold} className={card + " flex-row! items-center"}>
    <GitBranch className="shrink-0" size={18} />
    <div className="min-w-0 flex-1"><strong>{repo}</strong><p className={hint}>{t("pageSync.repository")}</p></div>
    <button className="font-medium text-accent hover:underline" onClick={() => go("edit")}>{t("pages.edit")}</button>
  </div>;
  const remove = repo && <button type="button" className={button + " text-danger!"} disabled={sync.busy}
    onClick={() => mode === "remove" ? void save(null) : go("remove")}>{t("pageSync.remove")}</button>;
  if (repo && mode === "remove") return <section ref={hold} onKeyDown={escape} className={card}>
    <h2 className={heading}>{t("pageSync.confirm", { repo })}</h2>
    <p>{t("pageSync.stop")}</p>{problem && <p role="alert" className="text-danger">{problem}</p>}{cancel}{remove}
  </section>;
  return <form ref={hold} onKeyDown={escape} className={card} onSubmit={event => {
    event.preventDefault();
    void save(String(new FormData(event.currentTarget).get("repository")).trim());
  }}>
    <h2 className={heading}>{t("pageSync.choose")}</h2>
    <p>{t("pageSync.personal")}</p>
    {repo && <p>{t("pageSync.move")}</p>}
    <label className="font-medium">{t("pageSync.repository")}
      <input required name="repository" placeholder="owner/repository" autoCapitalize="none" spellCheck={false} aria-describedby={problem ? "repo-problem repo-help" : "repo-help"} aria-invalid={!!problem} className={PLAIN_FIELD + " mt-2 border border-hairline"} defaultValue={repo ?? ""} />
    </label>
    {problem && <p id="repo-problem" role="alert" className="text-danger">{problem}</p>}
    <div id="repo-help" className={hint}>{!problem && t("pageSync.format")}<p>{t("pageSync.warning")}</p></div>
    <button disabled={sync.busy} className={PAGE_PRIMARY_BUTTON}>{t("common.save")}</button>
    {repo && cancel}{remove}
  </form>;
}

type Menu = (page: Page) => ReactNode;
type Props = { sync: Sync; pages: Page[]; menu: Menu; selected: string; select(id: string): void; open(id: string): void; back(): void; home: string; bar?: HTMLAttributes<HTMLElement> };

function PageList({ sync, pages, selected, select, menu }: Omit<Props, "back" | "home" | "open" | "bar">) {
  const status = sync.status!;
  const count = pages.filter(page => status.pages[page.id]?.synced).length;
  return <section className={card}>
    <div className="flex items-center justify-between"><h2 className={heading}>{t("pageSync.mine")}</h2>
      <span className={hint}>{t("pageSync.count", { selected: count, total: pages.length })}</span></div>
    {!pages.length ? <PageEmpty>{t("pageSync.none")}</PageEmpty> : <>
      <ul className="-mx-2 divide-y divide-hairline">{pages.map(page => {
        const { state } = status.states[page.id];
        return <li className={PAGE_ROW + " rounded-none!" + (selected === page.id ? " bg-ink/10" : "")} key={page.id}>
          <button className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left" aria-current={selected === page.id} onClick={() => select(page.id)}>
            <FileText size={16} className="shrink-0" />
            <span className="min-w-0"><strong className="block truncate" title={page.title}>{page.title}</strong>
              <span className={state === "error" ? "text-danger" : state === "conflict" ? "font-medium text-accent" : hint}>{t(`pageSync.${state}`)}</span></span>
          </button>{menu(page)}
        </li>;
      })}</ul>
      <p className={hint}>{t("pageSync.warning")}</p>
      <button className={button} disabled={sync.busy} onClick={() => void sync.all()}><RefreshCw size={16} />{t("pageSync.all")}</button>
      <p className={hint}>{t("pageSync.allHint")}</p>
    </>}
  </section>;
}

function Detail({ sync, page, menu, open }: { sync: Sync; page: Page; menu: Menu; open(id: string): void }) {
  const { id } = page;
  // The page whose GitHub version was just kept as a proposal.
  const [proposed, setProposed] = useState("");
  const { state, error } = sync.status!.states[id];
  const conflicts = sync.status!.conflicts.filter(item => item.pageId === id);
  usePageLiveUpdates(id, { onVersion: sync.refresh, onData: sync.refresh });
  return <div className="flex min-w-0 flex-col gap-4">
    <Parts items={{
      syncDetail: [t("pageSync.compare"), <section data-sync-detail="" className={card}>
        <div className="flex items-center gap-2"><FileText className="shrink-0" size={18} /><h2 data-sync-page="" tabIndex={-1} className={heading + " mr-auto min-w-0 scroll-mt-10 rounded-sm"}>{page.title}</h2>{menu(page)}</div>
        {error ? <div role="alert" className="space-y-3">
          <p className="text-danger">{failure(error, Boolean(sync.status?.repository && sync.status.pages[id]?.synced))}</p>
          {error === "github_disconnected" && !sync.status!.github ? <MyGithubConnection onConnected={() => void sync.retry()} /> : <button className={button} disabled={sync.busy || sync.cooling} onClick={sync.retry}>{t(error === "stale_choice" ? "pageSync.refresh" : "chat.retry")}</button>}
        </div> : !conflicts.length && <p role="status">{t(`pageSync.${state}`)}</p>}
        {proposed === id && <div role="status" className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 basis-48">{t("pageSync.proposal")}</p>
          <button data-sync-proposal="" className={button} onClick={() => open(id)}>{t("pageSync.openProposal")}</button>
        </div>}
        {conflicts.map(item => {
          // A settings change can arrive before the next comparison.
          const outdated = item.path === "records.json" &&
            !!sync.status?.pages[id]?.includeRecords !== (item.local !== null);
          if (!outdated) return <PageSyncConflict key={item.path} conflict={item} sync={sync} proposed={() => setProposed(id)} />;
          return error ? null : <button key={item.path} className={button} disabled={sync.busy || sync.cooling}
            onClick={sync.retry}>{t("pageSync.refresh")}</button>;
        })}
      </section>],
      syncOptions: [t("pageSync.menu"), <section className={card + " divide-y divide-hairline"}>
        <Switches sync={sync} id={id} /><p className={hint}>{t("pageSync.private")}</p>
      </section>],
    }} />
  </div>;
}

export function PageSyncView(props: Props) {
  const { sync, selected, menu, back, home, open, bar } = props;
  const { status } = sync;
  const root = useRef<HTMLDivElement>(null);
  const customizing = useUiCustomize().active;
  const pages = props.pages.filter(page => status && Object.hasOwn(status.states, page.id));
  const current = pages.find(page => page.id === selected)
    ?? pages.find(page => status?.states[page.id].state === "conflict") ?? pages[0];
  useEffect(() => {
    if (current && current.id !== selected) props.select(current.id);
  }, [current, selected, props.select]);
  useEffect(() => {
    // Opened on one page: its comparison. A title takes the focus, so no ring
    // surrounds the whole view.
    if (!selected || !focusSyncDetail(root.current)) root.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, []);
  // The way back stands in the page's own bar, on the row of the bot list
  // button: the body scrolls under both.
  return <><header {...bar} ref={shellTopbar} data-sync-bar="" className="content-topbar flex shrink-0 items-center px-6 text-[14px] max-sm:px-4 max-drawer:pl-13">
    <nav className="mx-auto flex w-full max-w-[1120px] items-center gap-3 text-ink-secondary"><button className="flex items-center gap-2 hover:text-ink" onClick={back}><ArrowLeft size={16} />{home}</button><ChevronRight size={14} />GitHub</nav>
  </header><PageBody data-page-sync="">
    <div ref={root} className="@container/sync mx-auto -mt-3 flex w-full max-w-[1120px] flex-col gap-4 text-[14px] wrap-anywhere">
      <div><h1 tabIndex={-1} className="w-fit rounded-sm text-[24px] font-semibold">{t("pageSync.title")}</h1><p className="mt-1 text-ink-secondary">{t("pageSync.intro")}</p></div>
      {sync.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-danger">{sync.error}<button className={button} disabled={sync.busy || sync.cooling} onClick={sync.retry}>{t("pageSync.refresh")}</button></div>}
      {!status ? !sync.error && <p role="status">{t("botPanel.loading")}</p> : <Parts items={{
        syncRepo: [t("pageSync.repository"), <div className="flex flex-col gap-4">
          {status.github ? status.github === "none" && <AskBot />
            : (!current || status.states[current.id].error !== "github_disconnected") && <Connection sync={sync} />}
          <Repository sync={sync} />
        </div>],
        syncList: [t("pageSync.mine"), <div className="grid min-w-0 items-start gap-4 @min-[680px]/sync:grid-cols-[minmax(220px,31%)_1fr]">
          <div inert={customizing} className="min-w-0 @max-[680px]/sync:order-last"><PageList {...props} pages={pages} /></div>
          {current && <Detail page={current} sync={sync} menu={menu} open={open} />}
        </div>],
      }} />}
    </div>
  </PageBody></>;
}
