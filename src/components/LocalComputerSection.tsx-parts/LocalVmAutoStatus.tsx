import { AlertTriangle, Loader2, Play, RefreshCw, RotateCcw } from "lucide-react";
import { activeLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { DANGER_PILL } from "../SettingsPrimitives";
import type { LocalVmAutoState } from "./types";

const AUTO_STEP_KEYS: Record<NonNullable<LocalVmAutoState["step"]>, LocaleKey> = {
  runtime: "vm.auto.starting.runtime",
  image: "vm.auto.starting.image",
  container: "vm.auto.starting.container",
  start: "vm.auto.starting.start",
};

const AUTO_PROBLEM_KEYS: Record<NonNullable<LocalVmAutoState["problem"]>, LocaleKey> = {
  no_runtime: "vm.auto.problem.no_runtime",
  runtime_stopped: "vm.auto.problem.runtime_stopped",
  foreign: "vm.auto.problem.foreign",
  unsupported: "vm.auto.problem.unsupported",
  image_failed: "vm.auto.problem.image_failed",
  start_failed: "vm.auto.problem.start_failed",
};

/** What the automatic care is doing, in one line; null when the state badge
 * already says it (idle, or running and ready). */
export function localVmAutoLabel(auto: LocalVmAutoState): string | null {
  switch (auto.phase) {
    case "checking":
      return t("vm.auto.checking");
    case "starting":
      return t(auto.step ? AUTO_STEP_KEYS[auto.step] : "vm.auto.starting.container");
    case "waiting":
      return t("vm.auto.waiting", {
        time: new Date(auto.nextRetryAt ?? Date.now()).toLocaleTimeString(activeLocale(), { hour: "2-digit", minute: "2-digit" }),
      });
    case "problem":
      return t(auto.problem ? AUTO_PROBLEM_KEYS[auto.problem] : "vm.auto.problem.start_failed");
    case "stopped":
      return t("vm.auto.stopped");
    default:
      return null;
  }
}

/** The person's way forward: their own Start after they stopped it, or a
 * Retry now instead of the next automatic attempt. Null while it works. */
export function localVmAutoAction(auto: LocalVmAutoState): "start" | "retry" | null {
  if (auto.phase === "stopped") return "start";
  if (auto.phase === "problem" || auto.phase === "waiting") return "retry";
  return null;
}

/** The automatic care's line in the state card: what it is doing, the
 * person's Start or Retry, and Reset. Nowhere (null) on a server where no
 * automatic care runs. */
export function LocalVmAutoStatus({ auto, perBot, busy, onEnsure, onReset }: {
  auto: LocalVmAutoState | null;
  perBot: boolean;
  /** A setup action, a policy save, or the ensure/reset itself is running. */
  busy: boolean;
  onEnsure: () => void;
  onReset: () => void;
}) {
  if (!auto) return null;
  const label = localVmAutoLabel(auto);
  const action = localVmAutoAction(auto);
  const working = auto.phase === "checking" || auto.phase === "starting";
  return (
    <div data-local-vm-auto className="mt-3 flex flex-wrap items-center gap-2">
      {label && (
        <span data-local-vm-auto-label className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-secondary">
          {working && <Loader2 size={12} className="shrink-0 animate-spin" />}
          {auto.phase === "problem" && <AlertTriangle size={12} className="shrink-0 text-warning" />}
          <span className="min-w-0">
            {label}
            {auto.detail && (auto.phase === "problem" || auto.phase === "waiting") ? ` · ${auto.detail}` : ""}
          </span>
        </span>
      )}
      {action && (
        <button
          type="button"
          data-local-vm-auto-action={action}
          aria-busy={busy}
          disabled={busy}
          onClick={onEnsure}
          className="ui-button ui-button-primary gap-1.5 font-medium disabled:opacity-50"
        >
          {action === "start" ? <Play size={12} /> : <RotateCcw size={12} />}
          {t(action === "start" ? "vm.auto.start" : "vm.auto.retry")}
        </button>
      )}
      <button
        type="button"
        data-local-vm-reset
        aria-busy={busy}
        disabled={busy}
        onClick={onReset}
        title={perBot ? t("vm.reset.confirmPerBot") : t("vm.reset.confirm")}
        className={DANGER_PILL}
      >
        <RefreshCw size={12} /> {t("vm.reset.action")}
      </button>
    </div>
  );
}
