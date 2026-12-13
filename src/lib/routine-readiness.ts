import { missingRoutineConnection, type RoutineReadinessCheck } from "../../shared/routine-readiness";
import { activeLocale, t } from "./i18n";
import { en } from "@/locales";
/** ISO facts use the viewer's local calendar day and time zone. Old saved labels still render. */
function localTime(value: string): string {
  const at = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(at.getTime())) return value;
  const now = new Date();
  const today = at.toDateString() === now.toDateString();
  return at.toLocaleString(activeLocale(), { hour: "numeric", minute: "2-digit",
    ...(!today ? { month: "short", day: "numeric", ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) } : {}) });
}
/** Run errors remain English on the wire; every readiness surface uses its stable code. */
export function routineReadinessLine(check: RoutineReadinessCheck): string {
  const params = { ...check.params };
  for (const key of ["at", "until"]) if (params[key]) params[key] = localTime(params[key]);
  const key = check.code === "ready" ? check.kind === "flow" && params.live === "true" ? "routineReadiness.flow_live" : `routineReadiness.ready.${check.kind}` : `routineReadiness.${check.code}`;
  return Object.hasOwn(en, key) ? t(key as keyof typeof en, params) : check.line;
}

/** Use the saved bot, requirements and run identity. A failed probe must
 * never turn a successful create into a retry. */
export async function checkSavedConnections(id: string,
  request: (path: string, init: RequestInit) => Promise<{ checks: RoutineReadinessCheck[] }>,
  notify: (message: string, mcp?: boolean) => void): Promise<void> {
  try {
    const { checks } = await request(`/api/routines/${id}/check`, { method: "POST" });
    const missing = checks.filter(missingRoutineConnection);
    if (!missing.length && checks.some(check => !check.ok && check.code === "probe_error")) notify(t("routineReadiness.error"));
    if (missing.length) notify([...new Set(missing.map(routineReadinessLine))].join("\n"), missing.some(check => check.code === "mcp_missing"));
  } catch {
    notify(t("routineReadiness.error"));
  }
}
