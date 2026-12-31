import { ArrowLeft, ChevronRight, Database, FileText, GitBranch, GitCompare, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { usePageLiveUpdates } from "@/lib/page-live-updates";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import type { PublishedPageSummary as Page } from "../../shared/published-pages";
import { PAGE_ACTION_BUTTON, PAGE_PRIMARY_BUTTON, PAGE_ROW, PageBody, PageEmpty, PageMenuItem, PageMenuSeparator, PageMenuSwitch } from "./content-page";
import { PLAIN_CARD, PLAIN_FIELD } from "./SettingsPrimitives";
import { useLibraryZone } from "./library-tabs";
import { UiMovable } from "./ui-customize";
import { PageSyncConflict } from "./PageSyncConflict";
import { failure, type Sync } from "./usePageSync";
import { ApiError } from "@/state/store";
import { loadMyConnections, type MyConnections } from "@/lib/my-connections";
import { MyGithubConnection } from "./settings/MyConnectionsSettings";

const card = PLAIN_CARD + " min-w-0 gap-3 border border-hairline p-4! sm:p-5!";
const button = PAGE_ACTION_BUTTON + " justify-center";
const heading = "text-[18px] font-semibold";
const hint = "text-[13px] text-ink-secondary";

function Parts({ items }: { items: Record<string, [string, ReactNode]> }) {
  const list = orderedOf(useLibraryZone(), Object.keys(items));
  return list.map(id => id === "make" ? <div key={id}>{items[id][1]}</div> : <UiMovable key={id} zoneId="library" id={id} label={items[id][0]} list={list} inertContent className="w-full">
    {items[id][1]}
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
      <p className={hint + (menu ? " max-w-64 px-3 pb-2" : " pb-2")}>{t("pageSync.recordsWarning")}</p></>],
  }} />;
}

export function SyncMenu({ sync, id, compare, inView }: { sync: Sync; id: string; compare(): void; inView: boolean }) {
  const { refresh } = sync;
  useEffect(() => { if (!inView) void refresh(); }, [refresh, inView]);
  if (sync.status && !Object.hasOwn(sync.status.states, id)) return null;
  return <>
    <PageMenuSeparator />
    <Switches sync={sync} id={id} menu />
    <PageMenuItem icon={GitCompare} onClick={compare}>{t("pageSync.compare")}</PageMenuItem>
    {!inView && sync.status && !sync.status.repository && <p className={hint + " px-3"}>{t("pageSync.choose")}</p>}
    {!inView && sync.error && <p role="alert" className="max-w-64 px-3 text-danger">{sync.error}</p>}
    <PageMenuSeparator />
  </>;
}

/** The person's connections, or "solo" on a server that keeps none: there,
 * no control can connect GitHub, and the view says so. */
type Github = MyConnections | "solo" | undefined;
function useGithub() {
  const [github, setGithub] = useState<Github>();
  useEffect(() => {
    let alive = true;
    void loadMyConnections().then(data => { if (alive) setGithub(data); }, cause => {
      if (alive && cause instanceof ApiError && cause.body?.code === "not_organization") setGithub("solo");
    });
    return () => { alive = false; };
  }, []);
  return github;
}

function Connection({ github }: { github: Github }) {
  if (github === "solo") return <p role="status" className={card + " mb-4"}>{t("pageSync.solo")}</p>;
  if (!github || github.github.state === "connected") return null;
  return <div className={card + " mb-4"}><MyGithubConnection initial={github} /></div>;
}

function Repository({ sync }: { sync: Sync }) {
  const repo = sync.status?.repository;
  const [mode, setMode] = useState<"read" | "edit" | "remove">("read");
  const [problem, setProblem] = useState("");
  const root = useRef<HTMLElement | null>(null);
  const drawn = useRef(mode);
  // Each step replaces the control that opened it: keep the focus inside.
  useEffect(() => {
    if (drawn.current === mode) return;
    drawn.current = mode;
    setProblem("");
    root.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [mode]);
  const hold = (node: HTMLElement | null) => { root.current = node; };
  // Escape leaves the step, then the view.
  function escape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    const field = root.current?.querySelector("input");
    if (!repo && !field?.value) return;
    event.preventDefault();
    if (repo) setMode("read");
    else if (field) field.value = "";
  }
  const cancel = <button type="button" disabled={sync.busy} className={button} onClick={() => setMode("read")}>{t("common.cancel")}</button>;
  async function save(value: string | null) {
    const refused = await sync.repository(value);
    setProblem(refused);
    if (!refused) setMode("read");
  }
  if (repo && mode === "read") return <div ref={hold} className={card + " flex-row! items-center"}>
    <GitBranch className="shrink-0" size={18} />
    <div className="min-w-0 flex-1"><strong>{repo}</strong><p className={hint}>{t("pageSync.repository")}</p></div>
    <button className="font-medium text-accent hover:underline" onClick={() => setMode("edit")}>{t("pages.edit")}</button>
  </div>;
  const remove = repo && <button type="button" className={button + " text-danger!"} disabled={sync.busy}
    onClick={() => mode === "remove" ? void save(null) : setMode("remove")}>{t("pageSync.remove")}</button>;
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
      <input required name="repository" placeholder="atelier/mes-apps" autoCapitalize="none" spellCheck={false} aria-describedby={problem ? "repo-problem repo-help" : "repo-help"} aria-invalid={!!problem} className={PLAIN_FIELD + " mt-2 border border-hairline"} defaultValue={repo ?? ""} />
    </label>
    {problem && <p id="repo-problem" role="alert" className="text-danger">{problem}</p>}
    <div id="repo-help" className={hint}>{!problem && t("pageSync.format")}<p>{t("pageSync.warning")}</p></div>
    <button disabled={sync.busy} className={PAGE_PRIMARY_BUTTON}>{t("common.save")}</button>
    {repo && cancel}{remove}
  </form>;
}

type Menu = (page: Page) => ReactNode;
type Props = { sync: Sync; pages: Page[]; menu: Menu; selected: string; select(id: string): void; back(): void; home: string };

function PageList({ sync, pages, selected, select, menu }: Omit<Props, "back" | "home">) {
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

function Detail({ sync, page, menu, github }: { sync: Sync; page: Page; menu: Menu; github: Github }) {
  const { id } = page;
  const { state, error } = sync.status!.states[id];
  const conflicts = sync.status!.conflicts.filter(item => item.pageId === id);
  usePageLiveUpdates(id, { onVersion: sync.refresh, onData: sync.refresh });
  return <div className="flex min-w-0 flex-col gap-4">
    <Parts items={{
      syncDetail: [t("pageSync.compare"), <section data-sync-detail="" tabIndex={-1} className={card}>
        <div className="flex items-center gap-2"><FileText className="shrink-0" size={18} /><h2 className={heading + " flex-1"}>{page.title}</h2>{menu(page)}</div>
        {error === "github_disconnected" && github === "solo" ? <p role="alert" className="text-danger">{t("pageSync.solo")}</p> : error ? <div role="alert" className="space-y-3">
          <p className="text-danger">{failure(error)}</p>
          {error === "github_disconnected" ? <MyGithubConnection /> : <button className={button} disabled={sync.busy || sync.cooling} onClick={sync.retry}>{t(error === "stale_choice" ? "pageSync.refresh" : "chat.retry")}</button>}
        </div> : !conflicts.length && <p role="status">{t(`pageSync.${state}`)}</p>}
        {conflicts.map(item => {
          // A settings change can arrive before the next comparison.
          const outdated = item.path === "records.json" &&
            !!sync.status?.pages[id]?.includeRecords !== (item.local !== null);
          if (!outdated) return <PageSyncConflict key={item.path} conflict={item} sync={sync} />;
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
  const { sync, selected, menu, back, home } = props;
  const github = useGithub();
  const { status } = sync;
  const root = useRef<HTMLDivElement>(null);
  const pages = props.pages.filter(page => status && Object.hasOwn(status.states, page.id));
  const current = pages.find(page => page.id === selected)
    ?? pages.find(page => status?.states[page.id].state === "conflict") ?? pages[0];
  useEffect(() => {
    if (current && current.id !== selected) props.select(current.id);
  }, [current, selected, props.select]);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  return <PageBody data-page-sync="">
    <div ref={root} tabIndex={-1} className="@container/sync mx-auto flex w-full max-w-[1120px] flex-col gap-4 text-[14px] wrap-anywhere outline-none">
      <nav className="flex max-sm:pt-6 items-center gap-3 text-ink-secondary"><button className="flex items-center gap-2 hover:text-ink" onClick={back}><ArrowLeft size={16} />{home}</button><ChevronRight size={14} />GitHub</nav>
      <div><h1 className="text-[24px] font-semibold">{t("pageSync.title")}</h1><p className="mt-1 text-ink-secondary">{t("pageSync.intro")}</p></div>
      {sync.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-danger">{sync.error}<button className={button} disabled={sync.busy || sync.cooling} onClick={sync.retry}>{t("pageSync.refresh")}</button></div>}
      {!status ? !sync.error && <p role="status">{t("botPanel.loading")}</p> : <Parts items={{
        syncRepo: [t("pageSync.repository"), <>
          {(!current || status.states[current.id].error !== "github_disconnected") && <Connection github={github} />}
          <Repository sync={sync} />
        </>],
        syncList: [t("pageSync.mine"), <div className="grid min-w-0 items-start gap-4 @min-[680px]/sync:grid-cols-[minmax(220px,31%)_1fr]">
          <div className="min-w-0 @max-[680px]/sync:order-last"><PageList {...props} pages={pages} /></div>
          {current && <Detail github={github} page={current} sync={sync} menu={menu} />}
        </div>],
      }} />}
    </div>
  </PageBody>;
}
