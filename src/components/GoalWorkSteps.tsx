import { CheckCircle2, Circle, Loader2, Square, XCircle } from "lucide-react";
import type { GroupGoalStep, GroupGoalStepStatus } from "../../shared/group-goal-run";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { stepDuration } from "@/lib/step-label";
import type { LocaleKey } from "@/locales";

const STATUS = {
  completed: { label: "goalRun.status.completed", icon: CheckCircle2, tone: "text-success" },
  running: { label: "goalRun.status.working", icon: Loader2, tone: "text-accent motion-safe:animate-spin" },
  upcoming: { label: "goalRun.steps.upcoming", icon: Circle, tone: "text-ink-tertiary" },
  stopped: { label: "goalRun.status.stopped", icon: Square, tone: "text-ink-tertiary" },
  failed: { label: "goalRun.status.failed", icon: XCircle, tone: "text-danger" },
} satisfies Record<GroupGoalStepStatus, { label: LocaleKey; icon: typeof Circle; tone: string }>;

export function GoalWorkSteps({ steps }: { steps: GroupGoalStep[] }) {
  const total = new Set(steps.filter((step) => step.planned).map((step) => step.label)).size;
  const complete = new Set(steps.filter((step) => step.planned && step.status === "completed").map((step) => step.label)).size;
  const summary = total ? t("goalRun.steps.progress", { complete, total }) : undefined;
  return (
    <div className="mt-3">
      {summary && (
        <div className="mb-2">
          <p aria-live="polite" className="mb-1 text-[11.5px] tabular-nums text-ink-secondary">{summary}</p>
          <div role="progressbar" aria-label={summary} aria-valuenow={complete} aria-valuemin={0} aria-valuemax={total}
            className="h-1 overflow-hidden rounded-full bg-inset">
            <div className="h-full rounded-full bg-accent" style={{ width: `${complete / total * 100}%` }} />
          </div>
        </div>
      )}
      <ol aria-label={t("goalRun.steps.label")} className="space-y-0.5 rounded-xl bg-inset p-1.5">
        {steps.map((step) => {
          const { icon: Icon, tone, label } = STATUS[step.status];
          const duration = stepDuration(step.durationMs);
          return (
            <li
              key={step.id}
              data-goal-step={step.status}
              className={cn("flex items-start gap-2 rounded-lg px-2 py-1.5 text-[13px]", step.status === "running" && "bg-card")}
            >
              <Icon size={15} aria-hidden="true" className={cn("mt-0.5 shrink-0", tone)} />
              <div className="min-w-0 flex-1 break-words">
                <span className="sr-only">{t(label)}: </span>
                <span className={step.status === "upcoming" ? "text-ink-secondary" : "text-ink"}>{step.label}</span>
                {step.by && <p className="text-[11.5px] text-ink-secondary">{step.by}</p>}
              </div>
              {duration && <time dateTime={`PT${step.durationMs! / 1_000}S`} className="shrink-0 tabular-nums text-ink-secondary">{duration}</time>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
