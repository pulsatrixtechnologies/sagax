import { Building2, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Facts, Lines, Notes, PersonLine, RecordRefChip, useOpenRef, useRecordOverflowChips } from "@/components/RecordCard";
import { RecordMarkdown } from "@/components/RecordMarkdown";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { formatAbsolute, formatFull } from "@/lib/record-card-format";
import type { RecordCard } from "../../../../shared/record-cards";
import { RecordPod, RecordSectionStatus } from "../RecordBlocks";
import { FactList, ShareValue, StatePill } from "../plugins/PluginParts";
import type { SectionState } from "../useDetailSections";
import type { ProjectDetail } from "./project-detail";
import { projectTree, type PhaseNode, type ProjectBooking, type ProjectBudget, type ProjectTicket } from "./project-model";

const IDLE = { loading: true, error: "" };
const MODEST = "text-[13px] leading-[18px] text-popover-ink-secondary";

function Name({ children, className }: { children: string; className?: string }) {
  return <span dir="auto" className={cn("block min-w-0 truncate", className)} title={children}>{children}</span>;
}

function More({ count, truncated }: { count: number; truncated?: boolean }) {
  return count > 0 || truncated
    ? <p className={MODEST}>{count > 0 ? t("recordWindow.project.more", { count }) : t("recordWindow.project.truncated")}</p>
    : null;
}

function SectionStatus({ state, hasRows }: { state?: SectionState<unknown>; hasRows?: boolean }) {
  return !hasRows || state?.error ? <RecordSectionStatus state={state ?? IDLE} /> : null;
}

function personLabel(person: NonNullable<RecordCard["people"]>[number]): string {
  return person.label || (person.role === "owner" ? t("recordCard.edit.owner") : person.role === "contact" ? t("recordCard.edit.contact") : person.role);
}

function Details({ card, budget, now }: { card: RecordCard; budget?: ProjectBudget; now: number }) {
  const lang = activeLocale();
  const chipRows = useRecordOverflowChips();
  const people = card.people ?? [];
  const owner = people.find((person) => person.role === "owner");
  const others = people.filter((person) => person !== owner);
  const company = card.company;
  const companyOpen = useOpenRef(company?.ref);
  const boardLabel = t("recordCard.edit.board");
  const boardField = card.fields?.find((field) => field.label === boardLabel);
  const lead = [
    ...(company ? [{
      key: "company",
      label: t("recordCard.company"),
      value: <span className="flex min-w-0 items-start gap-2" data-record-company>
        <span aria-hidden="true" className="flex h-[22px] shrink-0 items-center text-popover-ink-secondary"><Building2 size={16} /></span>
        {company.ref && companyOpen
          ? <RecordRefChip name={company.name} refTo={company.ref} onOpen={companyOpen} />
          : <span dir="auto" className="min-w-0 break-words" title={company.name}>{company.name}</span>}
      </span>,
    }] : []),
    ...[...others, ...(owner ? [owner] : [])].map((person, index) => ({
      key: `person-${index}`,
      label: personLabel(person),
      value: <span className="flex min-w-0 items-start gap-2" data-record-person={person.role}>
        <PersonLine role={person.role} label={personLabel(person)} name={person.name} detail={person.detail} personRef={person.ref} labelled />
      </span>,
    })),
  ];
  const tail = budget?.board && budget.board !== boardField?.value
    ? [{ key: "board", label: boardLabel, value: <span dir="auto" className="break-words">{budget.board}</span> }]
    : [];
  return <RecordPod title={t("recordWindow.project.details")} bodyClassName="gap-3">
    <Facts card={card} now={now} lang={lang} lead={lead} tail={tail} chipRows={chipRows} />
    <Lines card={card} above pinned folded={false} />
  </RecordPod>;
}

function Budget({ state, budget }: { state?: SectionState<unknown>; budget?: ProjectBudget }) {
  const hasFigures = budget && Boolean(budget.hours.length || budget.money.length || budget.progress || budget.billing);
  return <RecordPod title={t("recordWindow.project.budget")} bodyClassName="gap-3" data-project-budget="">
    <SectionStatus state={state} hasRows={hasFigures} />
    {hasFigures && <>
      <FactList facts={budget.hours} />
      {budget.progress && <div className="space-y-1 [&_[role=progressbar]]:bg-popover-hover">
        <span className={MODEST}>{t("recordWindow.project.progress")}</span>
        <ShareValue label={t("recordWindow.project.progress")} value={budget.progress} share={budget.share} />
      </div>}
      {budget.billing && <FactList facts={[{ label: t("recordWindow.project.billing"), value: budget.billing }]} />}
      <FactList facts={budget.money} />
    </>}
  </RecordPod>;
}

function DateLabel({ value, now, tz, time = false }: { value: string; now: number; tz?: string; time?: boolean }) {
  const lang = activeLocale();
  return <time dateTime={value} title={formatFull(value, lang, tz)}>{formatAbsolute(value, now, lang, tz, { time, year: !time })}</time>;
}

function Ticket({ ticket, product }: { ticket: ProjectTicket; product: string }) {
  const ref = { product, kind: "project_ticket", id: ticket.id };
  const open = useOpenRef(ref);
  const assigned = ticket.assigned.join(", ");
  return <li className="min-w-0 space-y-2 border-t border-popover-hairline py-2" data-project-ticket="">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1">
        {open ? <RecordRefChip name={ticket.name} refTo={ref} onOpen={open} singleLine /> : <Name>{ticket.name}</Name>}
      </div>
      {ticket.status && <StatePill label={ticket.status} tone="open" />}
    </div>
    {assigned && <Name className={MODEST}>{assigned}</Name>}
    <FactList facts={ticket.hours} />
    {(ticket.tasks.length > 0 || ticket.tasksOmitted > 0) && <div className="space-y-1 ps-2">
      <h4 className={MODEST}>{t("recordWindow.project.tasks")}</h4>
      <ul className="space-y-1">
        {ticket.tasks.map((task) => <li key={task.id} className="flex min-w-0 items-center justify-between gap-2">
          <Name className={MODEST}>{task.name}</Name>
          <StatePill label={t(task.done ? "recordWindow.account.done" : "recordWindow.project.todo")} tone={task.done ? "done" : "open"} />
        </li>)}
      </ul>
      <More count={ticket.tasksOmitted} />
    </div>}
  </li>;
}

interface TreeProps {
  product: string;
  grouped: Map<string | undefined, ProjectTicket[]>;
  now: number;
  tz?: string;
}

function Phase({ node, ...tree }: TreeProps & { node: PhaseNode }) {
  const { phase, children } = node;
  const tickets = tree.grouped.get(phase.id) ?? [];
  return <li className="min-w-0">
    <details open className="group/phase min-w-0" data-project-phase="">
      <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 group-open/phase:rotate-90 rtl:-scale-x-100" />
        <Name className="flex-1 font-medium">{phase.name}</Name>
        {phase.status && <StatePill label={phase.status} tone="open" />}
      </summary>
      <div className="min-w-0 space-y-2 border-s border-popover-hairline ps-2 @min-[40rem]:ps-3">
        {(phase.start || phase.end) && <div className={cn("flex flex-wrap gap-x-4 gap-y-1", MODEST)}>
          {phase.start && <span>{t("recordWindow.schedule.start")} <DateLabel value={phase.start} now={tree.now} tz={tree.tz} /></span>}
          {phase.end && <span>{t("recordWindow.schedule.end")} <DateLabel value={phase.end} now={tree.now} tz={tree.tz} /></span>}
        </div>}
        <FactList facts={phase.hours} />
        {tickets.length > 0 && <ul>{tickets.map((ticket) => <Ticket key={ticket.id} product={tree.product} ticket={ticket} />)}</ul>}
        {children.length > 0 && <ul>{children.map((child) => <Phase key={child.phase.id} node={child} {...tree} />)}</ul>}
      </div>
    </details>
  </li>;
}

function Plan({ detail, product, now, tz }: { detail: ProjectDetail; product: string; now: number; tz?: string }) {
  const phases = detail.section("phases");
  const tickets = detail.section("tickets");
  const phasePage = phases?.page?.section === "phases" ? phases.page : undefined;
  const ticketPage = tickets?.page?.section === "tickets" ? tickets.page : undefined;
  const { roots, grouped } = projectTree(phasePage?.rows ?? [], ticketPage?.rows ?? []);
  const ungrouped = grouped.get(undefined) ?? [];
  return <RecordPod title={t("recordWindow.project.phases")} data-project-plan="" bodyClassName="gap-2">
    <SectionStatus state={phases} hasRows={roots.length > 0} />
    {(tickets?.error || !ticketPage) && <SectionStatus state={tickets} />}
    {roots.length > 0 && <ul>{roots.map((node) => <Phase key={node.phase.id} node={node} product={product} grouped={grouped} now={now} tz={tz} />)}</ul>}
    <More count={phasePage?.omitted ?? 0} truncated={phasePage?.truncated} />
    {ungrouped.length > 0 && <section>
      <h4 className={MODEST}>{t("recordWindow.project.otherTickets")}</h4>
      <ul>{ungrouped.map((ticket) => <Ticket key={ticket.id} product={product} ticket={ticket} />)}</ul>
    </section>}
    <More count={ticketPage?.omitted ?? 0} truncated={ticketPage?.truncated} />
  </RecordPod>;
}

function Booking({ row, now, tz }: { row: ProjectBooking; now: number; tz?: string }) {
  return <li className="min-w-0 space-y-0.5 py-2">
    {row.name && <Name className="font-medium">{row.name}</Name>}
    {row.who && <Name>{row.who}</Name>}
    <div className={cn("flex flex-wrap gap-x-3", MODEST)}>
      <DateLabel value={row.start} now={now} tz={tz} time />
      {row.end && <span>{t("recordWindow.schedule.end")} <DateLabel value={row.end} now={now} tz={tz} time /></span>}
    </div>
  </li>;
}

function Upcoming({ detail, now, tz }: { detail: ProjectDetail; now: number; tz?: string }) {
  const state = detail.section("schedule");
  const page = state?.page?.section === "schedule" ? state.page : undefined;
  const rows = page?.rows.filter((row) => Date.parse(row.start) >= now) ?? [];
  return <RecordPod title={t("recordWindow.account.upcoming")} data-project-upcoming="">
    <SectionStatus state={state} hasRows={rows.length > 0} />
    <ul className="divide-y divide-popover-hairline">{rows.map((row) => <Booking key={row.id} row={row} now={now} tz={tz} />)}</ul>
    <More count={page?.omitted ?? 0} truncated={page?.truncated} />
  </RecordPod>;
}

function ProjectNotes({ card, now }: { card: RecordCard; now: number }) {
  const description = card.description?.text;
  const notes = card.notes;
  if (!description && !notes.items.length && !notes.total && notes.state !== "forbidden" && notes.state !== "unavailable") return null;
  return <RecordPod bodyClassName="gap-3">
    {description && <RecordMarkdown text={description} />}
    <Notes card={card} now={now} lang={activeLocale()} description={description} above={Boolean(description)} pinned stacked />
  </RecordPod>;
}

export function ProjectWindow({ card, detail, now }: { card: RecordCard; detail: ProjectDetail; now: number }): ReactNode {
  const state = detail.section("view");
  const budget = state?.page?.section === "view" ? state.page.budget : undefined;
  // The window's one scroller (#5053): the rows inside never snap, or the view
  // would open landed on a row instead of at its top ("Project details").
  return <div className="record-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 @min-[40rem]:p-5" data-record-project="" data-record-scroll="">
    <div className="grid min-w-0 items-start gap-3 @min-[49rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <div className="grid min-w-0 gap-3">
        <Details card={card} budget={budget} now={now} />
        <Budget state={state} budget={budget} />
        <Upcoming detail={detail} now={now} tz={card.tz} />
        <ProjectNotes card={card} now={now} />
      </div>
      <Plan detail={detail} product={card.product.id} now={now} tz={card.tz} />
    </div>
  </div>;
}
