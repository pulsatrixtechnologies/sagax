import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/state/store";
import { createAdaptiveScheduler } from "@/lib/adaptive-poll";
import { t } from "@/lib/i18n";
import type { SyncConflict } from "../../shared/page-sync";

export type Conflict = SyncConflict & { revision: string };
type Choice = { synced: boolean; includeRecords: boolean };
type Status = {
  /** One-person server only: a bot connects the account from a chat. */
  github?: "connected" | "none";
  repository: string | null;
  pages: Record<string, Choice>;
  states: Record<string, { state: "local" | "pending" | "synced" | "busy" | "conflict" | "error"; error: string | null }>;
  conflicts: Conflict[];
};
const route = "/api/pages/sync";

export function failure(code: unknown, automaticRetry = false) {
  switch (code) {
    case "rate_limited": return t(automaticRetry ? "pageSync.rateLimitedRetry" : "pageSync.rate_limited");
    case "missing_document": case "invalid_file": case "inactive_file": case "missing_metadata": case "retry_busy":
    case "access_denied": case "repository_not_found": case "github_disconnected":
    case "network_error": case "stale_choice": case "person_only": case "not_found":
      return t(`pageSync.${code}`);
    case "bad_request": return t("pageSync.format");
    default: return t("pageSync.sync_failed");
  }
}

export function usePageSync(visible: boolean) {
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState("");
  const [readError, setReadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(false), 3000);
    return () => clearTimeout(timer);
  }, [cooling]);
  const ticket = useRef(0);
  const writing = useRef(false);

  // The control used is disabled while it works, and the choice made removes
  // it: give the focus back, or Escape and Tab would start from nowhere.
  const used = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (busy || !used.current) return;
    const control = used.current;
    used.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const free = control.isConnected && !control.matches(":disabled");
    (free ? control : document.querySelector<HTMLElement>("[data-sync-page]"))?.focus({ preventScroll: true });
  }, [busy]);

  // A read started before a choice must never undo its response.
  const refresh = useCallback(async () => {
    if (writing.current) return;
    const current = ++ticket.current;
    try {
      const next = await api<Status>(route);
      if (!next?.states) throw Error();
      if (current !== ticket.current) return;
      setStatus(next);
      setReadError("");
      return next;
    } catch (cause) {
      if (current !== ticket.current) return;
      setReadError(failure(cause instanceof ApiError ? cause.body?.code : "network_error"));
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    const scheduler = createAdaptiveScheduler(() => 10_000, () => void refresh().finally(scheduler.schedule));
    void refresh().finally(scheduler.schedule);
    return scheduler.cancel;
  }, [visible, refresh]);

  async function write(path: string, method: string, body: object, refused: (message: string) => void = setProblem) {
    if (writing.current) return false;
    writing.current = true;
    ticket.current++;
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) used.current = document.activeElement;
    setBusy(true);
    try {
      const next = await api<Status>(route + path, { method, body: JSON.stringify(body) });
      if (!next?.states) throw Error();
      setStatus(next);
      setProblem("");
      setReadError("");
      return true;
    } catch (cause) {
      const stale = cause instanceof ApiError && cause.status === 409;
      if (stale) {
        // The route also uses 409 when GitHub refuses a request. Prefer the
        // per-page explanation when the job recorded one.
        writing.current = false;
        const next = await refresh();
        const state = next?.states[path.split("/")[1]];
        setProblem(state?.error || state?.state === "busy" ? "" : failure("stale_choice"));
      } else {
        refused(failure(cause instanceof ApiError ? cause.body?.code : "network_error"));
      }
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return {
    status, busy, error: readError || problem, refresh,
    cooling,
    retry: async () => {
      if (writing.current || cooling) return;
      await write("/retry", "POST", {});
      setCooling(true);
    },
    /** What stopped the change, for the form to say beside its field; "" once saved. */
    repository: async (repository: string | null) => {
      let refused = failure("sync_failed");
      return await write("", "PUT", { repository }, message => { refused = message; }) ? "" : refused;
    },
    all: () => write("/all", "POST", {}),
    change: (id: string, choice: Partial<Choice>) => write("/" + id, "PATCH", choice),
    resolve: ({ pageId, revision, path }: Conflict, side: "local" | "remote") =>
      write("/" + pageId + "/resolve", "POST", { revision, path, side }),
  };
}
export type Sync = ReturnType<typeof usePageSync>;
