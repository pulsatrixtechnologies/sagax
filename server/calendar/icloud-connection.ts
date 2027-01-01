// A person's own iCloud calendar account (#9803). Apple has no sign-in page
// for calendars: the person makes an app-specific password at
// account.apple.com and iCloud's CalDAV server takes it. The account is one
// entry of that person's sealed connections (server/people/person-connections.ts),
// so connecting or revoking one never reads or writes anyone else's.
//
// The password goes to iCloud CalDAV hosts only, over the pollers' guarded
// HTTPS. It is never in an answer, an error or a log line.
import { randomUUID } from "node:crypto";
import { PersonConnectionsError, type IcloudCalendarConnection, type PersonConnections } from "../people/person-connections.ts";
import type { PollerHttp } from "../triggers/trigger-pollers.ts";

export const ICLOUD_CALDAV_URL = "https://caldav.icloud.com/";
export const WHO_AM_I = `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:current-user-principal/></D:prop></D:propfind>`;
/** The account's own address on the server: only a signed-in answer has one. */
const ACCOUNT_HREF = /<(?:[\w-]+:)?current-user-principal\b[^>]*>\s*<(?:[\w-]+:)?href\b[^>]*>\s*[^<\s]/i;

export type IcloudAccount = Pick<IcloudCalendarConnection, "appleId" | "password">;

/** What the person's own screen sees: never the password. */
export type IcloudCalendarStatus = { connected: false } | { connected: true; appleId: string; connectedAt: number };

export function icloudAuthorization(account: IcloudAccount): string {
  return `Basic ${Buffer.from(`${account.appleId}:${account.password}`, "utf8").toString("base64")}`;
}

/** Asks iCloud who the account is. Throws when it is refused or iCloud does not answer. */
export async function checkIcloudAccount(account: IcloudAccount, http: PollerHttp): Promise<void> {
  const answer = await http({
    url: ICLOUD_CALDAV_URL,
    method: "PROPFIND",
    headers: { authorization: icloudAuthorization(account), depth: "0", "content-type": "application/xml; charset=utf-8" },
    body: WHO_AM_I,
  }).catch(() => null);
  if (answer?.status === 401 || answer?.status === 403) {
    throw new PersonConnectionsError("iCloud refused this Apple Account or password. Use an app-specific password made at account.apple.com.", "icloud_refused", 400);
  }
  if (answer?.status !== 207 || !ACCOUNT_HREF.test(answer.text)) {
    throw new PersonConnectionsError("iCloud could not be reached. Try again.", "icloud_unreachable", 502);
  }
}

export interface IcloudCalendarsOptions {
  connections: Pick<PersonConnections, "icloudCalendar" | "setIcloudCalendar">;
  check: (account: IcloudAccount) => Promise<void>;
  /** Whether the account still exists: a deleted one is never written again. */
  active: (principalId: string) => boolean;
  now?: () => number;
}

export class IcloudCalendars {
  private readonly options: IcloudCalendarsOptions;
  /** The newest connect under way per person. A later one, or a revoke, replaces it. */
  private readonly connecting = new Map<string, symbol>();

  constructor(options: IcloudCalendarsOptions) {
    this.options = options;
  }

  status(principalId: string): IcloudCalendarStatus {
    const saved = this.options.connections.icloudCalendar(principalId);
    return saved ? { connected: true, appleId: saved.appleId, connectedAt: saved.connectedAt } : { connected: false };
  }

  /** Saved only once iCloud accepted it: a refusal keeps the connection there was. */
  async connect(principalId: string, account: IcloudAccount): Promise<IcloudCalendarStatus> {
    const attempt = Symbol("connect");
    this.connecting.set(principalId, attempt);
    try {
      await this.options.check(account);
      if (this.connecting.get(principalId) !== attempt || !this.options.active(principalId)) {
        throw new PersonConnectionsError("This connection was changed in the meantime. Try again.", "superseded", 409);
      }
      this.options.connections.setIcloudCalendar(principalId, { ...account, connectedAt: (this.options.now ?? Date.now)() });
      return this.status(principalId);
    } finally {
      if (this.connecting.get(principalId) === attempt) this.connecting.delete(principalId);
    }
  }

  async choices(principalId: string, connectedAt: number, discover: (current: () => IcloudCalendarConnection | undefined) => Promise<unknown>) {
    const current = () => this.options.connections.icloudCalendar(principalId);
    if (current()?.connectedAt !== connectedAt) throw new PersonConnectionsError("Connection changed.", "superseded", 409);
    try {
      return await discover(current);
    } catch {
      throw new PersonConnectionsError("Could not list iCloud calendars.", "icloud_unreachable", 502);
    }
  }

  // Revoking a grant must work even when Apple is unreachable. The id is
  // opaque: a read intersects it with a fresh listing, never a supplied URL.
  allow(principalId: string, connectedAt: number, id: string, allowed: boolean) {
    const saved = this.options.connections.icloudCalendar(principalId);
    if (!saved || saved.connectedAt !== connectedAt) throw new PersonConnectionsError("Connection changed.", "superseded", 409);
    const selected = new Set(saved.allowedCalendars);
    if (allowed) selected.add(id);
    else selected.delete(id);
    this.options.connections.setIcloudCalendar(principalId, {
      ...saved, allowedCalendars: [...selected], permissionVersion: randomUUID(),
    });
    return { id, allowed };
  }

  disconnect(principalId: string): IcloudCalendarStatus {
    this.connecting.delete(principalId);
    this.options.connections.setIcloudCalendar(principalId, undefined);
    return this.status(principalId);
  }
}
