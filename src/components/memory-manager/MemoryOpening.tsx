import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, BadgeCheck, BookOpen, Brain, Building2, CircleCheck, FileText, Flag, Folder, Map as MapIcon,
  MessageCircle, Notebook, Tags, User, Users, type LucideIcon,
} from "lucide-react";

import { readableOr } from "../../../shared/human-id";
import { activeLocale, t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { BotAvatar } from "../Avatar";
import { PageEmpty, PageMenu, PageMenuItem, PageSearch, useDismissMenus } from "../content-page";
import { useProfileInnerBack } from "../my-profile/ProfileViewFrame";
import { CardRow, PROFILE_CARD_BOX, ProfileCard, ProfileCardLink } from "../profile-card";
import { RecordAvatar } from "../record-window/RecordBlocks";
import { RecordTiles } from "../record-window/RecordTiles";
import { StatePill } from "../record-window/plugins/PluginParts";
import type { MemoryView } from "./memory-manager-scope";
import { MEMORY_QUIET_BUTTON } from "./MemoryProfileRow";
import { useMemorySwitcherShortcut } from "./useMemoryManagerState";
import { useMemoryRecords, type BotNote, type ListKind, type MemoryRecord, type MemorySource } from "./useMemoryRecords";

const kinds = {
  company: [Building2, "cw.companies"],
  person: [Users, "people.title"],
  project: [Folder, "memoryManager.records.project"],
  decision: [BadgeCheck, "memoryManager.records.decision"],
  promise: [Flag, "memoryManager.records.promise"],
  document: [FileText, "botPanel.files.filter.document"],
  notes: [Brain, "memoryManager.records.notes"],
  group: [Users, "backup.groups"],
  me: [User, "memoryManager.records.me"],
} as const;
const views = {
  notes: [Notebook, "memoryManager.viewNotes"],
  map: [MapIcon, "memoryManager.viewMap"],
  tags: [Tags, "memoryManager.viewTags"],
  quality: [CircleCheck, "memoryManager.viewQuality"],
} as const;
const sourceNames = new Map<string, [LucideIcon, Parameters<typeof t>[0]]>([
  ["about-me", [User, "memoryManager.records.about"]],
  ["sagax-chat", [MessageCircle, "chat.gotoGroup.menu"]],
  ["sagax-library", [BookOpen, "botPanel.tab.library"]],
  ["sagax-notes", [Brain, "memoryManager.viewNotes"]],
  ["console", [Building2, "memoryManager.records.console"]],
  ["you", [User, "memoryManager.authorYou"]],
]);

function Sources({ sources }: { sources: MemorySource[] }) {
  return (
    <section className={`${PROFILE_CARD_BOX} space-y-3 p-4`} data-memory-record-sources="">
      <h2 className="text-[14px] font-semibold">{t("memoryManager.records.sources")}</h2>
      {!sources.length && <p className="text-[13px] text-ink-secondary">{t("memoryManager.emptySources")}</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))] gap-3">
        {sources.map(({ id, records, lastRead }) => {
          const [Icon, key] = sourceNames.get(id) ?? [BookOpen, null];
          return (
            <div key={id} className="flex min-w-0 items-start gap-2">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-success"><Icon size={17} /></span>
              <div className="flex min-w-0 flex-col items-start gap-0.5 text-[12px] text-ink-secondary">
                <span className="[overflow-wrap:anywhere] text-[14px] font-medium text-ink">{key ? t(key) : readableOr(id, t("memoryManager.note.propSource"))}</span>
                <span>{records === 1 ? t("memoryManager.records.one") : t("memoryManager.records.count", { count: records })}</span>
                <StatePill tone="done" label={t("settings.toolAccess.state.active")} />
                {lastRead && <span className="text-balance">{t("memoryManager.records.last", { date: lastRead.replaceAll("-", "\u2011") })}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function BotPreview({ notes }: { notes: BotNote[] }) {
  const bots = useStoreSelector((state) => state.bots);
  const totals = new Map<string, { name: string; count: number }>();
  for (const note of notes) {
    const entry = totals.get(note.botId) ?? { name: readableOr(note.botName, t("room.fallbackBot")), count: 0 };
    entry.count++;
    totals.set(note.botId, entry);
  }
  return (
    <span className="flex w-full flex-wrap gap-3">
      {[...totals].sort((a, b) => b[1].count - a[1].count).slice(0, 5).map(([id, { name, count }]) => {
        const bot = bots.find((item) => item.id === id);
        return (
          <span key={id} className="flex min-w-0 items-center gap-1.5">
            {bot ? <BotAvatar bot={bot} size={28} /> : <RecordAvatar name={name} />}
            <span className="min-w-0 truncate text-[14px]">{name}<span className="block text-[12px] text-ink-secondary">{count}</span></span>
          </span>
        );
      })}
    </span>
  );
}

function titleOf(record: MemoryRecord) {
  return record.kind === "me" ? t("memoryManager.records.me") : readableOr(record.title, t("memoryManager.collections.untitled"));
}

function RecordList({ records, notes, kind }: { records: MemoryRecord[]; notes: BotNote[]; kind?: ListKind }) {
  const dispatch = useStoreDispatch();
  if (!records.length && !notes.length) {
    return <PageEmpty title={kind ? t(kinds[kind][1]) : undefined}>{kind ? t("memoryManager.records.none") : t("chat.find.noResults")}</PageEmpty>;
  }
  return (
    <ProfileCard title={kind ? t(kinds[kind][1]) : t("connectApps.search.resultsAria")} groupId="memory-records">
      {records.map((record) => {
        const [Icon, key] = kinds[record.kind];
        const detail = record.facts?.[0]?.text ?? record.description;
        return <CardRow key={record.id} rowId={record.id} icon={<Icon />}
          label={<span className="text-[14px] font-medium [overflow-wrap:anywhere]">{titleOf(record)}</span>}
          state={detail ? <span className="line-clamp-2 [overflow-wrap:anywhere]">{readableOr(detail, t(key))}</span> : undefined}
          meta={!kind && t(key)}
          onOpen={() => dispatch({ type: "openMemoryRecord", id: record.id })} />;
      })}
      {notes.map((note) => {
        const id = `bot:${note.botId}|${note.path}`;
        return <CardRow key={id} rowId={id} icon={<Notebook />} label={readableOr(note.title, t("memoryManager.viewNotes"))}
          state={<span className="line-clamp-2 [overflow-wrap:anywhere]">{readableOr(note.botName, t("room.fallbackBot"))}{note.line && " · " + readableOr(note.line, "")}</span>}
          onOpen={() => dispatch({ type: "showProfile", view: "memory-note", noteId: id })} />;
      })}
    </ProfileCard>
  );
}

export function MemoryOpening({ onView }: { onView: (view: MemoryView, switcher?: boolean) => void }) {
  const dispatch = useStoreDispatch();
  useMemorySwitcherShortcut(() => onView("notes", true));
  const [text, setText] = useState("");
  const [kind, setKind] = useState<ListKind>();
  const query = text.trim();
  const { overview, copying: announced, counts: known, snapshot, results, failed, retry } = useMemoryRecords(query);
  const copying = overview?.migration.state === "running";
  const focus = useStoreSelector((state) => state.profileView.focusSearch);
  const menu = useRef<HTMLDetailsElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useDismissMenus([menu]);
  useEffect(() => {
    if (focus) root.current?.querySelector<HTMLInputElement>("[data-memory-search]")?.focus();
  }, [focus]);
  const back = () => {
    if (text) setText("");
    else if (kind) setKind(undefined);
    else return false;
    return true;
  };
  useProfileInnerBack(back);
  const locale = activeLocale();
  const grouped = useMemo(() => {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    const groups = new Map<ListKind, MemoryRecord[]>();
    for (const row of snapshot?.records ?? []) {
      const group = groups.get(row.kind) ?? [];
      group.push(row);
      groups.set(row.kind, group);
    }
    for (const rows of groups.values()) rows.sort((a, b) => collator.compare(a.title, b.title));
    const notes = [...(snapshot?.notes ?? [])].sort((a, b) => collator.compare(a.title, b.title));
    return { groups, notes };
  }, [snapshot, locale]);

  function content() {
    if (failed) return <PageEmpty action={<button type="button" className={MEMORY_QUIET_BUTTON} onClick={retry}>{t("chat.retry")}</button>}>{t("memoryManager.records.error")}</PageEmpty>;
    if (query.length === 1) return <PageEmpty>{t("memoryManager.records.short")}</PageEmpty>;
    if ((kind && !snapshot && !query) || (query && !results)) return <p role="status" className="text-[14px] text-ink-secondary">{t("memoryManager.loading")}</p>;
    if (results) return <RecordList records={results.hits} notes={results.notes} />;
    if (kind) return <RecordList kind={kind} records={grouped.groups.get(kind) ?? []} notes={kind === "notes" ? grouped.notes : []} />;
    const counts = new Map(known?.map((entry) => [entry.kind, entry.count]));
    const tiles = (Object.keys(kinds) as ListKind[]).flatMap((id) => {
      if (id === "me" || (id === "group" && !counts.get(id))) return [];
      const [Icon, label] = kinds[id];
      const preview = id === "notes" ? <BotPreview notes={grouped.notes} /> : (grouped.groups.get(id) ?? []).slice(0, 2).map((row) => (
        <span key={row.id} className="flex w-full min-w-0 items-center gap-2 text-[14px] [&_svg]:shrink-0 [&_[data-record-avatar]]:size-5 [&_[data-record-avatar]]:text-[10px]">
          {id === "company" || id === "person" ? <RecordAvatar name={titleOf(row)} square={id === "company"} /> : <Icon size={14} className="text-ink-secondary" />}
          <span className="truncate">{titleOf(row)}</span>
        </span>
      ));
      return [{ id, label: t(label), value: known ? counts.get(id) ?? 0 : "...", icon: <Icon size={16} />, wide: id === "notes", preview }];
    });
    return (
      <>
        {overview && !copying && !overview.me && !overview.kinds.some((item) => item.count) && <PageEmpty>{t("memoryManager.records.empty")}</PageEmpty>}
        <RecordTiles tiles={tiles} label={t("memoryManager.title")} onSelect={setKind} />
        {overview?.me && <div><ProfileCardLink onClick={() => dispatch({ type: "openMemoryRecord", id: overview.me!.id })}>{t("memoryManager.records.me")}</ProfileCardLink></div>}
        {snapshot && (!copying || snapshot.sources.length > 0) && <Sources sources={snapshot.sources} />}
      </>
    );
  }

  return (
    <div ref={root} data-memory-manager-page="" data-memory-profile="home" className="@container flex min-w-0 flex-col gap-4 pt-6">
      <div className="flex items-center gap-2">
        <h1 className="text-[24px] font-medium">{t("memoryManager.title")}</h1>
        <PageMenu name="memory-views" menuRef={menu} label={t("memoryManager.more")}>
          {(Object.keys(views) as MemoryView[]).map((view) => {
            const [Icon, key] = views[view];
            return <PageMenuItem key={view} icon={Icon} data-memory-open-view={view} onClick={() => onView(view)}>{t(key)}</PageMenuItem>;
          })}
        </PageMenu>
      </div>
      <div className="flex [&>label]:h-12 [&>label]:max-w-none">
        <PageSearch data-memory-search="" value={text} onChange={setText} label={t("memoryManager.records.search")} placeholder={t("memoryManager.records.search")} />
      </div>
      {(text || kind) && <button type="button" className={`${MEMORY_QUIET_BUTTON} self-start`} onClick={back}><ArrowLeft size={14} />{text ? t("memoryManager.clearSearch") : t("memoryManager.records.home")}</button>}
      {announced && overview && <p role="status" className="text-[14px] text-ink-secondary">
        {t("memoryManager.records.copying", { records: overview.total === 1 ? t("memoryManager.records.one") : t("memoryManager.records.count", { count: overview.total }) })}
      </p>}
      {content()}
    </div>
  );
}
