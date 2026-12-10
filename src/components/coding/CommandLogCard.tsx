// The command log of a coding agent (lot 4b; D-20261209-007, -008, -010): a
// card over the coding chat's rows. READ ONLY: it never takes a command from
// the person. It says how many commands are finished (and how many failed),
// shows the one still running apart, and lists the commands already allowed
// to this bot in THIS job with a button to remove each. A removal is the
// existing one (DELETE /api/bots/:id/command-allowlist/:ruleId, the same as
// the Allowed commands page).
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";

import { shortCommand } from "@/lib/coding-chat";
import { commandLog, jobRules } from "@/lib/command-log";
import type { CodingRow } from "@/lib/coding-chat";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import type { CommandAllowRule, CommandAllowlistResponse } from "../../../shared/command-allowlist";
import { ConfirmPill } from "../SettingsPrimitives";

/** The rules of this job, and the removal of one (the page's own endpoint). */
export function useJobCommandRules(botId: string | undefined, threadId: string | undefined) {
  const [rules, setRules] = useState<CommandAllowRule[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  const path = botId && threadId ? `/api/bots/${encodeURIComponent(botId)}/command-allowlist` : undefined;
  const query = threadId ? `?threadId=${encodeURIComponent(threadId)}` : "";
  const read = useCallback((data: CommandAllowlistResponse | undefined) => {
    if (mounted.current && data && Array.isArray(data.rules)) setRules(jobRules(data.rules, data.context));
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (!path) return;
    const controller = new AbortController();
    void Promise.resolve(api<CommandAllowlistResponse>(path + query, { signal: controller.signal }))
      .then((data) => { if (!controller.signal.aborted) read(data); })
      .catch(() => { /* no rules to show: the log still reads */ });
    return () => { mounted.current = false; controller.abort(); };
  }, [path, query, read]);

  const remove = async (rule: CommandAllowRule) => {
    if (!path || removing) return;
    setRemoving(rule.id);
    setFailed(false);
    try {
      read(await api<CommandAllowlistResponse>(`${path}/${encodeURIComponent(rule.id)}${query}`, { method: "DELETE" }));
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setRemoving(null);
    }
  };
  return { rules, removing, failed, remove };
}

export function CommandLogCard({ rows, live, rules, removing = null, onRemove }: {
  rows: readonly CodingRow[];
  live: boolean;
  rules: readonly CommandAllowRule[];
  removing?: string | null;
  onRemove?: (rule: CommandAllowRule) => void;
}) {
  const { finished, failed, running } = commandLog(rows, live);
  if (finished.length === 0 && running.length === 0 && rules.length === 0) return null;
  return (
    <section data-command-log="" aria-label={t("codingLog.title")} className="flex min-w-0 flex-col gap-2 rounded-xl border border-hairline-weak bg-card px-3.5 py-2.5 text-[12.5px] text-ink">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h2 className="text-[12.5px] font-medium text-ink">{t("codingLog.title")}</h2>
        <span data-command-log-count className="tabular-nums text-ink-secondary">{t(finished.length === 1 ? "codingLog.finished.one" : "codingLog.finished", { count: finished.length })}</span>
        {failed > 0 && <span data-command-log-failed className="tabular-nums text-danger">{t("codingLog.failed", { count: failed })}</span>}
      </header>
      {running.map((step) => (
        <div key={step.id} data-command-log-running className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-ink-secondary thinking-shimmer animate-shimmer motion-reduce:animate-none">{t("codingLog.running")}</span>
          <pre dir="ltr" className="m-0 min-w-0 truncate font-mono text-[11.5px]" title={step.command}>{shortCommand(step.command, 120)}</pre>
        </div>
      ))}
      {rules.length > 0 && (
        <div data-command-log-rules className="flex flex-col gap-1">
          <p className="text-[11px] text-ink-tertiary">{t("codingLog.rules")}</p>
          <ul className="flex flex-col gap-1">
            {rules.map((rule) => (
              <li key={rule.id} data-command-log-rule={rule.id} className="flex min-w-0 items-center gap-2">
                <pre dir="ltr" className="m-0 min-w-0 flex-1 truncate font-mono text-[11.5px]" title={rule.command}>{rule.command}</pre>
                {onRemove && (
                  <ConfirmPill
                    disabled={removing !== null}
                    onConfirm={() => onRemove(rule)}
                    label={t(removing === rule.id ? "commandAllowlist.removing" : "commandAllowlist.remove")}
                    ariaLabel={t("commandAllowlist.removeAria", { command: rule.command })}
                    confirmLabel={t("common.confirmRemove")}
                  >
                    {removing === rule.id ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
                  </ConfirmPill>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className={cn("text-[11px] text-ink-tertiary")}>{t("codingLog.readOnly")}</p>
    </section>
  );
}

/** The card with the job's own rules read and removed through the server. */
export function JobCommandLog({ rows, live, botId, threadId }: { rows: readonly CodingRow[]; live: boolean; botId?: string; threadId?: string }) {
  const { rules, removing, remove } = useJobCommandRules(botId, threadId);
  return <CommandLogCard rows={rows} live={live} rules={rules} removing={removing} onRemove={(rule) => void remove(rule)} />;
}
