import { CalendarDays, ChevronLeft, ChevronRight, Circle, CircleCheck, Send } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { readableOr } from "../../../shared/human-id";
import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import { SETTINGS_CARD_SURFACE, Switch } from "../SettingsPrimitives";
import { SettingsChoiceBlocks } from "../settings/SettingsChoiceBlocks";
import { ConnectedPill } from "./CatalogParts";
import { CARD_ICON, PLUGINS } from "./plugins-style";

type Team = { id: string; name: string };
type Group = { botId: string; chatId: number; title: string; linked: boolean };
type Calendar = { connected: false } | { connected: true; appleId: string; connectedAt: number };
type CalendarChoice = { id: string; name: string; allowed: boolean };
type Page = "add" | "icloud" | "telegram" | "mine";
const calendarPath = "/api/me/icloud-calendar";
const card = cn(SETTINGS_CARD_SURFACE, "gap-3.5 rounded-2xl px-4 py-[22px]");
const primary = cn(PLUGINS.primaryPill, "min-h-11 sm:min-h-8");
const secondary = cn(PLUGINS.fillPill, "min-h-11 sm:min-h-8");
const field = cn(PLUGINS.outlineField, "min-h-11 sm:min-h-[42px]");
const actions = "flex flex-wrap items-center justify-between gap-2";
const note = "rounded-xl border border-hairline-weak px-3.5 py-2.5 text-[13px] text-ink-secondary";

function Parts({ items }: { items: Record<string, ReactNode> }) {
  return <SettingsChoiceBlocks zoneId="appConnections" items={items} />;
}

function AppName({ team, hint, active }: { team?: Team; hint?: boolean; active?: boolean }) {
  const Icon = team ? Send : CalendarDays;
  return <div className="flex items-center gap-3">
    <span className={cn(CARD_ICON, "grid shrink-0 place-items-center bg-panel text-ink-secondary")}><Icon size={19} strokeWidth={1.5} /></span>
    <div className="min-w-0 flex-1">
      <div className={hint ? "text-[15px]" : "text-[15px] font-medium"}>{t(team ? "botPanel.reachMe.telegram.label" : "appConnections.icloud")}</div>
      <div className={cn("text-ink-secondary", hint ? "mt-1.5 text-[13px]" : "mt-0.5 text-[12px]")}>
        {hint ? t(team ? "appConnections.telegramHint" : "appConnections.calendarHint")
          : team ? t("appConnections.teamName", { name: readableOr(team.name, t("settings.account.team")) }) : t("engineConnect.account.personal")}
      </div>
    </div>
    {hint && <ChevronRight size={16} />}
    {active && <ConnectedPill label={t(team ? "appConnections.linked" : "connectApps.status.connected")} />}
  </div>;
}

function CalendarForm({ busy, error, connect }: { busy: boolean; error: boolean; connect: (body: string) => void }) {
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !email.current?.value || !password.current?.value) return;
    const body = JSON.stringify({ appleId: email.current.value.trim(), password: password.current.value });
    password.current.value = "";
    connect(body);
  }
  return <>
    <AppName />
    <h3 className="text-[13px] text-ink-secondary">{t("appConnections.calendarTitle")}</h3>
    <form onSubmit={submit} className={cn(card, "before:-mt-3.5 before:border-t before:border-hairline")} autoComplete="off">
      <Parts items={{
        calendarInfo: error ? <p role="alert" className={note}>{t("appConnections.calendarError")}</p>
          : <p className="text-ink-secondary">{t("appConnections.calendarInfo")}</p>,
        email: <label>{t("appConnections.email")}<input required ref={email} type="email" className={cn(field, "mt-1.5")} placeholder={t("botPanel.email.label")} /></label>,
        password: <label>{t("appConnections.password")}<input required ref={password} type="password" disabled={busy} autoComplete="new-password" className={cn(field, "mt-1.5")} placeholder={t("appConnections.placeholder")} /></label>,
      }} />
      <div className={actions}><Parts items={{
        help: <button type="button" className="text-[13px] text-accent-text hover:underline" onClick={() => void openExternalLink("https://support.apple.com/102654")}>{t("appConnections.help")}</button>,
        connect: <button type="submit" disabled={busy} className={primary}>{t(error ? "connectors.action.retry" : "connectApps.action.connect")}</button>,
      }} /></div>
    </form>
  </>;
}

function GroupPicker({ team, groups, busy, error, refresh, link }: {
  team: Team; groups: Group[]; busy: boolean; error: boolean; refresh: () => void; link: (group: Group) => void;
}) {
  const [query, setQuery] = useState("");
  const [picked, pick] = useState<Group>();
  const matches = groups.filter(group => group.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = picked && matches.includes(picked) ? picked : matches.find(group => group.linked) ?? matches[0];
  return <>
    <AppName team={team} />
    <h3 className="text-[13px] text-ink-secondary">{t("appConnections.choose")}</h3>
    <div className={cn(card, "items-start before:-mt-3.5 before:w-full before:border-t before:border-hairline")}>
      {error || !groups.length ? busy ? <p role="status">{t("myConnections.loading")}</p> : <>
        <p role={error ? "alert" : "status"} className={cn(note, "w-full")}>{t(error ? "appConnections.groupError" : "appConnections.empty")}</p>
        <Parts items={{ refresh: <button className={secondary} onClick={refresh}>{t(error ? "connectors.action.retry" : "people.refresh")}</button> }} />
      </> : <Parts items={{
        groupInfo: <p className="text-ink-secondary">{t("appConnections.groupInfo", { name: readableOr(team.name, t("settings.account.team")) })}</p>,
        search: <input type="search" className={field} value={query} onChange={event => setQuery(event.target.value)} aria-label={t("appConnections.search")} placeholder={t("appConnections.search")} />,
        choose: <fieldset className="w-full min-w-0 divide-y divide-hairline" aria-label={t("appConnections.choose")}>
          {!matches.length && <p role="status" className="text-ink-secondary">{t("chat.find.noResults")}</p>}
          {matches.map(group => {
            const Icon = group === selected ? CircleCheck : Circle;
            return <label key={group.chatId} className="flex min-h-11 cursor-pointer items-center gap-2.5 py-2.5 focus-within:ring-1">
              <input className="sr-only" type="radio" name="team-group" checked={group === selected} onChange={() => pick(group)} />
              <Icon size={19} className={cn("shrink-0", group === selected ? "text-accent-text" : "text-ink-secondary")} />
              {readableOr(group.title, t("settings.sidebarHidden.kind.group"))}
            </label>;
          })}
        </fieldset>,
        link: selected && <button disabled={busy} className={primary} onClick={() => link(selected)}>{t("appConnections.link")}</button>,
      }} />}
    </div>
  </>;
}

function telegram(team: Team, action: "refresh" | "status" | "link" | "unlink", group?: Group) {
  return api<{ groups: Group[] }>("/api/me/telegram-groups", {
    method: "POST", body: JSON.stringify({ team: team.id, action, botId: group?.botId, chatId: group?.chatId }),
  });
}

function CalendarChoices({ connectedAt }: { connectedAt: number }) {
  const [items, setItems] = useState<CalendarChoice[]>([]);
  const [busy, setBusy] = useState(true);
  const [attempt, reload] = useState(0);
  const [failure, setFailure] = useState<CalendarChoice | "list" | null>(null);
  const again = useRef<HTMLButtonElement>(null);
  const empty = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The calendar the focus goes to once Retry, which had it, is gone ("" = the first). */
  const focusNext = useRef<string | null>(null);
  function recovered(id = "") {
    if (again.current && document.activeElement === again.current) focusNext.current = id;
    setFailure(null);
  }
  useEffect(() => {
    if (focusNext.current === null || failure || busy) return;
    const switches = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role="switch"]') ?? []);
    (switches.find(item => item.dataset.calendar === focusNext.current) ?? switches[0] ?? empty.current)?.focus();
    focusNext.current = null;
  }, [failure, busy]);
  useEffect(() => {
    let live = true;
    void api<{ calendars: CalendarChoice[] }>(calendarPath + "/credentials", {
      method: "PUT", body: JSON.stringify({ connectedAt, list: true }),
    }).then(result => { if (live) { setItems(result.calendars); recovered(); } })
      .catch(() => { if (live) setFailure("list"); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [connectedAt, attempt]);

  async function toggle(item: CalendarChoice) {
    if (busy) return;
    setBusy(true);
    if (failure !== item) setFailure(null);
    try {
      const saved = await api<Pick<CalendarChoice, "id" | "allowed">>(calendarPath + "/credentials", {
        method: "PUT", body: JSON.stringify({ connectedAt, id: item.id, allowed: !item.allowed }),
      });
      setItems(rows => rows.map(row => row.id === saved.id ? { ...row, allowed: saved.allowed } : row));
      recovered(item.id);
    } catch {
      setFailure(item);
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    if (busy) return;
    if (failure && failure !== "list") return void toggle(failure);
    setBusy(true);
    reload(n => n + 1);
  }

  return <Parts items={{
    calendarActive: <p className="text-ink-secondary">{t("appConnections.calendarActive")}</p>,
    calendarStatus: failure ? <div className={actions}>
      <p role="alert" className={note}>{t("appConnections.unavailable")}</p>
      <button ref={again} type="button" className={secondary} aria-disabled={busy} onClick={retry}>{t("connectors.action.retry")}</button>
    </div> : !items.length && <p ref={empty} tabIndex={-1} role="status">{t(busy ? "myConnections.loading" : "appConnections.calendarEmpty")}</p>,
    calendarList: items.length > 0 && <div ref={list} aria-busy={busy}>
      {items.map(item => <label key={item.id} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-1.5">
        <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
        <Switch data-calendar={item.id} aria-label={item.name} checked={item.allowed} aria-disabled={busy} onClick={() => void toggle(item)} />
      </label>)}
    </div>,
  }} />;
}

export function AppConnections({ team, summary, back }: { team?: Team; summary?: boolean; back: () => void }) {
  const [page, setPage] = useState<Page>(summary ? "mine" : "add");
  const [calendar, setCalendar] = useState<Calendar>({ connected: false });
  const [groups, setGroups] = useState<Group[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const linked = groups.filter(group => group.linked);
  const any = calendar.connected || linked.length > 0;

  useEffect(() => {
    let live = true;
    void Promise.allSettled([api<Calendar>(calendarPath), team ? telegram(team, "status") : Promise.resolve({ groups: [] })]).then(([account, links]) => {
      if (!live) return;
      if (account.status === "fulfilled") setCalendar(account.value);
      if (links.status === "fulfilled") setGroups(links.value.groups);
      setError(account.status === "rejected" || links.status === "rejected");
      setBusy(false);
    });
    return () => { live = false; };
  }, [team?.id]);

  async function run(task: () => Promise<void>, next: Page) {
    setBusy(true);
    setError(false);
    try {
      await task();
      setPage(next);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  function changeGroup(action: "refresh" | "link" | "unlink", group?: Group) {
    if (!team) return;
    const next = action === "refresh" ? "telegram" : "mine";
    if (action === "refresh") setPage("telegram");
    void run(async () => setGroups((await telegram(team, action, group)).groups), next);
  }
  function changeCalendar(body?: string) {
    void run(async () => setCalendar(await api<Calendar>(body ? calendarPath + "/credentials" : calendarPath,
      body ? { method: "PUT", body } : { method: "DELETE" })), "mine");
  }
  const choose = (target?: Team) => <section className="mt-1">
    <h3 className="mb-3 text-[13px] text-ink-secondary">{target ? t("appConnections.team", { name: readableOr(target.name, t("settings.account.team")) }) : t("appConnections.personal")}</h3>
    <button disabled={busy} className={cn(card, "w-full text-left hover:bg-hover")} onClick={() => {
      setError(false);
      if (target ? linked.length : calendar.connected) setPage("mine");
      else if (target) changeGroup("refresh");
      else setPage("icloud");
    }}><AppName team={target} hint /></button>
  </section>;
  const adding = page === "add" || (page === "mine" && !any && !busy);
  return <div className="min-h-0 overflow-y-auto text-[14px] leading-5 text-ink [overflow-wrap:anywhere]" data-connections-page={page}>
    <button className="ml-3 mt-3 flex min-h-9 sm:mt-2 items-center gap-1 text-[13px] hover:underline sm:ml-6" onClick={back}>
      <ChevronLeft size={17} />{t("connectApps.title")}
    </button>
    <div key={page} className={cn("mx-auto flex w-full max-w-[628px] flex-col gap-4 px-4 pb-6 motion-safe:animate-card-fade-in", page === "icloud" || page === "telegram" ? "pt-5 sm:pt-4" : "pt-3 sm:pt-0")} aria-busy={busy}>
      {page === "icloud" ? <CalendarForm busy={busy} error={error} connect={changeCalendar} />
        : page === "telegram" && team ? <GroupPicker team={team} busy={busy} groups={groups} error={error} refresh={() => changeGroup("refresh")} link={group => changeGroup("link", group)} />
        : <>
          <h2 className={PLUGINS.title}>{t(adding ? "appConnections.add" : "appConnections.mine")}</h2>
          {error && <p role="alert" className={note}>{t("appConnections.unavailable")}</p>}
          {busy && !any && <p role="status">{t("myConnections.loading")}</p>}
          {adding ? <Parts items={{ icloud: choose(), telegram: team && choose(team) }} /> : <Parts items={{
            icloud: calendar.connected ? <section className={card}>
              <AppName active />
              <div className="border-t border-hairline pt-3 font-medium">{calendar.appleId}</div>
              <CalendarChoices key={calendar.connectedAt} connectedAt={calendar.connectedAt} />
              <div className={actions}><Parts items={{
                manage: <button className={secondary} onClick={() => void openExternalLink("https://account.apple.com/")}>{t("appConnections.manage")}</button>,
                disconnect: <button className={secondary} disabled={busy} onClick={() => changeCalendar()}>{t("engineConnect.disconnect")}</button>,
              }} /></div>
            </section> : null,
            telegram: team && linked.length ? linked.map(group => <section key={group.chatId} className={card}>
              <AppName team={team} active />
              <div className="border-t border-hairline pt-3 font-medium">{readableOr(group.title, t("settings.sidebarHidden.kind.group"))}</div>
              <Parts items={{ groupActive: <p className="text-ink-secondary">{t("appConnections.groupActive", { name: readableOr(team.name, t("settings.account.team")) })}</p> }} />
              <div className={actions}><Parts items={{
                change: <button className={secondary} disabled={busy} onClick={() => changeGroup("refresh")}>{t("appConnections.change")}</button>,
                unlink: <button className={secondary} disabled={busy} onClick={() => changeGroup("unlink", group)}>{t("task.removeLink")}</button>,
              }} /></div>
            </section>) : null,
          }} />}
        </>}
    </div>
  </div>;
}
