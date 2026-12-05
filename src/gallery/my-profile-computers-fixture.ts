import type { RemoteSessionAdminRow, RemoteSessionLogEntry } from "../../shared/remote-session-admin";
import type { UnattendedHostRow } from "../../shared/remote-unattended-host";
import type { MyDevice } from "../lib/desktop-bridge";

export function computersFixture(now = Date.now()) {
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const at = (ms: number) => new Date(now + ms).toISOString();
  const host: UnattendedHostRow = {
    hostId: "h_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    hostname: "Nimbus workstation",
    org: "Example",
    scope: "full-control",
    installedBy: null,
    enrolledAt: at(-30 * day),
    expiresAt: at(60 * day),
    lastSeenAt: at(-10_000),
    revokedAt: null,
    state: "enrolled",
    os: "windows",
    access: "always",
    shares: [{ id: "ada@example.com", name: "Ada", kind: "person" }, { id: "research", name: "Research", kind: "team" }],
  };
  const session: RemoteSessionAdminRow = {
    id: "live",
    code: "AB12CD",
    host: host.hostname!,
    user: "Ada",
    os: "windows",
    osKnown: true,
    startedAt: at(-12 * minute),
    endAt: at(33 * minute),
    status: "connected",
    elevated: true,
    botId: "nimbus",
    botLabel: "Nimbus",
    reachable: true,
    unattended: true,
    unattendedSince: host.enrolledAt,
    unattendedExpiresAt: host.expiresAt,
    bannerVisible: true,
    signed: false,
    unattendedMine: true,
  };
  const current: MyDevice = {
    key: "here", name: "Ada's computer", desktopId: "here", current: true,
    kind: "computer", platform: "linux", online: true, lastSeenAt: now, access: "always",
  };
  const alias: MyDevice = { ...current, key: "old", desktopId: "old", name: current.name + ".local", current: false, online: false, lastSeenAt: now - 7 * day };
  const phone: MyDevice = {
    key: "phone", name: "Ada's phone", desktopId: null, current: false,
    kind: "phone", platform: "ios", online: false, lastSeenAt: now - 15 * 60 * minute, access: null,
  };
  const log: RemoteSessionLogEntry[] = [
    { at: at(-11 * minute), kind: "exec", readOnly: true },
    { at: at(-7 * minute), kind: "exec", readOnly: false, counts: { keys: 12, clicks: 4 } },
    { at: at(-3 * minute), kind: "transfer", direction: "upload", file: "report.pdf" },
  ];
  return {
    host, session, current, phone, log,
    hosts: [host],
    sessions: [
      session,
      { ...session, id: "ended", code: "EF34GH", host: current.name, os: "linux" as const, botId: "ada", botLabel: "Ada",
        status: "ended" as const, startedAt: at(-day), endAt: at(-day + 4 * minute), elevated: false, reachable: false, unattended: false },
    ],
    devices: [current, alias, phone],
  };
}
