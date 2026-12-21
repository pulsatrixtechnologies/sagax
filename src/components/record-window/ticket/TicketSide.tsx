// A ticket's fields column, version A (D-20261127-008, M-20261127-119): the
// company card on top (the company, the contact and their phone, the site),
// then the named fields (Owner, Team, Location, Board, Type > Subtype > Item,
// Time with its billable share, Agreement), the dates small at the foot.
// Every value with a picker changes in place (RecordFieldSelect); a person or
// a record opens in the window by the arrow at the end of its row. It stays
// beside every tab (M-20261127-105).
//
// One grid of rows, the same at every width (M-20261129-032): the label at
// the left, the value at the right (the label over its value when the column
// is narrow); every value's words start on one edge, a picker fills its cell
// so the chevrons make one column, and the open arrows make the next one. The
// Type cascade is on one line when it fits, else its levels are stacked whole,
// each on its own line under the same edge.
//
// The fields are the console's: a field takes its slot by its `editKey` (or
// its `role`), never by its words; a field of no slot keeps its own label
// under the named ones, and an editable field the card holds no value for is
// still a choice to make. Nothing of the card is left out.
import { SETTINGS_CARD_SURFACE, TABLE_CELL_CONTROL } from "@/components/SettingsPrimitives";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Building2, ChevronRight } from "lucide-react";
import { FieldValue, useOpenRef, useRecordEdits } from "@/components/RecordCard";
import { RecordFieldSelect, type RecordFieldEdit } from "@/components/RecordFieldSelect";
import { RECORD_ICON_BUTTON, RecordAvatar } from "@/components/record-window/RecordBlocks";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { formatAbsolute, formatFull, formatLateness, formatRelative } from "@/lib/record-card-format";
import type { RecordCard as Card, RecordField, RecordRef } from "../../../../shared/record-cards";

/** The named slots, in their order (Type, Subtype and Item share one row). */
const SLOTS = ["owner", "team", "location", "board", "type", "time", "agreement"] as const;
type Slot = (typeof SLOTS)[number];
const TYPE_PARTS = ["type", "subtype", "item"] as const;

const LABEL: Record<Slot, string> = {
  owner: "recordWindow.side.owner",
  team: "recordWindow.side.team",
  location: "recordWindow.side.location",
  board: "recordWindow.side.board",
  type: "recordWindow.side.type",
  time: "recordWindow.side.time",
  agreement: "recordWindow.side.agreement",
};

const keyOf = (field: RecordField) => field.editKey ?? field.role;

// A value's words: on the 22px line of a 28px row, on the same edge as a resting picker.
const CELL = "block min-w-0 break-words pe-2 py-[3px]";
// A picker of the column: its hover ground is its cell, its words on the cell's text edge, a long value
// goes on under its own first line, and its chevron sits on that first line at the cell's end (filled)
// or right after the words (on the Type line).
const PICKER = cn(TABLE_CELL_CONTROL, "h-auto w-auto min-h-7 items-start border border-transparent bg-transparent py-1 hover:border-border focus-visible:border-border aria-expanded:border-border [&>span]:whitespace-normal [&>span]:break-words [&>span]:text-start [&>svg]:mt-0.5");
const PICKER_FILL = `${PICKER} w-full [&>span]:flex-1`;
// a value the record has reads in the ink (the picker greys what is not one of its loaded choices)
const PICKER_SET = "[&>span]:text-ink";
// a detail under a value (a phone): the quiet ink, on the value's edge
const DETAIL = "block min-w-0 pe-2 pb-[3px] text-[13px] leading-[18px] text-ink-secondary";
// a row of the column: the value, then the open arrow in the column after it
const ROW = "col-span-2 grid min-w-0 grid-cols-subgrid items-start";

/** The ticket's hours, from the time tab's totals when they are read, else the card's own field. */
export interface TicketHours {
  hours?: string;
  billable?: string;
  /** the billable share, 0 to 100 */
  share?: number;
}

/** The arrow at a row's end that opens the record the row names in the window; nothing when it cannot be opened. */
function OpenArrow({ recordRef, name, company = false }: { recordRef?: RecordRef; name: string; company?: boolean }) {
  const open = useOpenRef(recordRef);
  if (!recordRef || !open) return null;
  return (
    <button type="button" className={cn(RECORD_ICON_BUTTON, "ms-1")} aria-label={t("recordCard.open")} title={name} onClick={() => open(recordRef, name)}
      {...(company ? { "data-record-company-link": "" } : { "data-record-open-ref": "" })}>
      <ArrowUpRight size={16} aria-hidden="true" />
    </button>
  );
}

/** A picker filling its cell. */
function Picker({ edit, label, current, set }: { edit: RecordFieldEdit; label: string; current: string; set: boolean }) {
  return <RecordFieldSelect edit={edit} current={current} label={label} fill quiet triggerClass={cn(PICKER_FILL, set && PICKER_SET)} />;
}

/** One value of the column and its open arrow: a picker when the console takes the field, else its words. */
function Value({ field, slot, label, now, tz }: { field?: RecordField; slot: string; label: string; now: number; tz?: string }) {
  const edits = useRecordEdits();
  // a field changes by its own key; a slot the card has no field for, by the slot's
  const edit = field ? (field.editKey ? edits?.[field.editKey] : undefined) : edits?.[slot];
  if (edit) {
    return (
      <>
        <Picker edit={edit} label={label} current={field?.value ?? t("recordCard.edit.notSet")} set={Boolean(field)} />
        {field?.ref && <OpenArrow recordRef={field.ref} name={field.value} />}
      </>
    );
  }
  if (!field) return null;
  // a record or a person the field names: its words, the arrow opens it
  if ((field.type === "ref" || field.type === "person") && field.ref) {
    return (
      <>
        <span className="min-w-0">
          <span dir="auto" className={CELL}>{field.value}</span>
          {field.detail && <span dir="ltr" className={cn(DETAIL, "[unicode-bidi:isolate]")}>{field.detail}</span>}
        </span>
        <OpenArrow recordRef={field.ref} name={field.value} />
      </>
    );
  }
  return <span className={CELL}><FieldValue field={field} label={label} now={now} lang={activeLocale()} tz={tz} /></span>;
}

/** A person: their picker when the console takes the field, else their name; their detail (a phone) under it, the arrow opens them. */
function Person({ role, person, edit, label }: { role: string; person?: NonNullable<Card["people"]>[number]; edit?: RecordFieldEdit; label: string }) {
  return (
    <>
      <span className="min-w-0" data-record-person={role}>
        {edit
          ? <Picker edit={edit} label={label} current={person?.name ?? t("recordCard.edit.notSet")} set={Boolean(person)} />
          : <span dir="auto" className={CELL}>{person?.name}</span>}
        {person?.detail && <span dir="ltr" className={cn(DETAIL, "[unicode-bidi:isolate]")}>{person.detail}</span>}
      </span>
      {person?.ref && <OpenArrow recordRef={person.ref} name={person.name} />}
    </>
  );
}

// the Type line and its measure share these, so the measure is the line's
const LINE = "flex min-w-0 flex-nowrap items-start gap-x-0.5";
const SEPARATOR = "mt-[7px] size-3.5 shrink-0 text-ink-secondary rtl:-scale-x-100";

/** Type > Subtype > Item: one line when the whole cascade fits, else each level whole on its own line (M-20261129-032). */
function TypeCascade({ parts, now, tz }: { parts: Array<{ part: string; field?: RecordField; edit?: RecordFieldEdit }>; now: number; tz?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [oneLine, setOneLine] = useState(false);
  useLayoutEffect(() => {
    const el = box.current, line = ruler.current;
    if (!el || !line) return;
    // the cascade on one line is as wide as its measure (a pixel spared for rounding); no layout (a test renderer) stacks it
    const measure = () => {
      const room = el.getBoundingClientRect().width;
      const next = room > 0 && line.getBoundingClientRect().width <= room - 1;
      setOneLine((current) => (current === next ? current : next));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    observer?.observe(line);
    return () => observer?.disconnect();
  }, []);
  const words = (field?: RecordField) => field?.value ?? t("recordCard.edit.notSet");
  return (
    <span ref={box} className={cn("relative min-w-0", oneLine ? LINE : "flex flex-col gap-y-0.5")} data-record-type-line="" data-record-type-stacked={oneLine ? undefined : ""}>
      {parts.map(({ part, field, edit }, index) => {
        const label = t(`recordCard.edit.${part}` as "recordCard.edit.type");
        return (
          <span key={part} className={cn("flex min-w-0 items-start", oneLine ? "gap-x-0.5" : "w-full")} data-record-type-part={part} data-record-field-row="">
            {oneLine && index > 0 && <ChevronRight aria-hidden="true" className={SEPARATOR} />}
            {edit
              ? <RecordFieldSelect edit={edit} current={words(field)} label={label} fill={!oneLine} quiet triggerClass={cn(oneLine ? PICKER : PICKER_FILL, field && PICKER_SET)} />
              : field && <span className={CELL}><FieldValue field={field} label={label} now={now} lang={activeLocale()} tz={tz} /></span>}
          </span>
        );
      })}
      {/* the measure: the cascade's words on one line, drawn as the line draws them, never seen */}
      <span aria-hidden="true" className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
        <span ref={ruler} className={cn(LINE, "w-max text-[14px] leading-[22px]")}>
          {parts.map(({ part, field, edit }, index) => (
            <span key={part} className="flex items-start gap-x-0.5">
              {index > 0 && <span className={SEPARATOR} />}
              <span className="flex items-start gap-1 whitespace-nowrap px-2">{words(field)}{edit && <span className="w-[13px]" />}</span>
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}

export function TicketSide({ card, hours, now }: { card: Card; hours?: TicketHours; now: number }) {
  const edits = useRecordEdits();
  const lang = activeLocale();
  const tz = card.tz;
  const fields = card.fields ?? [];
  const bySlot = new Map<string, RecordField>();
  for (const field of fields) { const key = keyOf(field); if (key && !bySlot.has(key)) bySlot.set(key, field); }
  const hoursField = fields.find((field) => field.role === "hours" || field.editKey === "hours" || field.type === "duration");
  const site = bySlot.get("site");
  const people = card.people ?? [];
  const owner = people.find((person) => person.role === "owner");
  const contact = people.find((person) => person.role === "contact");
  const others = people.filter((person) => person !== owner && person !== contact);
  const used = new Set<RecordField>([...(site ? [site] : []), ...(hoursField ? [hoursField] : [])]);
  const rows: Array<{ key: string; label: string; value: ReactNode }> = [];
  for (const slot of SLOTS) {
    const label = t(LABEL[slot] as "recordWindow.side.owner");
    if (slot === "owner") {
      if (owner || edits?.owner) rows.push({ key: slot, label, value: <Person role="owner" person={owner} edit={edits?.owner} label={label} /> });
      continue;
    }
    if (slot === "type") {
      // a level changes by its field's own key, or by its slot's when the card has no field for it
      const parts = TYPE_PARTS.map((part) => ({ part, field: bySlot.get(part) }))
        .filter(({ part, field }) => field || edits?.[part])
        .map(({ part, field }) => ({ part, field, edit: field ? (field.editKey ? edits?.[field.editKey] : undefined) : edits?.[part] }));
      if (!parts.length) continue;
      parts.forEach(({ field }) => { if (field) used.add(field); });
      rows.push({ key: slot, label, value: <TypeCascade parts={parts} now={now} tz={tz} /> });
      continue;
    }
    if (slot === "time") {
      const text = hours?.hours ?? hoursField?.value;
      if (!text) continue;
      rows.push({
        key: slot, label, value: (
          <span className={cn(CELL, "flex flex-wrap items-center gap-x-2.5 gap-y-1")} data-record-hours="">
            <span className="tabular-nums">{text}</span>
            {hours?.share !== undefined && (
              <span role="progressbar" aria-label={t("recordWindow.side.billableShare")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hours.share)} className="h-1 w-14 overflow-hidden rounded-full bg-hover">
                <span className="block h-full rounded-full bg-success" style={{ width: `${Math.max(0, Math.min(100, hours.share))}%` }} />
              </span>
            )}
            {hours?.billable && <span className="text-[13px] leading-[18px] text-ink-secondary">{t("recordWindow.side.billable", { hours: hours.billable })}</span>}
          </span>
        ),
      });
      continue;
    }
    const field = bySlot.get(slot);
    if (!field && !edits?.[slot]) continue;
    if (field) used.add(field);
    rows.push({ key: slot, label, value: <Value field={field} slot={slot} label={label} now={now} tz={tz} /> });
  }
  // a field of no slot keeps its own label; an editable one with no value is still a choice
  for (const field of fields) {
    if (used.has(field) || (keyOf(field) && (SLOTS as readonly string[]).includes(keyOf(field)!)) || (keyOf(field) && (TYPE_PARTS as readonly string[]).includes(keyOf(field)!))) continue;
    rows.push({ key: `field-${rows.length}`, label: field.label, value: <Value field={field} slot={keyOf(field) ?? ""} label={field.label} now={now} tz={tz} /> });
  }
  for (const person of others) rows.push({ key: `person-${person.role}`, label: person.label ?? person.role, value: <Person role={person.role} person={person} edit={edits?.[person.role]} label={person.label ?? person.role} /> });
  const placed = new Set<string>(["status", "priority", "owner", "contact", "site", ...SLOTS, ...TYPE_PARTS, ...fields.map(keyOf).filter((key): key is string => Boolean(key)), ...others.map((person) => person.role)]);
  for (const [key, edit] of Object.entries(edits ?? {})) {
    if (placed.has(key)) continue;
    const label = t(`recordCard.edit.${key}` as "recordCard.edit.board");
    rows.push({ key: `edit-${key}`, label, value: <Picker edit={edit} label={label} current={t("recordCard.edit.notSet")} set={false} /> });
  }
  const dates = card.dates ?? {};
  const when = (iso: string, mode: "relative" | "absolute") => <time dateTime={iso} title={formatFull(iso, lang, tz)}>{mode === "relative" ? formatRelative(iso, now, lang, tz) : formatAbsolute(iso, now, lang, tz)}</time>;
  const late = dates.due && card.state?.tone !== "done" && !dates.closed ? formatLateness(dates.due, now, lang, tz) : null;
  const dateParts: ReactNode[] = [
    ...(dates.opened ? [<span key="opened">{t("recordWindow.side.opened")} {when(dates.opened, "relative")}</span>] : []),
    ...(dates.updated ? [<span key="updated">{t("recordWindow.side.updated")} {when(dates.updated, "relative")}</span>] : []),
    ...(dates.due ? [<span key="due" className={late ? "text-danger" : undefined}>{t("recordWindow.side.due")} {when(dates.due, "absolute")}{late ? ` (${t("recordCard.late", { duration: late })})` : ""}</span>] : []),
    ...(dates.closed ? [<span key="closed">{t("recordWindow.side.closed")} {when(dates.closed, "absolute")}</span>] : []),
  ];
  const showCompany = Boolean(card.company || contact || site || edits?.contact || edits?.site);
  const siteLabel = t("recordWindow.side.site");
  return (
    <div className="@container flex min-w-0 flex-col gap-3 p-4" data-record-pane="left" data-record-ticket-side="">
      {showCompany && (
        <section className={`${SETTINGS_CARD_SURFACE} min-w-0 flex-row items-start gap-3 p-3`} data-record-company-card="" aria-label={t("recordCard.company")}>
          {/* the mark gives its room to the words when the column is narrow */}
          <span className="hidden @min-[18rem]:contents">
            {card.company ? <RecordAvatar name={card.company.name} size="lg" square /> : <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-hover text-ink-secondary"><Building2 size={18} /></span>}
          </span>
          {/* the name, the contact and the site: one edge for their words, one column for their arrows */}
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-y-0.5 text-[14px] leading-[22px]">
            {card.company && (
              <div className={ROW}>
                <span dir="auto" className={cn(CELL, "text-[15px] font-medium")} data-record-company="">{card.company.name}</span>
                <OpenArrow recordRef={card.company.ref} name={card.company.name} company />
              </div>
            )}
            {(contact || edits?.contact) && <div className={ROW} data-record-field-row=""><Person role="contact" person={contact} edit={edits?.contact} label={t("recordCard.edit.contact")} /></div>}
            {(site || edits?.site) && <div className={ROW} data-record-site="" data-record-field-row=""><Value field={site} slot="site" label={site?.label ?? siteLabel} now={now} tz={tz} /></div>}
          </div>
        </section>
      )}
      {(rows.length > 0 || dateParts.length > 0) && (
        <section className={`${SETTINGS_CARD_SURFACE} min-w-0 gap-3 p-3`} data-record-fields="">
          {rows.length > 0 && (
            // the label beside its value from 18rem of column, over it below
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-y-1.5 text-[14px] leading-[22px] @min-[18rem]:grid-cols-[minmax(5.5rem,auto)_minmax(0,1fr)_auto]" data-record-facts="">
              {rows.map((row) => (
                <div key={row.key} className="col-span-full grid min-w-0 grid-cols-subgrid items-start border-b border-[var(--settings-card-line)] pb-1.5 last:border-b-0 last:pb-0" data-record-row={row.key}>
                  <dt className="col-span-full break-words pe-2 text-[13px] leading-[18px] text-ink-secondary @min-[18rem]:col-span-1 @min-[18rem]:max-w-[10rem] @min-[18rem]:py-[3px] @min-[18rem]:ps-0 @min-[18rem]:pe-4 @min-[18rem]:leading-[22px]">{row.label}</dt>
                  <dd className={ROW}>{row.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {dateParts.length > 0 && (
            <p className="flex flex-wrap gap-x-1.5 border-t border-[var(--settings-card-line)] pt-2.5 text-[12px] leading-4 text-ink-secondary" data-record-dates="">
              {dateParts.map((part, index) => <span key={index} className="inline-flex gap-x-1.5">{index > 0 && <span aria-hidden="true">·</span>}{part}</span>)}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
