// The one resolved list of what a bot receives on top of its engine
// (GET /api/bots/:id/capabilities, shared/capabilities.ts), read, never
// rebuilt here. Shown in Plugins > Installed for a bot, no longer as a bot
// panel tab (JC, 2026-11-01). One line per capability: its readable name,
// form, source, scope and state; a line opens in place on its detail. Then
// "What <bot> receives (engine: X)" with the prompt index's cap when it cuts
// (#1748). Never an id on screen.
import { useState, type ReactNode } from "react";
import { BookOpen, Check, ChevronDown, ChevronRight, Copy, LoaderCircle, Plug, Plus, Puzzle, RotateCcw, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useCopyFeedback } from "@/lib/copy-text";
import {
  capabilityName,
  builtinDescription,
  formWord,
  indexCut,
  kilobytes,
  reasonText,
  receivedGroups,
  receiptWords,
  scopeWord,
  stateTone,
  stateWord,
  visibleCapabilities,
  type BotCapabilities,
  type Capability,
} from "@/lib/capabilities";
import { Switch } from "../SettingsPrimitives";
import { fromOrganization } from "@/lib/capability-kinds";
import { CardTrail, ItemTrailer, ITEM_ROW_ATTR, type ItemMenuActions } from "../plugins/ItemTrailer";
import { CAPABILITY_CARD_FRAME as CARD_FRAME, CAPABILITY_CARD_GRID as CARD_GRID, CAPABILITY_CARD_ICON as CARD_ICON } from "../plugins/plugins-style";

const CHIP = "shrink-0 rounded-full px-2 py-0.5 text-[12px] leading-4";
const TONE: Record<"good" | "accent" | "warn" | "muted", string> = {
  good: "bg-success/10 text-success",
  accent: "bg-accent/12 text-accent-text",
  warn: "bg-warning/12 text-warning",
  muted: "bg-ink/[0.06] text-ink-secondary",
};

/** Everything the tab shows, given the loaded list (tests and the gallery
 * render it). */
export function CapabilitiesBody({ botName, data, error = null, actionError = null, busy = null, switchable = (item) => item.canToggle, onToggle = () => {}, onRetry = () => {}, onAdd, openAll = false, rowActions, showReceived = true, title, fold, lockedReason, menuActions }: {
  botName: string;
  /** null while the first load is in flight */
  data: BotCapabilities | null;
  error?: string | null;
  actionError?: string | null;
  /** the key of the capability whose switch is being written */
  busy?: string | null;
  switchable?: (item: Capability) => boolean;
  onToggle?: (item: Capability, next: boolean) => void;
  onRetry?: () => void;
  /** "Add": Capabilities in this bot's scope */
  onAdd?: () => void;
  /** tests and captures: every line open on its detail */
  openAll?: boolean;
  /** Installed keeps its existing detail, update and remove actions. */
  rowActions?: (item: Capability) => ReactNode;
  showReceived?: boolean;
  /** #4453: the list's title in place of "Capabilities" (a group of Connect
   * Apps' Connectors: "From your organization") */
  title?: string;
  /** #4453: the rows past this count fold behind "Show all N" */
  fold?: number;
  /** #4453: a row with no switch of its own shows a locked switch when this
   * gives its reason (set by the organization, the engine account, another
   * person's bot) */
  lockedReason?: (item: Capability) => string | undefined;
  /** #4453: Connect Apps' rows: the reference's one row (an icon tile, the
   * name, one grey line, the state, where it is on, the switch and "..."),
   * no card around the list. The menu's lines per row. */
  menuActions?: (item: Capability) => ItemMenuActions | undefined;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [all, setAll] = useState(false);
  if (!data) {
    return (
      <div className="flex flex-col gap-4 px-4 pb-6 pt-2" data-capabilities="">
        {error ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center text-[13px] text-ink-secondary">
            <span role="alert">{t("capabilities.panel.error")}</span>
            <button type="button" onClick={onRetry} className="flex items-center gap-1.5 rounded-md border border-hairline-weak px-2.5 py-1 text-[12px] text-ink hover:bg-hover">
              <RotateCcw size={12} aria-hidden="true" /> {t("chat.retry")}
            </button>
          </div>
        ) : (
          <div role="status" className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink-secondary">
            <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> {t("capabilities.panel.loading")}
          </div>
        )}
      </div>
    );
  }
  const items = visibleCapabilities(data.items);
  const activeCount = items.filter((item) => item.state === "on" || item.state === "imposed").length;
  const groups = receivedGroups(items);
  const index = data.promptIndex;
  const cut = indexCut(index);
  const flip = (key: string) => setOpen((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-2" data-capabilities="">
      {actionError && <p role="alert" className="text-[12px] text-danger">{actionError}</p>}
      <section className="flex flex-col gap-1.5" data-capabilities-list="">
        {title !== "" && <div className="flex items-center gap-2 px-0.5">
          <h3 className="flex-1 text-[12px] font-medium text-ink-secondary">
            {title ?? t("capabilities.panel.title")}
            <span className="text-ink-tertiary"> · {t(activeCount === 1 ? "capabilities.panel.activeOne" : "capabilities.panel.activeMany", { count: activeCount })}</span>
          </h3>
          {onAdd && (
            <button type="button" data-capabilities-add="" onClick={onAdd}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-accent-text hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
              <Plus size={13} aria-hidden="true" /> {t("capabilities.panel.add")}
            </button>
          )}
        </div>}
        {items.length === 0 ? (
          <div data-capabilities-empty="" className="rounded-2xl border border-hairline-weak bg-elevated px-3 py-4 text-center text-[13px] text-ink-secondary">
            {t("capabilities.panel.empty", { name: botName })}
          </div>
        ) : (
          <ul className={menuActions ? CARD_GRID : "flex flex-col overflow-hidden rounded-2xl border border-hairline-weak bg-elevated"}>
            {(fold !== undefined && !all ? items.slice(0, fold) : items).map((item) => (
              <CapabilityRow
                key={item.key}
                item={item}
                expanded={openAll || open.has(item.key)}
                onExpand={() => flip(item.key)}
                switchable={switchable(item)}
                busy={busy === item.key}
                locked={busy !== null}
                onToggle={(next) => onToggle(item, next)}
                actions={rowActions?.(item)}
                lockedReason={lockedReason?.(item)}
                {...(menuActions ? { plain: true, menu: menuActions(item) ?? {} } : {})}
              />
            ))}
          </ul>
        )}
        {fold !== undefined && items.length > fold && (
          <button type="button" onClick={() => setAll((value) => !value)} data-capabilities-show-all=""
            className="mr-auto rounded-full px-2 py-0.5 text-[12px] leading-4 text-ink-secondary transition-colors hover:bg-ink/[0.05] hover:text-ink motion-reduce:transition-none">
            {all ? t("connectApps.manage.showFewer") : t("connectApps.showAllRows", { count: items.length })}
          </button>
        )}
      </section>

      {showReceived && <section className="flex flex-col gap-1.5" data-capabilities-received="">
        <h3 className="px-0.5 text-[12px] font-medium text-ink-secondary">
          {t("capabilities.received.title", { name: botName, engine: data.engine.label })}
        </h3>
        <dl className="grid grid-cols-[minmax(88px,auto)_1fr] gap-x-3 gap-y-2 rounded-2xl border border-hairline-weak bg-elevated px-3 py-2.5 text-[13px] leading-[18px]">
          <ReceivedRow id="skills" label={t("capabilities.received.skills")}>
            {groups.native.length === 0 && groups.prompt.length === 0 ? <None engine={data.engine.label} /> : (
              <>
                {groups.native.length > 0 && <span className="block">{groups.native.join(", ")}<span className="text-ink-secondary">{t("capabilities.engines.colon")}{t("capabilities.received.native")}</span></span>}
                {groups.prompt.length > 0 && (
                  <span className="block">
                    {groups.prompt.join(", ")}
                    <span className="text-ink-secondary">{t("capabilities.engines.colon")}{t("capabilities.received.prompt")}</span>
                    {index && <span className="text-ink-tertiary"> {t("capabilities.received.indexCap", { kb: kilobytes(index.maxBytes), max: index.maxSkills })}</span>}
                  </span>
                )}
              </>
            )}
          </ReceivedRow>
          <ReceivedRow id="agents" label={t("capabilities.received.agents")}>
            {groups.agents.length ? groups.agents.join(", ") : <None engine={data.engine.label} />}
          </ReceivedRow>
          <ReceivedRow id="servers" label={t("capabilities.received.servers")}>
            {groups.servers.length ? groups.servers.join(", ") : <None engine={data.engine.label} />}
          </ReceivedRow>
          {groups.notServed.length > 0 && (
            <ReceivedRow id="not-served" label={t("capabilities.received.notServed")}>
              {groups.notServed.map((entry) => `${entry.name} (${entry.why})`).join(", ")}
            </ReceivedRow>
          )}
        </dl>
        {cut && index && (
          <p role="note" data-capabilities-index-cut="" className="flex items-start gap-1.5 rounded-xl bg-warning/10 px-3 py-2 text-[12px] leading-[17px] text-warning">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            {index.incomplete ? t("capabilities.received.indexPartial") : items.some((item) => item.promptIndex) ? t("capabilities.received.capabilityCut", { omitted: index.omitted }) : t("capabilities.received.indexCut", { omitted: index.omitted, kb: kilobytes(index.maxBytes), max: index.maxSkills })}
          </p>
        )}
      </section>}
    </div>
  );
}

function None({ engine }: { engine: string }) {
  return <span className="text-ink-secondary">{t("capabilities.received.none", { engine })}</span>;
}

function ReceivedRow({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="contents" data-capabilities-received-row={id}>
      <dt className="font-medium text-ink">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

/** One capability: name, form and source, scope, state, its switch; open,
 * its detail. */
function CapabilityRow({ item, expanded, onExpand, switchable, busy, locked, onToggle, actions, lockedReason, plain = false, menu }: {
  item: Capability;
  expanded: boolean;
  onExpand: () => void;
  switchable: boolean;
  busy: boolean;
  locked: boolean;
  onToggle: (next: boolean) => void;
  actions?: ReactNode;
  lockedReason?: string;
  plain?: boolean;
  menu?: ItemMenuActions;
}) {
  const name = capabilityName(item);
  const tone = stateTone(item.state);
  const source = [formWord(item.form), item.source.label, item.source.version ? `v${item.source.version}` : null].filter(Boolean).join(" · ");
  const reason = item.supersededBy ? t("capabilities.installed.supersededByFlow", item.supersededBy) : reasonText(item.reason);
  const brings = item.brings;
  // a Sagax built-in (REA): translated description, shown in the detail like every row
  const about = builtinDescription(item) ?? item.description;
  if (plain) {
    const Glyph = item.form === "plugin" || item.form === "flow" ? Puzzle : item.form === "skill" ? BookOpen : Plug;
    // required by the organization: it cannot be turned off, so no switch, and the line says so
    const required = item.state === "imposed";
    const origin = required ? t("connectApps.origin.required") : fromOrganization(item) ? t("connectApps.origin.org") : null;
    const line = [origin, source].filter(Boolean).join(" \u00b7 ");
    return (
      <li data-capability={item.form} {...(item.builtin ? { "data-capability-builtin": item.builtin } : {})} {...(item.product ? { "data-capability-product": item.product } : {})} data-capability-scope={item.scope} data-capability-state={item.state} {...{ [ITEM_ROW_ATTR]: "" }}
        className={CARD_FRAME}>
        <div className={cn("flex min-w-0 items-center gap-3 p-3", item.supersededBy && "flex-wrap")}>
          <button type="button" aria-expanded={expanded} onClick={onExpand} aria-label={t("capabilities.row.openAria", { name })}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong">
            <span className={cn("flex shrink-0 items-center justify-center bg-card text-ink-secondary", CARD_ICON)}><Glyph size={20} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[13px] font-medium leading-[18px] text-ink" title={name}>{name}</span>
              <span className="mt-px line-clamp-2 break-normal text-[12px] leading-4 text-ink-secondary" title={line} data-capability-origin={origin ? "" : undefined}>{line}</span>
            </span>
          </button>
          <CardTrail>{actions}
          <ItemTrailer state={required || !tone ? null : { tone: tone === "good" ? "ok" : tone === "warn" ? "fix" : "info", text: reason ? `${stateWord(item.state)} \u00b7 ${reason}` : stateWord(item.state), onFix: onExpand }} name={name} where={scopeWord(item.scope)} on={required ? undefined : switchable || lockedReason ? item.enabled : undefined}
            onToggle={switchable && !busy ? onToggle : undefined} busy={busy || locked && switchable} lockedReason={lockedReason} actions={menu} /></CardTrail>
        </div>
        {item.supersededBy && <p data-capability-superseded="" className="px-3 pb-3 pl-[72px] text-[12px] leading-4 text-ink-secondary">{reason}</p>}
        {expanded && (
          <dl data-capability-detail="" className="grid grid-cols-[minmax(80px,auto)_1fr] gap-x-3 gap-y-1 px-3 pb-3 pl-[72px] text-[12px] leading-4">
            {about && <Detail label={t("capabilities.detail.about")} value={about} />}
            <Detail label={t("capabilities.detail.state")} value={reason ? `${stateWord(item.state)} \u00b7 ${reason}` : stateWord(item.state)} />
            {brings && brings.skills.length > 0 && <Detail label={t("capabilities.detail.skills")} value={brings.skills.join(", ")} />}
            {brings && brings.commands.length > 0 && <Detail label={t("capabilities.detail.commands")} value={brings.commands.join(", ")} />}
            {brings && brings.agents.length > 0 && <Detail label={t("capabilities.detail.agents")} value={brings.agents.join(", ")} />}
            {brings && brings.mcpServers.length > 0 && <Detail label={t("capabilities.detail.servers")} value={brings.mcpServers.join(", ")} />}
            <Detail label={t("capabilities.detail.engine")} value={receiptWords(item.engine)} />
            {item.promptIndex && <Detail label={t("capabilities.detail.promptBudget")} value={t("capabilities.detail.promptBudgetValue", { count: item.promptIndex.skills, max: item.promptIndex.maxSkills, kb: kilobytes(item.promptIndex.bytes), maxKb: kilobytes(item.promptIndex.maxBytes), omitted: item.promptIndex.omitted })} />}
            {item.source.pack && <PackDetail digest={item.source.pack} version={item.source.version} />}
            {item.updateAvailable && <Detail label={t("capabilities.detail.version")} value={t("capabilities.detail.updateOffered")} />}
            {item.installedBy && <Detail label={t("capabilities.detail.installedBy")} value={item.installedBy} />}
            {!item.canToggle && <Detail label={t("capabilities.detail.switch")} value={t(`capabilities.detail.where.${item.scope}`)} />}
          </dl>
        )}
      </li>
    );
  }
  return (
    <li data-capability={item.form} {...(item.builtin ? { "data-capability-builtin": item.builtin } : {})} {...(item.product ? { "data-capability-product": item.product } : {})} data-capability-scope={item.scope} data-capability-state={item.state} className="border-b border-hairline-weak last:border-b-0">
      <div className={cn("flex min-w-0 items-center gap-2 px-2.5 py-1.5", item.supersededBy && "flex-wrap")}>
        <button type="button" aria-expanded={expanded} onClick={onExpand}
          aria-label={t("capabilities.row.openAria", { name })}
          className={cn("flex min-w-[45%] flex-1 items-center gap-1.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60", item.supersededBy && "basis-full sm:basis-0")}>
          {expanded ? <ChevronDown size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" /> : <ChevronRight size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" />}
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[13px] text-ink" title={name}>{name}</span>
            <span className="block truncate text-[12px] text-ink-secondary" title={source}>{source}</span>
          </span>
        </button>
        {/* #4359: at a phone's width the chips stack before a long name breaks a word */}
        {/* #4453: the state, then the scope pill, the row's actions, the
            switch at the far right (the same pair on every row) */}
        <span className={cn("flex min-w-0 max-w-[50%] flex-wrap justify-end gap-1", item.supersededBy && "ml-auto")}>
          {tone && <span className={cn(CHIP, TONE[tone])} data-capability-state-chip="" title={reason ?? undefined}>{stateWord(item.state)}</span>}
          <span className={cn(CHIP, TONE.muted)} data-capability-scope-chip="">{scopeWord(item.scope)}</span>
        </span>
        {actions}
        {switchable ? (
          busy ? <LoaderCircle size={14} className="mx-3 shrink-0 animate-spin text-ink-secondary motion-reduce:animate-none" aria-hidden="true" /> : (
            <Switch checked={item.enabled} disabled={locked} onClick={() => onToggle(!item.enabled)}
              aria-label={t(item.enabled ? "capabilities.row.offAria" : "capabilities.row.onAria", { name })} />
          )
        ) : lockedReason ? (
          <Switch checked={item.enabled} disabled title={lockedReason} data-capability-locked=""
            aria-label={t(item.enabled ? "capabilities.row.offAria" : "capabilities.row.onAria", { name })} />
        ) : null}
      </div>
      {item.supersededBy && <p data-capability-superseded="" className="px-8 pb-2.5 text-[12px] leading-[17px] text-ink-secondary">
        {reason}
      </p>}
      {expanded && (
        <dl data-capability-detail="" className="grid grid-cols-[minmax(80px,auto)_1fr] gap-x-3 gap-y-1 px-8 pb-2.5 text-[12px] leading-[17px]">
          {about && <Detail label={t("capabilities.detail.about")} value={about} />}
          <Detail label={t("capabilities.detail.state")} value={reason ? `${stateWord(item.state)} · ${reason}` : stateWord(item.state)} />
          {brings && brings.skills.length > 0 && <Detail label={t("capabilities.detail.skills")} value={brings.skills.join(", ")} />}
          {brings && brings.commands.length > 0 && <Detail label={t("capabilities.detail.commands")} value={brings.commands.join(", ")} />}
          {brings && brings.agents.length > 0 && <Detail label={t("capabilities.detail.agents")} value={brings.agents.join(", ")} />}
          {brings && brings.mcpServers.length > 0 && <Detail label={t("capabilities.detail.servers")} value={brings.mcpServers.join(", ")} />}
          <Detail label={t("capabilities.detail.engine")} value={receiptWords(item.engine)} />
          {item.promptIndex && <Detail label={t("capabilities.detail.promptBudget")} value={t("capabilities.detail.promptBudgetValue", { count: item.promptIndex.skills, max: item.promptIndex.maxSkills, kb: kilobytes(item.promptIndex.bytes), maxKb: kilobytes(item.promptIndex.maxBytes), omitted: item.promptIndex.omitted })} />}
          {item.source.pack && <PackDetail digest={item.source.pack} version={item.source.version} />}
          {item.updateAvailable && <Detail label={t("capabilities.detail.version")} value={t("capabilities.detail.updateOffered")} />}
          {item.installedBy && <Detail label={t("capabilities.detail.installedBy")} value={item.installedBy} />}
          {!item.canToggle && <Detail label={t("capabilities.detail.switch")} value={t(`capabilities.detail.where.${item.scope}`)} />}
        </dl>
      )}
    </li>
  );
}

/** The signed Flow pack, readable: never its digest as text (no identifier
 * on screen). The digest stays behind the tooltip and the Copy action. */
export function packWords(version: string | undefined): string {
  return version ? t("capabilities.detail.packValue", { version }) : t("capabilities.detail.packValueNoVersion");
}

function PackDetail({ digest, version }: { digest: string; version?: string }) {
  const { state, copy } = useCopyFeedback(digest);
  const label = t(state === "copied" ? "capabilities.detail.packCopied" : state === "failed" ? "capabilities.detail.packCopyFailed" : "capabilities.detail.packCopy");
  return (
    <div className="contents" data-capability-pack="">
      <dt className="text-ink-secondary">{t("capabilities.detail.pack")}</dt>
      <dd className="flex min-w-0 items-center gap-1.5 text-ink">
        <span className="min-w-0 break-words" title={digest}>{packWords(version)}</span>
        <button type="button" onClick={copy} aria-label={label} title={label} data-capability-pack-copy=""
          className="shrink-0 rounded-md p-1 text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          {state === "copied" ? <Check size={12} className="text-success" aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
        </button>
      </dd>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="contents">
      <dt className="text-ink-secondary">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{value}</dd>
    </div>
  );
}
