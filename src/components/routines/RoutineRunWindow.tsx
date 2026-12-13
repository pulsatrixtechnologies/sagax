// #2272 (JC, 2026-11-06): "open the details of a routine ... the equivalent
// of a bot to bot chat ... like it was before". A routine run opens as its
// own window over the bot's chat column: the ExchangeSheet shell of a
// bot-to-bot exchange (header pill, chat bubbles), the routine's instruction
// as the opening line, tool steps in the transcript, and what the run waits
// on pinned above. One conversation (#2081): no group thread, no Open
// thread; Stop stays on the run's card in the chat (#2096).
// [M-20261125-040] (JC, 2026-11-25: "Peux tu éviter de mettre le chat et
// remettre le close button et un bouton Continue in a chat et retire le X
// d'en haut du chat"): the sheet as it was before 0.8.52 (#2149 had given it
// the X at the top and left the chat's message bar under it). It covers the
// column, message bar included, has no X, and ends on one footer row:
// Continue in the conversation (the bot's one conversation, the report
// quoted in its message bar), then the Close Chat pill.
// A run older than the app's window is loaded by id (GET /api/routines?run=).
import { useEffect, useMemo, useState } from "react";
import { Loader2, MessageSquareText } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { Routine, RoutineRun } from "@/lib/routines";
import type { BotActivityDetail } from "@/lib/bot-activity";
import { routineRunPendingExchange, routineRunToExchange, routineRunExchangeMeta } from "@/lib/routine-run-exchange";
import { api, continueRoutineRunInConversation, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import type { RoutineRunCardReport } from "@/state/store/model";
import { createPinnedHold, PinnedHoldContext } from "@/lib/pinned-waiting";
import { useShowThreads } from "@/lib/thread-preferences";
import { ExchangeSheet } from "../BotExchangeChip";
import { PRIMARY_PILL } from "../SettingsPrimitives";
import { RunActivityState } from "./RunActivityState";
import { useWholeReport } from "./useWholeReport";
import { WaitingOnYou } from "../task/WaitingOnYou";
import type { WaitingItem } from "@/lib/use-waiting-cards";

/** #3581: `report` is the chat card's own report (its message's summary),
 * the window's fallback when the run's record is gone or holds less. */
export type RoutineRunWindowTarget = { runId: string; routineId?: string; botId?: string; report?: RoutineRunCardReport };

function fallbackBot(botId: string, routine: Routine | null): Bot {
  return { id: botId, name: routine?.bot?.name ?? t("routines.unavailableBot"), color: "blue" } as Bot;
}

function RoutineRunWindowSheet({ run: listed, cardReport, asked, routine, bot, bots, detail, detailError, reload, waiting, onClose, onStop }: {
  run: RoutineRun;
  cardReport?: string;
  asked: boolean;
  routine: Routine | null;
  bot: Bot;
  bots: readonly Bot[];
  detail: BotActivityDetail | null;
  detailError: boolean;
  reload: () => Promise<void>;
  waiting: readonly WaitingItem[];
  onClose: () => void;
  onStop: (runId: string) => void;
}) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const run = useWholeReport(listed, cardReport, asked);
  const live = ["queued", "running", "waiting"].includes(run.status);
  // Continue is the bot's own conversation; a team goal has none here.
  const canContinue = run.target === "bot";
  const openContinue = () => {
    continueRoutineRunInConversation(dispatch, bot, run, showThreads);
    onClose();
  };
  const exchange = useMemo(
    () => routineRunToExchange({ run, routine, bot, detail }),
    [run, run.output, run.report, run.status, run.error, routine, bot, detail],
  );
  const meta = (
    <span data-routine-run-meta>
      {routineRunExchangeMeta(run)}
      {live && <Loader2 size={12} className="ml-1.5 inline animate-spin text-accent motion-reduce:animate-none" aria-hidden="true" />}
    </span>
  );
  // What the run waits on, answerable here as in the conversation.
  // [M-20261125-040]: the sheet covers the chat's message bar and the
  // pinned card over it, so an ask that card holds is drawn here (#4204:
  // once on screen). The sheet's own hold, never written to, says so.
  const [hold] = useState(createPinnedHold);
  const items = run.redacted ? [] : waiting;
  const pinned = items.length > 0 ? (
    <div data-run-waiting>
      <PinnedHoldContext value={hold}>
        <WaitingOnYou
          items={items}
          threadId={run.threadId ?? ""}
          botFor={(id) => bots.find((candidate) => candidate.id === id) ?? (id === bot.id ? bot : undefined)}
          onCancel={() => onStop(run.id)}
        />
      </PinnedHoldContext>
    </div>
  ) : undefined;
  // The sheet's single footer row; ExchangeSheet adds the neutral Close
  // Chat pill at its end. `contents`: the button is an item of that row.
  const footer = canContinue ? (
    <div data-routine-run-actions className="contents">
      <button type="button" data-run-continue onClick={openContinue} className={cn(PRIMARY_PILL, "gap-1.5")}>
        <MessageSquareText size={13} aria-hidden="true" />
        {t("routineRun.continue")}
      </button>
    </div>
  ) : undefined;
  return (
    <ExchangeSheet
      run={exchange}
      pinned={pinned}
      footer={footer}
      bots={[...bots]}
      onClose={onClose}
      loadError={detailError && !detail}
      onRetry={() => { void reload(); }}
      meta={meta}
      testId="routine-run-window"
      ariaLabel={run.routineName}
    />
  );
}

export function RoutineRunWindow({ target, bots, onClose, onStop }: {
  target: RoutineRunWindowTarget;
  bots: readonly Bot[];
  onClose: () => void;
  /** The approval card's "cancel the turn" (the chat owns the run's Stop). */
  onStop: (runId: string) => void;
}) {
  const state = useStoreFields("routineRuns", "routines");
  const dispatch = useStoreDispatch();
  const run = state.routineRuns.find((candidate) => candidate.id === target.runId);
  const routineId = target.routineId ?? run?.routineId;
  const routine = state.routines.find((candidate) => candidate.id === routineId) ?? null;
  const botId = run?.botId ?? target.botId ?? routine?.bot?.id;
  const bot = (botId && bots.find((candidate) => candidate.id === botId)) || fallbackBot(botId ?? "", routine);
  // A run not in the app's window yet: load it by id, then the store has it.
  const [missing, setMissing] = useState<"loading" | "gone" | null>(run ? null : "loading");
  const [attempt, setAttempt] = useState(0);
  // #3581: this window read the run by id, its whole report with it
  const [loadedById, setLoadedById] = useState(false);
  useEffect(() => {
    if (run) { setMissing(null); return; }
    let live = true;
    setMissing("loading");
    api<{ runs?: RoutineRun[] }>(`/api/routines?run=${encodeURIComponent(target.runId)}`)
      .then(({ runs }) => {
        if (!live) return;
        if (Array.isArray(runs) && runs.length) {
          setLoadedById(true);
          dispatch({ type: "routineRunsLoaded", runs });
        } else setMissing("gone");
      })
      .catch(() => { if (live) setMissing("gone"); });
    return () => { live = false; };
  }, [run ? run.id : null, target.runId, attempt, dispatch]);

  // #3581: a run whose record is gone (the run log trimmed) still opens the
  // report its card holds: the window is whole from every entry.
  const cardReport = target.report?.text.trim();
  if (!run && missing === "gone" && cardReport) {
    const kept = {
      id: target.runId,
      routineId: routineId ?? "",
      routineName: routine?.name ?? "",
      botId: bot.id,
      target: "bot",
      status: "completed",
      scheduledFor: target.report!.at,
      output: cardReport,
    } as RoutineRun;
    return (
      <ExchangeSheet
        run={routineRunToExchange({ run: kept, routine, bot })}
        bots={[...bots]}
        onClose={onClose}
        testId="routine-run-window"
        ariaLabel={routine?.name}
      />
    );
  }

  if (!run) {
    return (
      <ExchangeSheet
        run={routineRunPendingExchange({ routineName: routine?.name ?? "", bot })}
        bots={[...bots]}
        onClose={onClose}
        loadError={missing === "gone"}
        onRetry={() => setAttempt((was) => was + 1)}
        meta={missing === "loading" ? <Loader2 size={12} className="inline animate-spin text-accent motion-reduce:animate-none" aria-hidden="true" /> : undefined}
        testId="routine-run-window"
        ariaLabel={routine?.name}
      />
    );
  }
  return (
    <RunActivityState key={run.id} run={run}>{({ detail, error, reload, waiting }) => (
      <RoutineRunWindowSheet
        run={run}
        cardReport={cardReport}
        asked={loadedById}
        routine={routine}
        bot={bot}
        bots={bots}
        detail={detail}
        detailError={error}
        reload={reload}
        waiting={waiting}
        onClose={onClose}
        onStop={onStop}
      />
    )}</RunActivityState>
  );
}
