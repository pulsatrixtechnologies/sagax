import { readIcloudEvents } from "../../calendar/icloud-events.ts";
import type { PersonConnections } from "../../people/person-connections.ts";
import { guardedHttp, type PollerHttp } from "../../triggers/trigger-pollers.ts";
import type { ConnectorAccount } from "../types.ts";
import type { ConnectorHost } from "./types.ts";

// This account exists only for the owner’s turn. Never put it in the engine
// registry (also used by pages and rooms), or serialize its authority.
const grants = new WeakMap<ConnectorAccount, { person: string; valid(): boolean; read(): void }>();

export function icloudAccount(person: string, connections: Pick<PersonConnections, "icloudCalendar">, ownsTurn: () => boolean, read: () => void = () => {}): ConnectorAccount[] {
  if (!person || !ownsTurn()) return [];
  try {
    const saved = connections.icloudCalendar(person);
    if (!saved?.allowedCalendars?.length) return [];
    const { connectedAt, permissionVersion } = saved;
    const account: ConnectorAccount = {
      provider: "icloud", driver: "icloud", instanceId: "icloud", slot: "primary",
      key: "icloud:icloud:primary", label: "iCloud", auth: "key", at: connectedAt,
      connectors: [{ id: "icloud_calendar", name: "iCloud Calendar", state: "connected", tools: [{
        id: "list_events",
        description: "List overlapping events in selected calendars. Local dates, from inclusive, to exclusive, up to 366 days. All-day ends are exclusive. Check note for incomplete results.",
        inputSchema: { type: "object", additionalProperties: false, required: ["from", "to"],
          properties: { from: { type: "string", format: "date" }, to: { type: "string", format: "date" } } },
      }] }],
    };
    grants.set(account, { person, read, valid() {
      if (!ownsTurn()) return false;
      const live = connections.icloudCalendar(person);
      return live?.connectedAt === connectedAt && live.permissionVersion === permissionVersion;
    } });
    return [account];
  } catch {
    return [];
  }
}

export function icloudHost(connections: Pick<PersonConnections, "icloudCalendar">, zone: (person: string) => string | undefined,
  http: PollerHttp = guardedHttp(false)): ConnectorHost {
  const unavailable = { isError: true, text: "Could not read the selected iCloud calendars. Check the connection, permissions and dates." };
  return {
    provider: "icloud",
    async call({ principalId, account, tool, arguments: args }) {
      const grant = grants.get(account);
      if (!grant || grant.person !== principalId || tool !== "list_events") return unavailable;
      try {
        const current = () => grant.valid() ? connections.icloudCalendar(principalId) : undefined;
        const result = await readIcloudEvents(http, current, zone(principalId) ?? Intl.DateTimeFormat().resolvedOptions().timeZone, args);
        if (!grant.valid()) return unavailable;
        grant.read();
        return { text: JSON.stringify(result) };
      } catch {
        // Provider failures and transport exceptions can contain credentials.
        return unavailable;
      }
    },
  };
}
