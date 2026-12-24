// The panels of the message bar's rings (#10385, M-20261223-082): the
// context's, the plan's, and the one panel of a layout with one ring.
import { useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { accountTitle, accountWindows, atTime, availableText, contextMeterTone, relayText, tokensText, windowTone, type AccountWindow, type PlanLead, type PlanValues } from "@/lib/composer-meter";
import { t } from "@/lib/i18n";
import type { MeasureTone, ReadState, UsageAccount, UsagePillValues } from "@/lib/usage-pill";
import { useDisclosure } from "./MeterButton";
import { Bar, CAPTION, Chevron, CompactAt, CompactNow, FIGURE, HEADING, InfoTip, LINK, PartsList, resetLine, SegmentedBar, Servers, Tokens, type CompactAction, type CompactAtSetting, type ContextReading } from "./meter-parts";
import { AccountBox, AccountName, Accounts, AccountState, Windows, type Favorite } from "./plan-parts";

/** Everything the panels show and do; every figure comes from the owner. */
export interface MeterFacts {
  /** Null: not measured (`unmeasured` says why). */
  context: ContextReading | null;
  unmeasured: "next" | "never";
  /** The MCP servers of the last turn. */
  servers: readonly string[];
  /** "13 hours ago": the last compaction. */
  compacted?: string;
  /** Absent: this is not the conversation the app can compact. */
  compact?: CompactAction;
  /** Absent: the bot's setting is not this person's to change. */
  compactAt?: CompactAtSetting;
  /** Every account that can serve the bot, whatever is known of its figures. */
  accounts: readonly UsageAccount[];
  /** The verdict on the whole list; null with no account. */
  values: (PlanValues & Pick<UsagePillValues, "backAt">) | null;
  /** The reading behind the list: `state` while it has no answer, `again` asks anew. Absent: it answered. */
  read?: { state: ReadState | null; again?: () => Promise<void> };
  favorite?: Favorite;
  /** The engine's own limit sentence, when its figure comes from the limit report and not from a plan window. */
  line?: string | null;
  /** The serving engine is held by a refusal: "Try again now" is offered. */
  held?: boolean;
  /** The limit's actions, wired by the owner: all of them once every account is stopped, else the release alone. */
  actions?: (which: "all" | "release", close: () => void) => ReactNode;
  onSeeAll?: () => void;
}

/** Whether the plan has something to say: several accounts, or one with a
 * plan, a figure, a stop, or a reading that has not answered. A lone engine
 * with none of them (a local model, a key) needs no ring of its own; the one
 * ring's panel still lists it. */
export const planSpeaks = ({ accounts, held }: MeterFacts) => Boolean(held) || accounts.length > 1
  || accounts.some((account) => account.row || account.reading || account.blocked || account.fiveHour !== null || account.weekly !== null);

/** Every account refuses work, or the serving one is held: the actions must be in reach. */
export const planStops = ({ values, held }: MeterFacts) => Boolean(values?.blocked || held);

function LimitActions({ facts, close }: { facts: MeterFacts; close: () => void }) {
  const which = facts.values?.blocked ? "all" : planStops(facts) ? "release" : null;
  if (!which || !facts.actions) return null;
  return <div data-meter-actions="" className="-mx-2 -mb-1.5 mt-2.5">{facts.actions(which, close)}</div>;
}

function SeeAll({ facts, close, arrow = false }: { facts: MeterFacts; close: () => void; arrow?: boolean }) {
  if (!facts.onSeeAll) return null;
  return (
    <button type="button" data-meter-see-all="" onClick={() => { close(); facts.onSeeAll?.(); }} className={cn(LINK, "shrink-0 whitespace-nowrap")}>
      {t("composer.meter.seeAll")}{arrow && <span aria-hidden="true"> →</span>}
    </button>
  );
}

/** The three things a list with nothing to show can mean, never one for the
 * other: still being read, not read (with a way to try again), no limit. The
 * retry stays under a list where one account's figures could not be read. */
function ReadLine({ facts }: { facts: MeterFacts }) {
  const [busy, setBusy] = useState(false);
  const { accounts, read } = facts;
  const failed = read?.state === "failed";
  const space = accounts.length ? "mt-3" : "mt-1.5";
  const line = accounts.length ? CAPTION : "text-[13px] leading-[18px] text-ink";
  if (busy || (read?.state === "pending" && !accounts.length)) return <p data-meter-read="pending" role="status" className={cn(space, line)}>{t("composer.meter.reading")}</p>;
  if (failed || accounts.some((account) => account.reading === "failed")) {
    const again = read?.again;
    // figures are there: it is who else can serve that is not known
    const what = accounts.some((account) => account.fiveHour !== null || account.weekly !== null) ? "composer.meter.poolFailed" : "composer.meter.readFailed";
    return (
      <div data-meter-read="failed" className={cn(space, "flex items-center justify-between gap-3")}>
        <p className={line}>{failed ? t(what) : ""}</p>
        {again && <button type="button" data-meter-read-again="" className={cn(LINK, "shrink-0 whitespace-nowrap")}
          onClick={() => { setBusy(true); void again().finally(() => setBusy(false)); }}>{t("planUsage.tryAgain")}</button>}
      </div>
    );
  }
  return accounts.length ? null : <p data-meter-read="none" className={cn(space, line)}>{t("composer.meter.noPlan")}</p>;
}

const RelayLine = ({ facts }: { facts: MeterFacts }) => facts.values?.relay ? <p data-usage-relay="" className={cn("mt-0.5 wrap-anywhere", CAPTION)}>{relayText(facts.values.takesOver)}</p> : null;

const LimitLine = ({ facts }: { facts: MeterFacts }) => facts.line ? <p data-composer-meter-limit="" className={cn("mt-2 tabular-nums", CAPTION)}>{facts.line}</p> : null;
const unmeasuredText = (facts: MeterFacts) => t(facts.unmeasured === "never" ? "composer.meter.contextNever" : "composer.meter.contextNext");
const figure = (percent: number) => t("usage.limits.figure", { percent });

/** Two rings: the title, the share and the tokens, one bar, the parts in three columns. */
function ContextPanel({ facts, strict }: { facts: MeterFacts; strict: boolean }) {
  const { context } = facts;
  const tone = contextMeterTone(context, strict);
  return (
    <div className="px-5 pb-4 pt-4">
      <div data-flip="" className="flex items-center gap-1.5">
        <h2 className="text-[15px] font-semibold leading-5 text-ink">{t("model.settings.context")}</h2>
        {context && context.parts.length > 0 && <InfoTip text={t("composer.meter.estimate")} />}
      </div>
      {!context && <p className="mt-2 text-[13px] leading-[18px] text-ink-secondary">{unmeasuredText(facts)}</p>}
      {context && (
        <div data-flip="">
          <div data-composer-meter-context="" className="mt-2.5 flex items-baseline justify-between text-[13px] leading-[18px]">
            <span data-tone={tone} className={FIGURE[tone]}>{t("composer.meter.used", { percent: context.percent })}</span>
            <span className="text-ink-secondary"><Tokens n={context.tokens} /> / <Tokens n={context.window} /></span>
          </div>
          <div className="mt-2"><SegmentedBar context={context} tone={tone} /></div>
        </div>
      )}
      {facts.compactAt && <div data-flip="" className="mt-3"><CompactAt setting={facts.compactAt} /></div>}
      {context && <div data-flip="" className="mt-2.5"><PartsList context={context} tone={tone} /></div>}
      {context && <Servers names={facts.servers} />}
      {(facts.compacted || (context && facts.compact)) && (
        <div className="mt-3 flex min-h-[18px] items-center justify-between gap-3">
          <span className={CAPTION}>{facts.compacted}</span>
          {context && facts.compact && <CompactNow action={facts.compact} tone={tone} />}
        </div>
      )}
    </div>
  );
}

/** One line and one full-width bar per limit, as the reference. */
function LoneWindow({ account, entry, strict, order }: { account: UsageAccount; entry: AccountWindow; strict: boolean; order: number }) {
  const tone = windowTone(account, entry, strict);
  return (
    <div data-usage-col={entry.key} className={order ? "mt-3.5" : "mt-3"}>
      <div className="flex items-baseline gap-3 text-[13px] leading-[18px]">
        <span className="text-ink">{entry.label}</span>
        <span data-usage-reset="" className="ml-auto text-right text-[12px] text-ink-secondary">{entry.percent === null ? t("composer.meter.noLimit") : resetLine(entry.resetsAt)}</span>
        {entry.percent !== null && <span data-usage-percent="" className={cn("min-w-[2.75rem] text-right tabular-nums", FIGURE[tone])}>{figure(entry.percent)}</span>}
      </div>
      {entry.percent !== null && <Bar percent={entry.percent} tone={tone} label={`${account.name} · ${entry.label}`} className="mt-1.5" />}
    </div>
  );
}

/** The plan's own panel. `compact`: the context has no ring, so its action is here. */
export function PlanPanel({ facts, strict, compact, close }: { facts: MeterFacts; strict: boolean; compact: boolean; close: () => void }) {
  const { accounts } = facts;
  const lone = accounts.length === 1 ? accounts[0]! : null;
  return (
    <div className="px-5 pb-4 pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 text-[15px] font-semibold leading-5 text-ink">
          {t("composer.meter.planLimits")}{lone?.plan && <span className="font-normal text-ink-secondary"> · {lone.plan}</span>}
        </h2>
        <SeeAll facts={facts} close={close} arrow />
      </div>
      {lone ? (
        <AccountBox account={lone} order={0} className="mt-1.5">
          <AccountName account={lone} favorite={facts.favorite} title={lone.plan ? lone.provider || lone.name : undefined} />
          {(lone.blocked || lone.row?.note || !accountWindows(lone).length) && <AccountState account={lone} />}
          {accountWindows(lone).map((entry, order) => <LoneWindow key={entry.key} account={lone} entry={entry} strict={strict} order={order} />)}
        </AccountBox>
      ) : (
        <>
          {accounts.length > 0 && <p data-usage-free="" className={cn("mt-0.5", CAPTION)}>{availableText(accounts)}</p>}
          <RelayLine facts={facts} />
          <Accounts accounts={accounts} strict={strict} favorite={facts.favorite} />
        </>
      )}
      <ReadLine facts={facts} />
      <LimitLine facts={facts} />
      <LimitActions facts={facts} close={close} />
      {compact && facts.context && facts.compact && <div className="mt-3 flex justify-end"><CompactNow action={facts.compact} tone="quiet" /></div>}
    </div>
  );
}

function Big({ percent, tone, children }: { percent: number; tone: MeasureTone; children?: ReactNode }) {
  return (
    <div className="mt-1 flex items-baseline justify-between gap-3">
      <span data-tone={tone} className={cn("text-[26px] font-medium leading-8 tracking-[-0.01em]", FIGURE[tone])}>{figure(percent)}</span>
      <span className="text-right text-[13px] leading-[18px] text-ink-secondary">{children}</span>
    </div>
  );
}

function ChatSection({ facts, strict, lead }: { facts: MeterFacts; strict: boolean; lead: boolean }) {
  const { context } = facts;
  const { open, shown, leaving, toggle } = useDisclosure();
  const title = <h2 className={HEADING}>{t("composer.meter.thisChat")}</h2>;
  if (!context) return <>{title}<p className="mt-1 text-[13px] leading-[18px] text-ink">{unmeasuredText(facts)}</p>{facts.compacted && <p className={cn("mt-1", CAPTION)}>{facts.compacted}</p>}</>;
  const tone = contextMeterTone(context, strict);
  const tokens = t("composer.meter.tokensOf", { tokens: tokensText(context.tokens), window: tokensText(context.window) });
  return (
    <>
      <div data-flip="">
        <div className="flex items-center gap-1.5">
          {title}
          {context.parts.length > 0 && <InfoTip text={t("composer.meter.estimate")} />}
          {facts.compact && <span className="ml-auto flex"><CompactNow action={facts.compact} tone={tone} short /></span>}
        </div>
        <div data-composer-meter-context="">
          {lead ? <Big percent={context.percent} tone={tone}>{tokens}</Big>
            : <div className="mt-1.5 flex items-baseline justify-between gap-3 text-[13px] leading-[18px]"><span className={FIGURE[tone]}>{figure(context.percent)}</span><span className="text-ink-secondary">{tokens}</span></div>}
        </div>
        <div className="mt-2"><SegmentedBar context={context} tone={tone} height={lead ? 8 : 4} /></div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <button type="button" data-meter-more="" aria-expanded={shown} onClick={toggle} className={cn(LINK, "flex items-center gap-1")}>
            {t(shown ? "composer.meter.hideDetails" : "composer.meter.showDetails")}<Chevron open={shown} />
          </button>
          {facts.compacted && <span className={CAPTION}>{facts.compacted}</span>}
        </div>
      </div>
      {open && (
        <div data-meter-detail="" data-leaving={leaving ? "" : undefined} className="meter-detail">
          <div className="mt-2.5"><PartsList context={context} tone={tone} /></div>
          {facts.compactAt && <div className="mt-2"><CompactAt setting={facts.compactAt} /></div>}
        </div>
      )}
    </>
  );
}

function PlanSection({ facts, strict, lead, close }: { facts: MeterFacts; strict: boolean; lead: PlanLead | null; close: () => void }) {
  const { accounts, values } = facts;
  const big = lead?.window && accounts.length === 1 ? { ...lead, window: lead.window } : null;
  const back = values?.blocked && values.backAt ? t("composer.meter.backInline", { when: atTime(values.backAt) }) : "";
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <h2 data-usage-free={accounts.length > 1 ? "" : undefined} className={HEADING}>{accounts.length > 1 ? availableText(accounts) : t("composer.meter.yourPlan")}</h2>
        {planSpeaks(facts) && <SeeAll facts={facts} close={close} />}
      </div>
      <RelayLine facts={facts} />
      {big ? (
          <AccountBox account={big.account} order={0}>
            <Big percent={big.window.percent} tone={big.tone}>
              {[big.window.label, back || (big.window.resetsAt === undefined ? "" : t("composer.meter.resetsInline", { when: atTime(big.window.resetsAt) }))].filter(Boolean).join(" · ")}
            </Big>
            <Bar percent={big.window.percent} tone={big.tone} label={`${accountTitle(big.account)} · ${big.window.label}`} height={8} className="mt-2" />
            <div className="mt-3">
              <AccountName account={big.account} favorite={facts.favorite} />
              {(big.account.held || big.account.row?.note) && <p className="pl-3 text-[12px] leading-4 text-danger">{big.account.row?.note ?? t("usageDetail.limiting")}</p>}
            </div>
            <Windows account={big.account} strict={strict} only={(entry) => entry.key !== big.window.key} />
          </AccountBox>
        ) : <Accounts accounts={accounts} strict={strict} favorite={facts.favorite} />}
      <ReadLine facts={facts} />
      <LimitLine facts={facts} />
      <LimitActions facts={facts} close={close} />
    </>
  );
}

/** The panel of the context's ring, with the plan where the ring stands for
 * both (`plan`): side by side in a layout with one ring, and in every layout
 * while the plan has no ring of its own and stops the work. It opens on what
 * the ring shows: this conversation, or the plan while the plan is what
 * presses. `one`: the layout has one ring. `chat` false: the layout shows no
 * figure for this conversation yet. */
export function MeterPanel({ facts, one, strict, chat, plan, lead, planFirst, close }: {
  facts: MeterFacts; one: boolean; strict: boolean; chat: boolean; plan: boolean; lead: PlanLead | null; planFirst: boolean; close: () => void;
}) {
  const first = plan && (planFirst || !chat);
  const conversation = chat && (
    <section key="chat" data-meter-section="context" className={cn(one && "px-5", one && (first ? "py-3.5" : "pb-3.5 pt-4"))}>
      {one ? <ChatSection facts={facts} strict={strict} lead={!first} /> : <ContextPanel facts={facts} strict={strict} />}
    </section>
  );
  if (!plan) return conversation || null;
  const limits = <section key="plan" data-meter-section="usage" data-flip={first ? "" : undefined} className={cn("px-5", first ? "pb-3.5 pt-4" : "pb-4 pt-3.5")}><PlanSection facts={facts} strict={strict} lead={first ? lead : null} close={close} /></section>;
  if (!conversation) return limits;
  const rule = <div key="rule" data-flip={first ? "" : undefined} className="border-t border-[var(--menu-hairline)]" />;
  return <div>{first ? [limits, rule, conversation] : [conversation, rule, limits]}</div>;
}
