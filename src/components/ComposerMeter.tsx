// The context and usage meter under the message box (owner 2026-11-25,
// M-20261125-070, M-20261125-072 to M-20261125-074, #5372), now the usage
// pill (owner 2026-11-26, M-20261126-095, M-20261126-096, M-20261126-099,
// M-20261126-106, M-20261126-108, #5406). It replaces the orange limit dot of
// the chat bar. One pill: a small shape of three measures and a named
// percentage always in sight, read without a hover:
//   the week and the short session, as a sum of every account that can serve
//   the bot (never the serving account alone: one full account says nothing
//   alarming while others take the turns over);
//   the share of the model's context window this conversation uses.
// The text names the context and the fuller account limit ("ctx 42% · wk 44%",
// "5h 20%") and says "back <day> <hour>" only when every account is blocked. A click opens the
// detail: one row per account (UsageAccountsDetail), the context's tokens
// with "Compact now", and the limit's actions only when everything is
// blocked ("Try again now" whenever the serving engine is held, as before the
// pill). The figures are read again when the detail opens and every minute
// while it stays open (D-20261125-014); who can serve is read when the detail
// opens, the last answer kept on screen meanwhile and if the read fails
// (#5421 review H2). Settings > Appearance chooses the shape, hides the pill,
// and hides the context indicator; no action is lost (#5421 review M3, M4):
// with the pill hidden the context keeps its own small ring and the pill
// itself comes back while the serving engine is held (its "Try again now",
// never the limit dot, M-20261125-070); with
// the context indicator hidden the detail keeps "Compact now", and with both
// hidden the ring comes back at 80% (the nearly-full warning). A measure with
// no data is absent. The named percentage stays in sight in a narrow window.
// With no plan window for the engine (an API key account, a plan read that
// failed), the pill still shows whenever the dot did: it draws from the
// engine's own limit, with its line and its actions (#5372 review).
// Never a banner above the chat. The rules are src/lib/usage-pill.ts and
// src/lib/composer-meter.ts; the pill itself is UsagePill.tsx, reusable
// outside the chat bar.
import { useAccountIdentity } from "@/lib/use-account-identity";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useAutoModelStatus } from "@/lib/auto-model-preview";
import { contextHalf } from "@/lib/composer-meter";
import { CONTEXT_WARNING_PERCENT } from "@/lib/context-warning";
import { engineName, useEngineLimits } from "@/lib/limit-resets";
import { toggleUsageFavorite, useUsageFavorite } from "@/lib/usage-favorite";
import { contextDetail } from "@/lib/usage";
import { rowsForEngine, weeklyLimitNotice } from "@/lib/usage-notices";
import { servingAccounts, usagePill, type UsageAccount } from "@/lib/usage-pill";
import { contextIndicator, usagePillInBar, usagePillShape, type UsagePillShape } from "@/lib/usage-pill-preferences";
import type { Bot } from "@/state/store";
import type { AutoModelPreview } from "../../shared/auto-model";
import { AnchoredPopover, useAnchoredDismissRoot } from "./AnchoredPopover";
import { usePlanRows } from "./ChatUsageNotices";
import { useCompact } from "./ContextWarning";
import { EngineLimitActions, useEngineLimitDetail } from "./LimitResetContinue";
import type { PlanUsageViewProps } from "./PlanUsage";
import { UsageAccountsDetail } from "./UsageAccountsDetail";
import { RollingNumber } from "./RollingNumber";
import { UsagePill, usagePillLabel } from "./UsagePill";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE } from "./menu-look";

const RING = 14;
const RADIUS = 5.25;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** A small ring that fills clockwise from the top, in the current ink. */
function MeterRing({ percent }: { percent: number }) {
  const share = Math.max(0, Math.min(100, percent)) / 100;
  return (
    <svg data-meter-ring="" aria-hidden="true" width={RING} height={RING} viewBox={`0 0 ${RING} ${RING}`} fill="none" className="shrink-0">
      <circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke="currentColor" strokeOpacity={0.25} strokeWidth={2} />
      <circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="rolling-meter"
        strokeDasharray={`${share * CIRCUMFERENCE} ${CIRCUMFERENCE}`} transform={`rotate(-90 ${RING / 2} ${RING / 2})`} />
    </svg>
  );
}

const HALF = "flex h-full items-center gap-1.5 whitespace-nowrap rounded-full px-2 tabular-nums outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-expanded:bg-hover";
/** The words fold away in a narrow window: the shape stays. */
const FIGURE = "@max-[22rem]/composer:hidden";
const DETAIL = cn(MENU_SURFACE, MENU_FIT_ROW, "overflow-y-auto max-w-[min(320px,calc(100vw-16px))]");
/** The usage detail holds the accounts table, at the account menu's width. */
const USAGE_DETAIL = "w-[min(400px,calc(100vw-16px))] max-w-none";

export type MeterHalf = "context" | "usage";

export interface ComposerMeterViewProps {
  /** Absent: no context measure. `detail`: "Context 84k (42% of 200k)". */
  context?: { percent: number; detail: string | null };
  /** Absent, or with no account: no usage pill. */
  usage?: {
    /** Every account that can serve the bot (servingAccounts). */
    accounts: readonly UsageAccount[];
    /** The accounts' star (the plan the account menu's Usage row shows). */
    favorite?: PlanUsageViewProps["favorite"];
    /** The engine's own limit sentence, when its figure comes from the limit
     * report and not from a plan window. */
    line?: string | null;
    /** False until the server has said who can serve the bot: nothing is
     * called blocked meanwhile (#5421 review H2). Absent: known. */
    poolKnown?: boolean;
  };
  /** The person's choices (Settings > Appearance): the pill in the message
   * bar, its shape, the context indicator. Absent: shown, circles, shown. */
  pill?: boolean;
  shape?: UsagePillShape;
  contextShown?: boolean;
  now?: number;
  /** The detail's actions, drawn by the owner: Compact now; the limit's
   * actions (shown only when every account is blocked); "Try again now" of
   * the serving engine's hold (shown whenever the owner gives it). */
  contextActions?: ReactNode;
  usageActions?: (close: () => void) => ReactNode;
  releaseAction?: (close: () => void) => ReactNode;
  /** A detail opened or closed (the owner reads its figures again). */
  onOpenChange?: (open: MeterHalf | null) => void;
  /** Tests and the gallery: render with a detail open. */
  initialOpen?: MeterHalf | null;
}

/** The pill and its details, without a store: every figure comes from its owner. */
export function ComposerMeterView({ context, usage, pill = true, shape = "circles", contextShown = true, now, contextActions, usageActions, releaseAction, onOpenChange, initialOpen = null }: ComposerMeterViewProps) {
  const [open, setOpenState] = useState<MeterHalf | null>(initialOpen);
  const rootRef = useRef<HTMLSpanElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const dismissRoot = useAnchoredDismissRoot(rootRef, detailRef);
  const changed = useRef(onOpenChange);
  changed.current = onOpenChange;
  const setOpen = (next: MeterHalf | null) => {
    setOpenState(next);
    changed.current?.(next);
  };

  // the pill's third measure, only while the person shows the context
  const measured = contextShown ? context : undefined;
  const values = pill && usage?.accounts.length ? usagePill({ accounts: usage.accounts, context: measured?.percent ?? null, now, poolKnown: usage.poolKnown }) : null;
  // accounts with no figure and nothing blocked: nothing to say, no pill; a
  // hold of the serving engine always has its pill (its Try again now)
  const usageShown = values && (values.named || values.blocked || values.freeEngine || releaseAction) ? values : null;
  // the context's own ring, only while the pill does not carry it; hidden by
  // the person, it still comes back once the context is nearly full, so
  // Compact now stays one click away (#5421 review M4)
  const ringContext = contextShown || (context && context.percent >= CONTEXT_WARNING_PERCENT) ? context : undefined;
  const contextAlone = usageShown ? undefined : ringContext;
  const shown = open === "context" ? (contextAlone ? "context" : null) : open === "usage" ? (usageShown ? "usage" : null) : null;
  const contextAria = contextAlone ? t("composer.meter.contextAria", { percent: contextAlone.percent }) : "";
  const usageAria = usageShown ? t("usagePill.aria", { text: usagePillLabel(usageShown, Boolean(measured)) }) : "";
  const close = () => {
    if (detailRef.current?.contains(document.activeElement)) {
      rootRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus({ preventScroll: true });
    }
    setOpen(null);
  };
  usePopoverDismiss(Boolean(shown), dismissRoot, close);
  useLayoutEffect(() => {
    if (shown) detailRef.current?.focus({ preventScroll: true });
  }, [shown]);
  if (!usageShown && !contextAlone) return null;
  // the context's tokens in the detail while the person shows the context;
  // Compact now always (#5421 review M4)
  const contextLine = measured?.detail ?? null;
  return (
    <span ref={rootRef} data-composer-meter="" role="group" aria-label={t("composer.meter.aria")} className="relative flex items-center">
      <span className="flex h-6 items-center rounded-full border border-hairline/40 text-[12px] leading-4 text-ink-secondary">
        {contextAlone && (
          <button type="button" data-composer-meter-half="context" aria-haspopup="dialog" aria-expanded={shown === "context"}
            aria-label={contextAria} title={contextAria}
            onClick={() => setOpen(open === "context" ? null : "context")}
            className={HALF}>
            <MeterRing percent={contextAlone.percent} />
            {/* #7162: a bare "{percent}%" here was the same spot as the account limit */}
            <span className={FIGURE}><RollingNumber value={t("usagePill.context", { percent: contextAlone.percent })} /></span>
          </button>
        )}
        {usageShown && (
          <button type="button" data-composer-meter-half="usage" data-tone={usageShown.tone} aria-haspopup="dialog" aria-expanded={shown === "usage"}
            aria-label={usageAria} title={usageAria}
            onClick={() => setOpen(open === "usage" ? null : "usage")}
            className={HALF}>
            {/* M-20261126-099: the named percentage stays in sight, narrow or not */}
            <UsagePill values={usageShown} shape={shape} showContext={Boolean(measured)} />
          </button>
        )}
      </span>
      {shown && (
        <AnchoredPopover anchorRef={rootRef} popoverRef={detailRef} side="top" align="end" gap={6}
          role="dialog" tabIndex={-1} aria-label={shown === "context" ? contextAria : usageAria}
          data-composer-meter-detail={shown} className={cn(DETAIL, shown === "usage" && USAGE_DETAIL)}>
          {shown === "context" && contextAlone && (
            <>
              {contextAlone.detail && <p className="px-2 py-1 tabular-nums">{contextAlone.detail}</p>}
              {contextActions}
            </>
          )}
          {shown === "usage" && usageShown && usage && (
            <>
              <UsageAccountsDetail accounts={usage.accounts} favorite={usage.favorite} />
              {usage.line && <p data-composer-meter-limit="" className="px-2 py-1 tabular-nums">{usage.line}</p>}
              {context && (contextLine || contextActions) && (
                <div data-composer-meter-context="" className="flex min-h-8 items-center gap-2 border-t border-hairline/40 pt-1">
                  {contextLine && <p className="min-w-0 flex-1 px-2 text-[13px] tabular-nums text-ink-secondary">{contextLine}</p>}
                  {contextActions && <span className={cn("shrink-0", !contextLine && "ml-auto")}>{contextActions}</span>}
                </div>
              )}
              {usageShown.blocked ? usageActions?.(close) : releaseAction?.(close)}
            </>
          )}
        </AnchoredPopover>
      )}
    </span>
  );
}

/** The names the server gives the engines of its answer ("Claude Code",
 * "Ollama"), for an engine the limit report does not name. */
function labelsOf(preview: AutoModelPreview | null): Map<string, string> {
  const labels = new Map<string, string>();
  if (!preview) return labels;
  // an older or partial answer may lack a list: none is required here
  const modes = Object.values(preview.modes ?? {}).flatMap((mode) => [mode?.pick, ...(mode?.team ?? [])]);
  const entries = [...(preview.chain ?? []), ...(preview.excluded ?? []), ...(preview.backups ?? []), ...modes];
  for (const entry of entries) if (entry?.instanceId && entry.engineLabel && !labels.has(entry.instanceId)) labels.set(entry.instanceId, entry.engineLabel);
  return labels;
}

/** The meter of one conversation: its readings, from the store and the server. */
export function ComposerMeter({ bot, threadId }: { bot: Bot; threadId: string }) {
  const [open, setOpen] = useState<MeterHalf | null>(null);
  const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
  const own = threadId === bot.threadId;
  const context = contextHalf(task?.usage, own ? bot.messages : []);
  const pillOn = usagePillInBar.use() === "on";

  // the engine this conversation really runs on (Auto resolved): the one marked as serving
  const selection = bot.modelSelection;
  const engine = (selection.auto === true ? task?.autoModel?.instanceId : undefined) ?? selection.instanceId;
  const limits = useEngineLimits();
  const limit = limits.find((candidate) => candidate.engine === engine);
  // #5421 review M3: hidden, the pill still comes back while the serving
  // engine is held, so its "Try again now" stays in the bar; the meter stays
  // the bar's only usage surface (M-20261125-070: no limit dot), as the
  // context ring comes back once the context is nearly full
  const pill = pillOn || Boolean(limit?.held);
  const rows = usePlanRows(open === "usage");
  // who can serve this conversation: the usage-limit takeover's own pool (no
  // second verdict), read again when the detail opens with the last answer
  // kept meanwhile; a model chosen by hand is another pool (#5421 review H3)
  const preview = useAutoModelStatus(bot.id, threadId, pill, selection.auto === true ? "auto" : selection.instanceId, open === "usage");
  const labels = labelsOf(preview);
  const identity = useAccountIdentity();
  const accounts = servingAccounts({ rows, serves: preview?.serves, engine, driver: limit?.driver, limits, engineName: (id) => labels.get(id) ?? engineName(id), identity });
  const detail = useEngineLimitDetail({ limit, weekly: weeklyLimitNotice(rowsForEngine(rows, engine, limit?.driver)), botId: bot.id, threadId, messages: own ? bot.messages : undefined });
  // the serving engine has no plan window: its figure is its own limit's, said by its line
  const serving = accounts.find((account) => account.serving);
  const fromLimit = Boolean(serving && !serving.row && detail.near);
  const compact = useCompact();
  const favorite = useUsageFavorite();
  return (
    <ComposerMeterView
      context={context ? { percent: context.percent, detail: task?.usage ? contextDetail(task.usage) : null } : undefined}
      usage={accounts.length ? { accounts, favorite: { id: favorite, onToggle: toggleUsageFavorite }, line: fromLimit ? detail.line : null, poolKnown: preview !== null } : undefined}
      pill={pill}
      shape={usagePillShape.use()}
      contextShown={contextIndicator.use() === "on"}
      onOpenChange={setOpen}
      contextActions={own ? (
        <button type="button" data-composer-meter-compact="" disabled={Boolean(bot.busy) || compact.pending}
          title={bot.busy ? t("contextWarning.busy") : undefined}
          onClick={() => compact.run(`/api/bots/${bot.id}/compact`, { threadId })}
          className={cn(MENU_ROW, "disabled:cursor-not-allowed disabled:opacity-50")}>
          {compact.pending ? t("contextWarning.compacting") : t("contextWarning.compactNow")}
        </button>
      ) : undefined}
      usageActions={(close) => <EngineLimitActions detail={detail} botId={bot.id} onDone={close} />}
      releaseAction={limit?.held ? (close) => <EngineLimitActions detail={detail} botId={bot.id} onDone={close} only="release" /> : undefined}
    />
  );
}
