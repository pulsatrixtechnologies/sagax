import type { RecordCard, RecordRef } from "../../shared/record-cards";
import { isGuid } from "./record-card-format";
import { useRecordCard } from "./record-cards";

export const SCHEDULE_ENTRY_KIND = "schedule_entry";
const PROJECT_TICKET_KIND = "project_ticket";
const SEPARATOR = " / ";

export function hasSchedulePath(label: string): boolean {
  return /(?:[^/]* \/ ){3}/.test(label);
}

function projectTicketField(card: RecordCard) {
  return card.fields?.find((field) => field.ref?.kind === PROJECT_TICKET_KIND);
}

type ScheduleCrumb = { label: string; ref?: RecordRef };

function crumb(label: string | undefined, ref?: RecordRef): ScheduleCrumb[] {
  return label && !isGuid(label) ? [{ label, ref }] : [];
}

function ticketField(ticket: RecordCard | null, kind: string, labels: readonly string[]) {
  // The console sends a text field with a localized label when the kind is unavailable.
  return ticket?.fields?.find((field) => field.ref?.kind === kind)
    ?? ticket?.fields?.find((field) => !field.ref && labels.includes(field.label));
}

/** Schedule cards carry the type identifier and, when readable, a reference to the booked ticket. */
export function projectScheduleDisplay(card: RecordCard | null, ticket: RecordCard | null = null) {
  if (card?.kind.id !== SCHEDULE_ENTRY_KIND) return null;
  const booking = projectTicketField(card);
  if (!booking && !card.chips?.some((chip) => chip.label === "P")) return null;

  const [companyName, projectName, phaseName, ...rest] = card.title.split(SEPARATOR);
  const fallback = rest.join(SEPARATOR).trim();
  const company = ticket?.company ?? card.company;
  const companyLabel = company?.name ?? (fallback ? companyName?.trim() : undefined);
  const project = ticketField(ticket, "project", ["Project", "Projet"]);
  const phase = ticketField(ticket, "phase", ["Phase"]);
  return {
    task: ticket?.title || booking?.value || fallback || card.title,
    fullName: card.title,
    company: companyLabel && !isGuid(companyLabel) ? companyLabel : undefined,
    trail: [
      ...crumb(companyLabel, company?.ref),
      ...crumb(project?.value ?? (fallback ? projectName?.trim() : undefined), project?.ref),
      ...crumb(phase?.value ?? (fallback ? phaseName?.trim() : undefined), phase?.ref),
    ],
  };
}

export function useProjectScheduleDisplay(ref: RecordRef, card: RecordCard | null) {
  const ticket = card?.kind.id === SCHEDULE_ENTRY_KIND ? projectTicketField(card)?.ref : undefined;
  const read = useRecordCard(ticket ?? ref, { enabled: Boolean(ticket) });
  return projectScheduleDisplay(card, ticket ? read.card : null);
}
