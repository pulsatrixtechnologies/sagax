// One stretch of a bot's work, between two visible messages, as a single
// quiet row: "Worked 2m 53s", the duration only, like "Thought 2s" in Grok
// (the tools and failures are spoken by VoiceOver and seen once open). It opens to the steps
// in order, each on a row of the same kind; the same step repeated back to
// back reads once with a count ("Read a file ×3") and opens to each call.
// A turn's notes sit among the steps where they were written (#3581: in a
// person's chat only the answer stays a bubble). With Tool calls hidden the
// row is still drawn and opens to the notes alone.
//
// While the turn still runs, the row says "Working" (the words shimmer like
// "Thinking"); the working line under the transcript names the step. The
// steps never pile up.
// Collapsed by default. A search hit inside opens it, and it stays open
// once the person has opened it.
import { useContext, type ReactNode } from "react";
import { Wrench } from "lucide-react";
import { LiveToolsContext } from "@/hooks/use-live-tool-ids";
import { toolClockDuration, useToolClock } from "@/hooks/use-tool-clock";
import { t } from "@/lib/i18n";
import { ToolStateIcon } from "./ToolActivity";
import type { Message } from "@/state/store";
import { describeRun } from "@/lib/activity-runs";
import { mergeSteps, stepGroupWords, summarizeSteps, type StepEntry } from "@/lib/step-group";
import { stepDuration, type StepNameOf } from "@/lib/step-label";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { StepBoundary, stepFallbackText, stepIdOf } from "./MessageBoundary";
import { StepRow } from "./StepRow";

export function ActivityRun({
  messages,
  elapsedMs,
  cardStartedAt,
  focusedId,
  nameOf,
  renderStep,
  renderMessage,
  live = false,
  toolCard = false,
}: {
  messages: Message[];
  /** how long the bot worked, when known */
  elapsedMs?: number;
  cardStartedAt?: number;
  /** a search hit: the group, and the merged row holding it, open */
  focusedId?: string | null;
  nameOf?: StepNameOf;
  /** one tool step's own row, as the transcript that owns it draws it */
  renderStep: (message: Message) => ReactNode;
  /** anything else in the group (a turn's narration) */
  renderMessage?: (message: Message) => ReactNode;
  /** the turn this row folds still runs: "Working", even between two steps */
  live?: boolean;
  toolCard?: boolean;
}) {
  if (toolCard) return <ToolCallGroup messages={messages} elapsedMs={elapsedMs} startedAt={cardStartedAt} focusedId={focusedId} nameOf={nameOf} renderStep={renderStep} live={live} />;
  const summary = summarizeSteps(messages);
  const words = stepGroupWords(summary, elapsedMs, live);
  const narrated = messages.some((message) => message.kind !== "activity");
  const hit = Boolean(focusedId) && messages.some((message) => message.id === focusedId);
  return (
    <div className="flex justify-start" data-testid="activity-run" data-live={words.phase === "running" ? "true" : undefined}>
      <StepRow
        label={words.label}
        phase={words.phase}
        title={summary.tools ? describeRun(messages) : undefined}
        ariaLabel={words.ariaLabel}
        forceOpen={hit}
        wide={narrated}
        quietChevron
      >
        {() => (
          <div className="flex flex-col gap-0.5 py-0.5">
            {mergeSteps(messages, nameOf).map((entry) => {
              if (entry.kind === "message") return <div key={entry.id} className="contents">{renderMessage?.(entry.message)}</div>;
              if (entry.messages.length === 1) {
                const step = entry.messages[0]!;
                return (
                  <div key={entry.id} className="contents">
                    <StepBoundary stepId={stepIdOf(step)} fallbackText={stepFallbackText(step)}>
                      {renderStep(step)}
                    </StepBoundary>
                  </div>
                );
              }
              return <RepeatedStep key={entry.id} entry={entry} focusedId={focusedId} renderStep={renderStep} />;
            })}
          </div>
        )}
      </StepRow>
    </div>
  );
}

/** The same call made back to back: one row with its count, opening to each. */
function RepeatedStep({ entry, focusedId, renderStep, card = false }: {
  entry: Extract<StepEntry, { kind: "steps" }>;
  focusedId?: string | null;
  renderStep: (message: Message) => ReactNode;
  /** a row of the live tool card, in that card's own look */
  card?: boolean;
}) {
  const label = `${entry.label} ×${entry.messages.length}`;
  // in the card the row is named, timed and opened as a single call's row is
  // (ToolActivity); a failed group opens so each call's error shows
  const status = t(entry.phase === "failed" ? "toolDetail.failed" : entry.phase === "unverified" ? "toolDetail.unverified" : entry.phase === "running" ? "toolDetail.running" : "toolDetail.completed");
  return (
    <StepRow
      testId="activity-run-repeat"
      label={label}
      ariaLabel={card ? t("toolDetail.label", { name: [label, entry.target].filter(Boolean).join(" · "), status }) : undefined}
      autoOpen={card && entry.phase === "failed"}
      target={entry.target}
      phase={entry.phase}
      tone={card ? "tool-call" : undefined}
      icon={card ? <ToolStateIcon phase={entry.phase} /> : undefined}
      duration={card ? toolClockDuration(entry.durationMs) : stepDuration(entry.durationMs)}
      forceOpen={Boolean(focusedId) && entry.messages.some((message) => message.id === focusedId)}
    >
      {() => (
        <div className="flex flex-col gap-0.5 py-0.5">
          {entry.messages.map((message) => (
            <div key={message.id} className="contents">
              <StepBoundary stepId={stepIdOf(message)} fallbackText={stepFallbackText(message)}>
                {renderStep(message)}
              </StepBoundary>
            </div>
          ))}
        </div>
      )}
    </StepRow>
  );
}

// The transcript includes time between notes. Without those boundaries (for
// example in the gallery), measure the span, counting overlapping calls once.
function cardElapsed(messages: Message[], elapsedMs?: number, startedAt?: number, now?: number) {
  const start = startedAt ?? messages.reduce((first, step) => Math.min(first, step.at), Infinity);
  let end = now;
  for (const step of messages) {
    const duration = step.tool?.durationMs;
    if (duration !== undefined && Number.isFinite(duration) && duration >= 0) {
      end = Math.max(end ?? start, step.at + duration);
    }
  }
  if (end === undefined) return elapsedMs;
  return Math.max(0, elapsedMs ?? 0, end - start);
}

function ToolCallGroup({ messages, elapsedMs, startedAt, focusedId, nameOf, renderStep, live }: {
  nameOf?: StepNameOf;
  elapsedMs?: number;
  startedAt?: number;
  messages: Message[];
  focusedId?: string | null;
  renderStep: (message: Message) => ReactNode;
  live: boolean;
}) {
  const liveTools = useContext(LiveToolsContext);
  // #9901: a layout that counts the same call made back to back (mergeSteps,
  // the rule of the older folds); a call still running keeps its own row.
  const counted = useInterfaceLayout().repeatedCalls === "counted";
  const entries: StepEntry[] = counted
    ? mergeSteps(messages, nameOf)
    : messages.map((message) => ({ kind: "message", id: message.id, message }));
  const { tools, failed } = summarizeSteps(messages);
  const isRunning = (message: Message) => message.tool?.ok === undefined &&
    (liveTools.has(message.id) || (live && message.turnId === undefined));
  const running = messages.some(isRunning);
  const working = live || running;
  const now = useToolClock(working);
  const settled = messages.filter((message) => message.tool?.ok !== undefined).length;
  const elapsed = cardElapsed(messages, elapsedMs, startedAt, working ? now : undefined);
  const label = working
    ? t("chat.activity.working")
    : t(tools === 1 ? "step.turn.used.one" : "step.turn.used.many", { count: tools });
  const progress = working ? t("step.turn.progress", { done: settled, count: tools }) : undefined;
  const errors = failed ? t(failed === 1 ? "step.turn.failed.one" : "step.turn.failed.many", { count: failed }) : undefined;
  const summary = [progress, errors].filter(Boolean).join(" · ");

  return (
    <div className="tool-call-card @container mb-1 min-w-0 w-full rounded-xl border border-hairline/60 bg-inset" data-testid="activity-run" data-tool-card data-live={working ? "true" : undefined}>
      <StepRow
        tone="tool-group"
        label={label}
        ariaLabel={summary ? `${label} · ${summary}` : label}
        target={summary || undefined}
        duration={toolClockDuration(elapsed)}
        icon={working ? <ToolStateIcon phase="running" /> : <Wrench size={15} aria-hidden="true" className="text-ink-tertiary" />}
        phase={working ? "running" : "done"}
        autoOpen={working || settled !== tools || failed > 0}
        forceOpen={Boolean(focusedId && messages.some((message) => message.id === focusedId))}
      >
        {() => (
          <ol className="m-0 list-none divide-y divide-hairline/40 border-t border-hairline/60 p-0 pb-1" role="list">
            {entries.map((entry) => {
              const only = entry.kind === "message" ? entry.message : entry.messages.length === 1 ? entry.messages[0]! : null;
              return (
                <li key={entry.id} className="min-w-0">
                  {only ? (
                    <StepBoundary stepId={stepIdOf(only)} fallbackText={stepFallbackText(only)}>
                      {renderStep(only)}
                    </StepBoundary>
                  ) : entry.kind === "steps" && <RepeatedStep entry={entry} focusedId={focusedId} renderStep={renderStep} card />}
                </li>
              );
            })}
          </ol>
        )}
      </StepRow>
    </div>
  );
}
