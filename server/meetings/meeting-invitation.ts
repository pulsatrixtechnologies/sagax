import { z } from "zod";
import { meetingLinks } from "../../shared/meeting-links.ts";
import type { TriggerGraphConfig, TriggerSourceConfig } from "../../shared/trigger-sources.ts";
import { instancesBetween, parseIcs } from "../calendar/ics.ts";
import { GRAPH_API, graphConnectorOptions, graphResourceFor, type GraphTokenSource } from "../graph-subscriptions.ts";
import type { TriggerPollers } from "../triggers/trigger-pollers.ts";
import type { MeetingOccurrence } from "./meeting-requests.ts";

interface CalendarDeps {
  sources(): readonly { enabled: boolean; botId: string; id: string; source?: TriggerSourceConfig }[];
  owner(botId: string): string | undefined;
  pollers: Pick<TriggerPollers, "calendarText">;
  graph: GraphTokenSource;
  fetch?: typeof fetch;
}

function matches(meeting: string, ...fields: (string | undefined | null)[]) {
  let found = false;
  for (const field of fields) {
    if (!field) continue;
    for (const link of meetingLinks(field)) {
      if (meeting === `${link.provider}:${link.code}`) return true;
      found = true;
    }
  }
  return found ? false : undefined;
}

function calendarInvitations(text: string, { meeting, startedAt, endedAt }: MeetingOccurrence) {
  const events = parseIcs(text, (field) => matches(meeting, field) === true);
  if (events.length !== (text.match(/^BEGIN:VEVENT\s*$/gim) ?? []).length) throw new Error("Incomplete calendar");
  const ranges = new Set(events.filter((event) => event.invitation?.range).map((event) => event.uid));
  const matchingSeries = new Set(events.filter((event) => event.invitation?.matches).map((event) => event.uid));
  let longest = 0;
  for (const event of events) {
    if (!matchingSeries.has(event.uid) || event.status === "CANCELLED") continue;
    const duration = event.invitation!.duration;
    if (event.allDay || !Number.isFinite(duration) || duration < 0) return [undefined];
    longest = Math.max(longest, duration);
  }
  return instancesBetween(events, startedAt - longest, endedAt)
    .filter(({ event, start }) => start + event.invitation!.duration > startedAt || start >= startedAt)
    .filter(({ event }) => event.invitation!.matches || (ranges.has(event.uid) && matchingSeries.has(event.uid)))
    .map(({ event }) => ranges.has(event.uid) ? undefined : event.invitation!.addresses);
}

const recipient = z.object({ emailAddress: z.object({ address: z.string() }) });
const graphPage = z.object({
  "@odata.nextLink": z.never().optional(),
  value: z.array(z.object({
    isCancelled: z.boolean(),
    hideAttendees: z.boolean(),
    body: z.object({ content: z.string().nullish() }).nullish(),
    onlineMeeting: z.object({ joinUrl: z.string().nullish() }).nullish(),
    onlineMeetingUrl: z.string().nullish(),
    location: z.object({ displayName: z.string().nullish() }).nullish(),
    organizer: recipient.nullish(),
    attendees: z.array(recipient).nullish(),
  })),
});

async function graphInvitations(deps: CalendarDeps, graph: TriggerGraphConfig, occurrence: MeetingOccurrence) {
  const account = graph.account ?? "default";
  const connected = graphConnectorOptions(deps.graph).some((option) =>
    option.connector === graph.connector && option.account === account && option.sources.includes("calendar"));
  if (!connected || graphResourceFor("calendar", graph.resource) !== "me/events") throw new Error("Calendar unavailable");
  const token = await deps.graph.accessToken(graph.connector, account);
  if (!token) throw new Error("Calendar disconnected");
  const query = new URLSearchParams({
    startDateTime: new Date(occurrence.startedAt).toISOString(),
    endDateTime: new Date(occurrence.endedAt).toISOString(),
    $select: "isCancelled,hideAttendees,body,onlineMeeting,onlineMeetingUrl,location,organizer,attendees",
  });
  const response = await (deps.fetch ?? fetch)(`${GRAPH_API}/me/calendarView?${query}`, {
    headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Calendar read failed");
  return graphPage.parse(await response.json()).value
    .filter((event) => !event.isCancelled)
    .flatMap((event) => {
      const match = matches(occurrence.meeting, event.onlineMeeting?.joinUrl, event.onlineMeetingUrl,
        event.location?.displayName, event.body?.content);
      // calendarView already limits the results to overlapping events.
      if (match === false && event.body?.content != null) return [];
      if (!match || event.hideAttendees || !event.organizer || !event.attendees?.length) return [undefined];
      return [[event.organizer, ...event.attendees].map((person) => person.emailAddress.address)];
    });
}

/** Read the approving person's connected calendars. A reused link must
 * identify a single occurrence. Never dispatch a trigger or start sign-in. */
export function meetingParticipants(deps: CalendarDeps) {
  return async (occurrence: MeetingOccurrence): Promise<string[] | undefined> => {
    const { principalId, startedAt, endedAt } = occurrence;
    if (!principalId || endedAt < startedAt) return;
    const calendars = deps.sources().filter(({ enabled, botId, source }) =>
      enabled && source?.type === "calendar" && (source.graph || source.poller) && deps.owner(botId) === principalId);
    const results = await Promise.all(calendars.map(async ({ id, source }) => {
      if (source?.graph) return graphInvitations(deps, source.graph, occurrence);
      return calendarInvitations(await deps.pollers.calendarText(id, startedAt, endedAt), occurrence);
    }));
    const invitations = results.flat();
    return invitations.length === 1 ? invitations[0] : undefined;
  };
}
