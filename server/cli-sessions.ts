// The table `sagax sessions` prints: the paired devices, and the applications a
// person authorized, each with what it may do (GET /api/auth/sessions).
export interface ListedSession {
  id: string;
  label: string;
  scopes: string[];
  lastSeenAt: number;
  expiresAt: number;
  /** #9826: an application, not a device: the team and actions it was given. */
  application?: { space: { name: string }; actions: string[] };
}

function scopeOf({ application, scopes }: ListedSession): string {
  if (application) return `application (${application.space.name}: ${application.actions.join(", ")})`;
  return scopes.includes("admin") ? "admin" : "client";
}

export function formatSessions(sessions: ListedSession[], now = Date.now()): string {
  const age = (ms: number) => {
    const m = Math.max(0, Math.floor((now - ms) / 60_000));
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const rows = sessions.map((s) => [s.id, s.label || "(unnamed)", scopeOf(s), age(s.lastSeenAt), new Date(s.expiresAt).toISOString().slice(0, 10)]);
  const head = ["id", "device", "scope", "last seen", "expires"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i])).join("  ");
  return [line(head), ...rows.map(line), "", "revoke one with: openmausbot sessions revoke <id>"].join("\n");
}
