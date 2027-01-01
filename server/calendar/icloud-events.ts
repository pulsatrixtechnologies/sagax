import { createHash } from "node:crypto";
import { z } from "zod";
import type { IcloudCalendarConnection } from "../people/person-connections.ts";
import { readCaldav, xmlUnescape, type PollerHttp } from "../triggers/trigger-pollers.ts";
import { ICLOUD_CALDAV_URL, WHO_AM_I, icloudAuthorization } from "./icloud-connection.ts";
import { instancesBetween, parseIcs, wallToUtc } from "./ics.ts";

type Current = () => IcloudCalendarConnection | undefined;
const homeQuery = '<propfind xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><prop><C:calendar-home-set/></prop></propfind>';
const listQuery = '<propfind xmlns="DAV:"><prop><resourcetype/><displayname/></prop></propfind>';

function unavailable(): never {
  throw new Error("iCloud calendar unavailable");
}

// Only follow DAV references to Apple's calendar servers, including the
// numbered server returned for this account. No URL comes from tool input.
function davUrl(xml: string, base: string): string {
  const href = /<(?:[\w.-]+:)?href\b[^>]*>([^<]+)</i.exec(xml)?.[1];
  if (!href) return unavailable();
  const url = new URL(xmlUnescape(href.trim()), base);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
    !/^(?:p\d+-)?caldav\.icloud\.com$/.test(url.hostname)) return unavailable();
  return url.href;
}

function session(http: PollerHttp, current: Current) {
  const saved = current() ?? unavailable();
  const authorization = icloudAuthorization(saved);
  // Treat even a provider echo as external text, never as an excuse to
  // send account details back in a title, location or calendar name.
  const clean = (value: string) => value.replaceAll(authorization.slice(6), "[hidden]")
    .replaceAll(saved.password, "[hidden]").replaceAll(saved.appleId, "[hidden]");
  function check() {
    const now = current();
    if (!now || now.connectedAt !== saved.connectedAt || now.permissionVersion !== saved.permissionVersion ||
      icloudAuthorization(now) !== authorization || now.allowedCalendars?.join() !== saved.allowedCalendars?.join()) unavailable();
  }
  const guarded: PollerHttp = async request => {
    check();
    const response = await http(request);
    check();
    return response;
  };
  async function properties(url: string, body: string, depth = "0") {
    const response = await guarded({ url, method: "PROPFIND", body,
      headers: { authorization, depth, "content-type": "application/xml; charset=utf-8" } });
    if (response.status !== 207) return unavailable();
    return response.text;
  }
  async function discover() {
    const root = await properties(ICLOUD_CALDAV_URL, WHO_AM_I);
    const principal = davUrl(root.match(/<(?:[\w.-]+:)?current-user-principal\b[^>]*>[\s\S]*?<\//i)?.[0] ?? "", ICLOUD_CALDAV_URL);
    const info = await properties(principal, homeQuery);
    const home = davUrl(info.match(/<(?:[\w.-]+:)?calendar-home-set\b[^>]*>[\s\S]*?<\//i)?.[0] ?? "", principal);
    const listing = await properties(home, listQuery, "1");
    const calendars = [];
    for (const [entry] of listing.matchAll(/<(?:[\w.-]+:)?response\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?response>/gi)) {
      if (!/<(?:[\w.-]+:)?calendar(?=[\s/>])/i.test(entry)) continue;
      const url = new URL(davUrl(entry, home));
      const name = entry.match(/<(?:[\w.-]+:)?displayname\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?displayname>/i)?.[1];
      const id = createHash("sha256").update(url.href).digest("hex");
      calendars.push({ url: url.href, id, name: clean(xmlUnescape(name ?? "").trim()).slice(0, 300) || "iCloud",
        allowed: saved.allowedCalendars?.includes(id) ?? false });
    }
    check();
    return calendars;
  }
  return { discover, guarded, authorization, check, clean };
}

export async function discoverIcloudCalendars(http: PollerHttp, current: Current) {
  const calendars = await session(http, current).discover();
  return calendars.map(({ id, name, allowed }) => ({ id, name, allowed }));
}

const range = z.object({ from: z.iso.date(), to: z.iso.date() }).strict();

function midnight(date: string, zone: string) {
  const [year, month, day] = date.split("-").map(Number);
  return wallToUtc({ year: year!, month: month!, day: day!, hour: 0, minute: 0, second: 0 }, zone);
}

export async function readIcloudEvents(http: PollerHttp, current: Current, timeZone: string, input: unknown) {
  const dates = range.parse(input);
  const from = midnight(dates.from, timeZone);
  const to = midnight(dates.to, timeZone);
  if (from >= to || !current()?.allowedCalendars?.length) return unavailable();
  const access = session(http, current);
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" });
  const events = [];
  const selected = (await access.discover()).filter(calendar => calendar.allowed);
  if (!selected.length) return unavailable();
  for (const calendar of selected) {
    const report = await readCaldav(access.guarded, calendar.url, access.authorization, from, to);
    if (!report.complete) return unavailable();
    for (const { event, start } of instancesBetween(parseIcs(report.text, false, timeZone), from, to - 1)) {
      const local = format.format(start).replace(" ", "T");
      events.push({ calendar: calendar.name, title: access.clean(event.summary), allDay: event.allDay,
        start: event.allDay ? local.slice(0, 10) : local, ...(event.location ? { location: access.clean(event.location) } : {}) });
    }
  }
  access.check();
  return { timeZone, events: events.sort((a, b) => a.start.localeCompare(b.start)) };
}
