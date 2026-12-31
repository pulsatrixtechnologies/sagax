// The message bar's context and plan limits (#10385, M-20261223-023,
// M-20261223-082), in place of the usage pill (#5372, #5406). Two elements of
// the bar's zone, each the person's to move and to hide [M-20261220-058]:
//   ContextMeter ("context"): a ring, the share of the model's window this
//     conversation uses, and its panel;
//   PlanMeter ("usage"): the limits of every account that can serve the bot
//     [M-20261130-015], a ring in a square and its panel.
// A layout with two rings (Claude) draws both. The others draw one ring while
// the two stand side by side: it shows this conversation, or the plan once
// the plan presses more, with words from 75% where the bar has room, and it
// opens one panel for both; moved apart, each has its own.
// The ring stands for the account that serves the conversation, never another:
// while that one refuses work and another is free, it says who takes over, by
// name when the server sends its pick (#10414), else without one. Who can
// serve and who refuses are the server's words (lib/usage-pill.ts, #5421):
// nothing is called blocked until it has said who can serve. Every account
// that can serve is listed, its figures absent when they were not read.
// The figures are read again when a panel opens and every minute while it
// stays open (D-20261125-014), the last answer kept meanwhile.
// No action is lost, in any layout and whichever of the two is hidden in the
// Customize mode or off in Settings: "Try again now" while the serving engine
// is held, the other limit actions once every account is blocked, in the
// context's panel when the plan has no ring; Compact now in the plan's panel
// while the context has no ring, and the ring back at 80% (#5421 review M3,
// M4). Never a banner above the chat, never the limit dot (M-20261125-070).
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

import { useAutoModelRead } from "@/lib/auto-model-preview";
import { cn } from "@/lib/cn";
import { atTime, contextHalf, contextMeterTone, contextTip, lastCompaction, meterWords, planLead, planPresses, planShare, planTip, unmeasuredBecause } from "@/lib/composer-meter";
import { CONTEXT_WARNING_PERCENT } from "@/lib/context-warning";
import { activeLocale, documentLanguage, t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { engineName, useEngineLimits } from "@/lib/limit-resets";
import { listedPlanRows } from "@/lib/plan-usage";
import { formatRelative } from "@/lib/record-card-format";
import { useAccountIdentity } from "@/lib/use-account-identity";
import { rowsForEngine, weeklyLimitNotice } from "@/lib/usage-notices";
import { toggleUsageFavorite, useUsageFavorite } from "@/lib/usage-favorite";
import { servingAccounts, takingOver, usagePill } from "@/lib/usage-pill";
import { contextIndicator, usagePillInBar } from "@/lib/usage-pill-preferences";
import { viewerLocalBotSettings } from "@/lib/viewer-bot-overrides";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { AutoModelPreview } from "../../shared/auto-model";
import { usePlanRead } from "./ChatUsageNotices";
import { INK, Ring } from "./composer-meter/meter-parts";
import { MeterButton, type MeterHalf } from "./composer-meter/MeterButton";
import { MeterPanel, PlanPanel, planSpeaks, planStops, type MeterFacts } from "./composer-meter/panels";
import "./composer-meter/composer-meter.css";
import { contextBreakdown, measuredBuckets, turnServers } from "./dev-pods/context-breakdown";
import { EngineLimitActions, useEngineLimitDetail } from "./LimitResetContinue";
import { useCompact } from "./useCompact";

/** Which of the two the bar draws, and how they stand. */
export interface MeterPlaces {
  context: boolean;
  plan: boolean;
  /** Side by side: a layout with one ring draws them as one. */
  paired: boolean;
  /** The Customize mode: each shows on its own, even with nothing to say, and no panel opens. */
  customizing?: boolean;
}

interface MeterState {
  facts: MeterFacts;
  /** Red from 90% already (the two rings' reference). */
  strict: boolean;
  /** This conversation's ring is drawn. */
  ring: boolean;
  /** Its own figure is shown (a layout may leave a rounded zero out). */
  chat: boolean;
  /** The plan's own ring is drawn. */
  plan: boolean;
  previewPlan: boolean;
  /** The plan is in the context ring's panel. */
  folded: boolean;
  /** Settings > Appearance: the plan's limits are switched off (#10518 A). */
  switchedOff: boolean;
  open: MeterHalf | null;
  setOpen: (open: MeterHalf | null) => void;
}

const MeterContext = createContext<MeterState | null>(null);

/** The plan's seat is drawn (#10518 A): its ring, the one ring folded of the
 * two, or the switch on. Switched off with nothing to bring it back, the plan
 * draws no seat and takes nothing out of the bar with it. */
export function usePlanSeat(): boolean {
  const state = useContext(MeterContext);
  return !state || state.plan || state.folded || !state.switchedOff;
}

/** Draws nothing: gives the two elements below it their figures and their one open panel. */
export function MeterScope({ facts, places, planOn = true, contextOn = true, onOpenChange, initialOpen = null, children }: {
  facts: MeterFacts;
  places: MeterPlaces;
  /** Settings > Appearance: the plan, the context. */
  planOn?: boolean;
  contextOn?: boolean;
  onOpenChange?: (open: MeterHalf | null) => void;
  /** Tests and the gallery: start with a panel open. */
  initialOpen?: MeterHalf | null;
  children: ReactNode;
}) {
  const { meter, hideZeroContext } = useInterfaceLayout().composer;
  const [open, setOpenState] = useState<MeterHalf | null>(initialOpen);
  const setOpen = useCallback((next: MeterHalf | null) => {
    setOpenState(next);
    onOpenChange?.(next);
  }, [onOpenChange]);
  const customizing = Boolean(places.customizing);
  const speaks = planSpeaks(facts);
  const plan = places.plan && planOn;
  // hidden, the plan still comes back in the context ring's panel while it stops the work
  const back = !plan && planStops(facts);
  // hidden in Settings, the context's ring still comes back then, and once it is nearly full
  const wanted = places.context && (contextOn || back || (facts.context?.percent ?? 0) >= CONTEXT_WARNING_PERCENT);
  // a layout with two rings draws the context's once there is something to say: a measure,
  // or when the conversation was last compacted (Claude, #10941)
  const chat = !(hideZeroContext && (meter === "two" ? !facts.context?.percent && !facts.compacted : facts.context?.percent === 0));
  const together = meter === "one" && places.paired && wanted && plan;
  const state: MeterState = {
    facts,
    strict: meter === "two",
    ring: wanted && (customizing || chat || back || (together && speaks)),
    chat,
    plan: plan && (customizing || (speaks && !together)),
    previewPlan: customizing && (!speaks || together),
    folded: !customizing && (together || back),
    switchedOff: !planOn,
    open: customizing ? null : open,
    setOpen,
  };
  return <MeterContext.Provider value={state}>{children}</MeterContext.Provider>;
}

const GHOST = "flex h-7 min-w-7 items-center justify-center rounded-full transition-colors hover:bg-hover aria-expanded:bg-hover";

/** Where the words fit beside the ring: a layout whose controls have their own
 * line, one line with the model's name in it, one line without. Read on the
 * box's width; outside the box (a row above or under it) there is room. */
function wordsRoom({ row, model }: { row: string; model: string }): [string, string] {
  if (row === "stacked" && model !== "bar") return ["@min-[18rem]/composer:pl-1.5 @min-[18rem]/composer:pr-2.5", "@min-[18rem]/composer:inline"];
  if (model === "bar") return ["@min-[42rem]/composer:pl-1.5 @min-[42rem]/composer:pr-2.5", "@min-[42rem]/composer:inline"];
  return ["@min-[35rem]/composer:pl-1.5 @min-[35rem]/composer:pr-2.5", "@min-[35rem]/composer:inline"];
}

/** This conversation's ring, empty until the first measure. `align`: the side of the box it stands at. */
export function ContextMeter({ align = "end" }: { align?: "start" | "end" }) {
  const state = useContext(MeterContext);
  const { composer } = useInterfaceLayout();
  if (!state?.ring) return null;
  const { facts, strict, folded, chat, open, setOpen } = state;
  const { context, accounts, values } = facts;
  const one = composer.meter === "one";
  const lead = folded && planSpeaks(facts) ? planLead(accounts, values, strict) : null;
  const onPlan = lead !== null && (planPresses(lead, context, strict, facts.unmeasured === "never"));
  const pending = Boolean(facts.compact?.pending);
  const tone = onPlan ? lead.tone : contextMeterTone(context, strict);
  const percent = onPlan ? planShare(lead) : context?.percent ?? 0;
  const backAt = values?.backAt ?? null;
  const lines = lead ? planTip(lead, accounts, backAt) : [];
  const limits = lines.join(" · ");
  const reading = pending ? t("contextWarning.compacting") : chat ? contextTip(context) : "";
  // the plan's lines join the conversation's while another account takes over
  const tip = (onPlan || !reading ? lines : lead?.relay ? [reading, ...lines] : [reading]).join("\n");
  const words = one && !pending ? meterWords(lead, onPlan, context, backAt) : "";
  const [pill, shown] = wordsRoom(composer);
  const close = () => setOpen(null);
  return (
    <MeterButton name="context" tone={tone} label={[words, ...(onPlan ? [limits, reading] : [reading, limits])].filter(Boolean).join(". ")} tip={tip}
      panelLabel={folded ? t("composer.meter.aria") : t("model.settings.context")} width={one ? 400 : 380} align={align} className={cn(GHOST, words && pill)}
      open={open === "context"} onOpen={(next) => setOpen(next ? "context" : null)}
      panel={() => <MeterPanel facts={facts} one={one} strict={strict} chat={chat} plan={folded} lead={lead} planFirst={onPlan} close={close} />}>
      <Ring percent={percent} tone={tone} pending={pending} />
      {words && <span data-meter-words="" className={cn("meter-words ml-1.5 hidden whitespace-nowrap text-[13px] leading-none", shown, INK[tone])}>{words}</span>}
    </MeterButton>
  );
}

/** The plan's ring, in its rounded square. */
export function PlanMeter({ align = "end" }: { align?: "start" | "end" }) {
  const state = useContext(MeterContext);
  if (!state?.plan) return null;
  const { facts, strict, ring, open, setOpen } = state;
  const lead = planLead(facts.accounts, facts.values, strict);
  const lines = lead ? planTip(lead, facts.accounts, facts.values?.backAt ?? null) : [t("composer.meter.noPlan")];
  const tone = lead?.tone ?? "quiet";
  return (
    <MeterButton name="usage" tone={tone} label={lines.join(" · ")} tip={lines.join("\n")} panelLabel={t("composer.meter.planLimits")} width={380} align={align}
      className={cn("flex size-7 items-center justify-center rounded-[9px] border border-ink/15 bg-ink/[0.06] transition-colors hover:bg-hover aria-expanded:bg-hover", state.previewPlan && "meter-preview")}
      open={open === "usage"} onOpen={(next) => setOpen(next ? "usage" : null)}
      panel={() => <PlanPanel facts={facts} strict={strict} compact={!ring} close={() => setOpen(null)} />}>
      <Ring percent={planShare(lead)} tone={tone} size={16} />
    </MeterButton>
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

const NO_MESSAGES: Bot["messages"] = [];
const resumeText = (at: number) => t("composer.meter.resume", { when: atTime(at) });

/** The accounts' half of the facts: who can serve, what they say, the actions. */
function usePlanFacts(bot: Bot, threadId: string, live: boolean, planOn: boolean) {
  const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
  const own = threadId === bot.threadId;
  // the engine this conversation really runs on (Auto resolved): the one marked as serving
  const selection = bot.modelSelection;
  const engine = (selection.auto === true ? task?.autoModel?.instanceId : undefined) ?? selection.instanceId;
  const limits = useEngineLimits();
  const limit = limits.find((candidate) => candidate.engine === engine);
  // switched off or hidden, who can serve is still read once the serving
  // engine refuses work: whether every account does decides what comes back
  const asked = planOn || Boolean(limit?.blocked || limit?.held);
  const { rows, reading, again: readPlan } = usePlanRead(live, undefined, listedPlanRows);
  // who can serve this conversation: the usage-limit takeover's own pool (no
  // second verdict), read again when a panel opens with the last answer kept
  // meanwhile; a model chosen by hand is another pool (#5421 review H3)
  const { status: preview, failed, again: readPool } = useAutoModelRead(bot.id, threadId, asked, selection.auto === true ? "auto" : selection.instanceId, live);
  const identity = useAccountIdentity();
  const accounts = useMemo(() => {
    const labels = labelsOf(preview);
    return servingAccounts({ rows, serves: preview?.serves, engine, driver: limit?.driver, limits, engineName: (id) => labels.get(id) ?? engineName(id), identity, reading: reading ?? undefined });
  }, [rows, reading, preview, engine, limit?.driver, limits, identity]);
  const values = accounts.length ? { ...usagePill({ accounts, poolKnown: preview !== null }), takesOver: takingOver(accounts, preview?.takeover) } : null;
  const again = useCallback(() => Promise.all([readPlan(), readPool()]).then(() => undefined), [readPlan, readPool]);
  const detail = useEngineLimitDetail({ limit, weekly: weeklyLimitNotice(rowsForEngine(rows, engine, limit?.driver)), botId: bot.id, threadId, messages: own ? bot.messages : undefined });
  // the serving engine has no plan window: its figure is its own limit's, said by its line
  const serving = accounts.find((account) => account.serving);
  const fromLimit = Boolean(serving && serving.row?.state !== "windows" && detail.near);
  const actions = (which: "all" | "release", close: () => void) => (
    <EngineLimitActions detail={detail} botId={bot.id} onDone={close} resume={resumeText} only={which === "release" ? "release" : undefined} />
  );
  return {
    accounts, actions, values,
    // #5421 review M3: off in Settings, the plan still comes back while the
    // serving engine is held or no account is left, with its actions
    shown: planOn || Boolean(limit?.held || values?.blocked),
    read: { state: reading === "failed" || failed ? "failed" as const : reading ?? (preview === null ? "pending" as const : null), again },
    line: fromLimit ? detail.line : null,
    held: Boolean(limit?.held),
  };
}

/** The two elements' figures for one conversation, from the store and the server. */
export function ComposerMeterScope({ bot, threadId, places, children }: { bot: Bot; threadId: string; places: MeterPlaces; children: ReactNode }) {
  const [open, setOpen] = useState<MeterHalf | null>(null);
  const dispatch = useStoreDispatch();
  const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
  const own = threadId === bot.threadId;
  const messages = own ? bot.messages : NO_MESSAGES;
  const plan = usePlanFacts(bot, threadId, open !== null, usagePillInBar.use() === "on" && places.plan);
  const notMine = useStoreSelector((state) => viewerLocalBotSettings(state.config, bot));
  const compact = useCompact();
  const favorite = useUsageFavorite();
  const half = contextHalf(task?.usage, messages);
  const at = lastCompaction(messages, task?.lastAutoCompactedAt);
  // where "Auto" folds, as the server says it: not while the last reading still
  // holds the bot's own point
  const point = task?.usage?.context?.compactAt;
  const autoAt = bot.compactAt == null && point && point.source !== "bot" ? point.percent : undefined;
  const facts: MeterFacts = {
    context: half ? { ...half, parts: contextBreakdown(measuredBuckets(task?.usage?.context?.buckets), half.tokens) } : null,
    unmeasured: unmeasuredBecause(task?.usage, messages),
    servers: turnServers(task?.connectors),
    ...(at !== null ? { compacted: t("composer.meter.compacted", { when: formatRelative(new Date(at).toISOString(), Date.now(), documentLanguage(activeLocale())) }) } : {}),
    ...(own ? { compact: { busy: Boolean(bot.busy), pending: compact.pending, run: () => compact.run(`/api/bots/${bot.id}/compact`, { threadId }) } } : {}),
    ...(notMine ? {} : { compactAt: { value: bot.compactAt ?? null, ...(autoAt !== undefined ? { autoAt } : {}), onChange: (compactAt: number | null) => dispatch({ type: "updateBot", botId: bot.id, patch: { compactAt } }) } }),
    accounts: plan.accounts,
    values: plan.values,
    read: plan.read,
    favorite: { id: favorite, onToggle: toggleUsageFavorite },
    line: plan.line,
    held: plan.held,
    actions: plan.actions,
    onSeeAll: () => dispatch({ type: "toggleAppSettings", open: true, section: "usage" }),
  };
  return (
    <MeterScope facts={facts} places={places} planOn={plan.shown} contextOn={contextIndicator.use() === "on"} onOpenChange={setOpen}>
      {children}
    </MeterScope>
  );
}
