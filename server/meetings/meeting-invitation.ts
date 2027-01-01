import { z } from "zod";
import { parseMeetingUrl } from "../../shared/meeting-links.ts";
import type { TriggerGraphConfig, TriggerSourceConfig } from "../../shared/trigger-sources.ts";
import { icsInvitations, type LinkMatch } from "../calendar/ics-invitations.ts";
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

/** Links that invitations carry beside the one to join: dial-in numbers, help
 * pages, HTML namespaces. */
const BESIDE_THE_LINK = /^(?:https?:\/\/)?(?:(?:[\w-]+\.)?zoom\.us\/(?:u|zoomconference)|support\.zoom\.(?:us|com)|support\.google\.com|tel\.meet|calendar\.google\.com\/calendar|aka\.ms\/jointeamsmeeting|teams\.microsoft\.com\/meetingoptions|schemas\.microsoft\.com|www\.w3\.org)(?:[/?#]|$)/i;
const compact = (text: string) => text.replace(/[\s-]/g, "").toLowerCase();

/** What an event's texts say of a meeting. Any link this server cannot follow to
 * one meeting (a personal room, a wrapped or short link) leaves it unknown. */
function linkIn(meeting: string, fields: readonly (string | undefined | null)[]): LinkMatch {
  const code = compact(meeting.slice(meeting.indexOf(":") + 1));
  let other = false;
  let unknown = false;
  for (const field of fields) {
    if (!field) continue;
    if (compact(field).includes(code)) unknown = true;
    for (const word of field.split(/[\s<>"'()[\]]+/)) {
      let end = word.length;
      while (end && ".,;:!?".includes(word[end - 1]!)) end -= 1;
      const url = word.slice(Math.max(0, word.search(/https?:\/\//i)), end);
      const link = parseMeetingUrl(url);
      if (link && meeting === `${link.provider}:${link.code}`) return "same";
      if (link) other = true;
      else if ((url.includes("://") || /^[^/@]*[a-z0-9]\.[a-z]{2,}\//i.test(url)) && !BESIDE_THE_LINK.test(url)) unknown = true;
    }
  }
  return unknown ? "unknown" : other ? "other" : "none";
}

const recipient = z.object({ emailAddress: z.object({ address: z.string() }) });
const graphLocation = z.object({ displayName: z.string().nullish(), locationUri: z.string().nullish() });
const graphPage = z.object({
  error: z.never().optional(),
  "@odata.nextLink": z.never().optional(),
  value: z.array(z.object({
    isCancelled: z.boolean(),
    hideAttendees: z.boolean(),
    body: z.object({ content: z.string().nullish() }).nullish(),
    onlineMeeting: z.object({ joinUrl: z.string().nullish() }).nullish(),
    onlineMeetingUrl: z.string().nullish(),
    location: graphLocation.nullish(),
    locations: z.array(graphLocation).nullish(),
    subject: z.string().nullish(),
    isOnlineMeeting: z.boolean().nullish(),
    hasAttachments: z.boolean().nullish(),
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
    $select: "isCancelled,hideAttendees,body,onlineMeeting,onlineMeetingUrl,location,locations,subject,isOnlineMeeting,hasAttachments,organizer,attendees",
  });
  const response = await (deps.fetch ?? fetch)(`${GRAPH_API}/me/calendarView?${query}`, {
    headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Calendar read failed");
  return graphPage.parse(await response.json()).value
    .filter((event) => !event.isCancelled)
    .flatMap((event) => {
      const link = linkIn(occurrence.meeting, [event.onlineMeeting?.joinUrl, event.onlineMeetingUrl,
        event.location?.displayName, event.body?.content]);
      // calendarView already limits the results to overlapping events.
      if (link === "other" && event.body?.content != null) return [];
      if (link === "none" && event.body?.content != null && event.subject != null && event.locations
        && event.hasAttachments === false && event.isOnlineMeeting === false && !event.onlineMeeting && !event.onlineMeetingUrl) {
        // Only plain, fully read text can rule out a link. Markup, encoded
        // characters and relative URLs can conceal one.
        // Keep HTML so a link behind ordinary text remains visible. Only
        // ignore a head containing a charset declaration, never a redirect.
        const text = event.body.content
          .replace(/<head>\s*<meta\s+(?:charset=(?:utf-8|"utf-8"|'utf-8')|http-equiv="content-type"\s+content="text\/html;\s*charset=utf-8")\s*\/?>\s*<\/head>/gi, "")
          .replace(/<\/?(?:html|body|p|div|span|br)\s*\/?>/gi, "");
        const fields = [event.subject, text, ...[event.location, ...event.locations]
          .flatMap(place => [place?.displayName, place?.locationUri])];
        if (!fields.some(field => field && /[<>&]|\/\//.test(field)) && linkIn(occurrence.meeting, fields) === "none") return [];
      }
      if (link !== "same" || event.hideAttendees || !event.organizer || !event.attendees?.length) return [undefined];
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
      const text = await deps.pollers.calendarText(id, startedAt, endedAt);
      return icsInvitations(text, occurrence, (fields) => linkIn(occurrence.meeting, fields));
    }));
    const invitations = results.flat();
    return invitations.length === 1 ? invitations[0] : undefined;
  };
}
