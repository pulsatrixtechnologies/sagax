import { cn } from "@/lib/cn";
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
  // no scroll bar: it is placed on the screen and would stay behind when the results resize the palette
  return <div data-native-scrollbar="" style={{ order: bottom ? 1 : undefined }} className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2">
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
  // a person's words stay as typed, as in their bubble (#11262)
  const preview = hit.role === "user" || hit.role === "outside" ? hit.snippet : plainPreviewText(hit.snippet);
  const match = hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength);
  // found in an address the words hide: nothing to mark, the row still cuts around the place
  const start = match ? preview.toLowerCase().indexOf(match.toLowerCase()) : preview === hit.snippet ? hit.matchStart : 0;
  if (start < 0 || (!match && start === 0)) return preview;
  const end = start + match.length;
  return <FittedMatch prefix={preview.slice(0, start)} match={preview.slice(start, end)} suffix={preview.slice(end)} />;
}

// The match keeps its width; the two sides share the rest, a short one taking
// only what it needs. Layout alone cuts, so nothing is measured however many
// results there are, and a screen reader gets the whole text.
function FittedMatch({ prefix, match, suffix }: { prefix: string; match: string; suffix: string }) {
  return (
    <span data-search-preview="" className="@container relative block">
      <span className="sr-only">{prefix + match + suffix}</span>
      <span aria-hidden="true" className="grid grid-cols-[minmax(0,max-content)_auto_minmax(0,max-content)] items-baseline justify-start whitespace-pre">
        {/* right to left, so the cut falls at the start; a plain space would move there too */}
        <PreviewSide rtl text={prefix.replace(/\s+$/, "\u00a0")} />
        <span className="w-max max-w-[100cqi] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {match && <mark className="rounded-sm bg-accent/25 text-ink">{match}</mark>}
        </span>
        <PreviewSide text={suffix} />
      </span>
    </span>
  );
}

// letters that turn a run around on their own (Hebrew, Arabic)
const RTL_LETTERS = /[\u0591-\u07FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

function PreviewSide({ text, rtl }: { text: string; rtl?: boolean }) {
  // no room for an ellipsis: a long side leaves rather than show half a letter.
  // The start side is an rtl line so the cut falls at its start. WebKit carries
  // a trailing space out of an isolate to that cut edge, leaving the browser
  // ellipsis a gap from the first letter, so plain latin text is not isolated:
  // a left-to-right mark pins its last space beside the last letter in both
  // engines. Text with RTL letters keeps the isolate, which is what keeps its
  // cut at the start whatever the script. The same mark leads a side that opens
  // on punctuation (the snippet's own "\u2026"), which would else go to the far end.
  const plain = rtl && !RTL_LETTERS.test(text);
  return <span dir={rtl ? "rtl" : undefined} className={cn("overflow-hidden text-ellipsis", text.length > 6 && "max-w-[calc((100%-1.5em)*999)]")}>
    {rtl ? (plain ? <>{/^[^\p{L}\p{N}]/u.test(text) && "\u200E"}{text}{"\u200E"}</> : <bdi dir="ltr">{text}</bdi>) : text}
  </span>;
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
