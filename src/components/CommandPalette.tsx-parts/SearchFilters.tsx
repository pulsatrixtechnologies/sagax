import { activeLocale, t } from "@/lib/i18n";
import type { PaletteItem, PaletteSection } from "@/lib/palette-commands";
import { plainPreviewText } from "@/lib/plain-preview";
import { scheduleLabelCompact } from "@/lib/schedule-label";
import type { Routine } from "@/lib/routines";
import type { SearchHit } from "@/lib/search-hit";
import type { Bot, Group } from "@/state/store";

const filters = {
  all: "connectApps.filter.all",
  messages: "palette.group.messages",
  bots: "palette.group.bots",
  groups: "sidebar.section.channels",
  files: "backup.files",
  routines: "routines.title",
} as const;
export type Filter = keyof typeof filters;

export function SearchFilters({ bottom, value, onChange }: { bottom: boolean; value: Filter; onChange: (filter: Filter) => void }) {
  return <div style={{ order: bottom ? 1 : undefined }} className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2">
    {(Object.keys(filters) as Filter[]).map(key => (
      <button key={key} type="button" data-search-filter={key} aria-pressed={value === key}
        onClick={() => onChange(key)}
        className="h-[34px] shrink-0 rounded-full bg-raised-hover px-3 text-[13px] font-medium text-ink aria-pressed:bg-ink aria-pressed:text-card focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
        {t(filters[key])}
      </button>
    ))}
  </div>;
}

export function messageTitle(hit: SearchHit, role?: string) {
  if (hit.from && (hit.groupId || hit.from !== hit.name)) {
    return t("palette.message.group", { sender: hit.from, name: hit.name });
  }
  if (hit.role !== "user") return t("palette.message.received", { name: hit.name });
  return t("palette.message.sent", { name: role ? `${hit.name} · ${role}` : hit.name });
}

export function SearchPreview({ hit }: { hit: SearchHit }) {
  const preview = plainPreviewText(hit.snippet);
  const match = hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength);
  const start = preview.toLowerCase().indexOf(match.toLowerCase());
  if (!match || start < 0) return preview;
  // Only the context may shrink. Clip the prefix from the left while keeping
  // its text direction, and wrap a match wider than the entire column.
  // A trailing regular space would move to the far left in the RTL box.
  const prefix = preview.slice(0, start).replace(/ $/, "\u00a0");
  return (
    <span className="flex items-center">
      <span dir="rtl" className="truncate"><bdi>{prefix}</bdi></span>
      <mark className="max-w-full shrink-0 rounded-sm bg-accent/25 whitespace-normal text-ink [overflow-wrap:anywhere]">
        {preview.slice(start, start + match.length)}
      </mark>
      <span className="overflow-hidden text-ellipsis whitespace-pre">{preview.slice(start + match.length)}</span>
    </span>
  );
}

export function SearchDate({ at }: { at?: number }) {
  if (!at) return null;
  const date = new Date(at);
  return <time className="shrink-0 text-[12px] text-ink-secondary" dateTime={date.toISOString()}>
    {date.toLocaleDateString(activeLocale(), { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}
  </time>;
}

// Attachments already in the visible conversations open at their source message.
function attachments(owner: Bot | Group, query: string): PaletteItem[] {
  return owner.messages.flatMap(message => (message.attachments ?? []).flatMap((file, index): PaletteItem[] => {
    const name = "name" in file && file.name;
    if (!name || !name.toLowerCase().includes(query)) return [];
    return [{
      id: `file:${owner.id}:${message.id}:${index}`, group: "artifacts", label: name, detail: owner.name, words: [],
      action: { kind: "message", hit: {
        ...("memberIds" in owner ? { groupId: owner.id } : { botId: owner.id }),
        name: owner.name, threadId: owner.threadId, messageId: message.id, role: message.role, kind: message.kind,
        at: message.at, snippet: name, matchStart: name.toLowerCase().indexOf(query), matchLength: query.length, onActivePath: true,
      } },
    }];
  }));
}

export function filteredSections(sections: PaletteSection[], filter: Filter, query: string, bots: Bot[], groups: Group[], routines: Routine[]): PaletteSection[] {
  if (filter === "all") {
    if (!query) return sections;
    const extra = (["files", "routines"] as const).flatMap(kind => filteredSections([], kind, query, bots, groups, routines));
    return [...sections, ...extra];
  }
  if (filter === "messages") return sections.filter(section => section.group === "messages");
  const items = sections.flatMap(section => section.items);
  const results = items.filter(({ action }) => {
    if (filter === "bots") return action.kind === "bot";
    if (filter === "groups") return action.kind === "room" && !action.group.dm && !action.group.peopleDm;
    if (filter === "files") return action.kind === "artifact";
    return false;
  });
  if (filter === "files") {
    for (const owner of [...bots.filter(bot => !bot.hidden), ...groups]) results.push(...attachments(owner, query));
  }
  if (filter === "routines") {
    for (const routine of routines) {
      const bot = bots.find(candidate => candidate.id === routine.botId)?.name ?? routine.bot?.name ?? t("routines.unavailableBot");
      const detail = [scheduleLabelCompact(routine.schedule), bot].join(" · ");
      if (!`${routine.name} ${detail} ${plainPreviewText(routine.prompt)}`.toLowerCase().includes(query)) continue;
      results.push({ id: `routine:${routine.id}`, group: "navigation", label: routine.name, detail, words: [],
        action: { kind: "routines", routineId: routine.id, botId: routine.botId, at: routine.updatedAt } });
    }
  }
  return results.length ? [{ group: results[0]!.group, label: t(filters[filter]), items: results }] : [];
}
