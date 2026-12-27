import { useId, useRef, useState, type ReactNode } from "react";
import { Check, CircleAlert, CircleCheck, LockKeyhole, Search } from "lucide-react";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { t } from "@/lib/i18n";
import { viewerLocalBotSettings } from "@/lib/viewer-bot-overrides";
import { api, useStore, type Bot } from "@/state/store";
import { readableOr } from "../../../shared/human-id";
import { appScope, copyPlan, usesAccount } from "../../../shared/mcp-access";
import { BotAvatar } from "../Avatar";
import { DialogFrame, DialogLayer, PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { useUiZoneProps } from "../ui-customize/UiCustomizeMode";
import { SettingsChoiceBlocks } from "../settings/SettingsChoiceBlocks";
import { isRemoteMcpListing, type McpServerListing } from "../mcpServersModel";

type Request = { source: Bot; bots: Bot[]; name: string; account: string; subtitle: string };
type Result = "ok" | "lost" | "denied" | "failed";
const botName = (bot: Bot) => readableOr(bot.name, t("routines.group.unknownBot"));

export function CopyAppAccess({ sourceId, server, app, label, children }: {
  sourceId: string; server: McpServerListing; app: string; label: string; children?: ReactNode;
}) {
  const zone = useUiZoneProps("appAccess");
  const { state } = useStore();
  const [request, setRequest] = useState<Request>();
  const source = state.bots.find(bot => bot.id === sourceId);
  const name = server.name;
  if (!source || !server.enabled || server.managedBy || viewerLocalBotSettings(state.config, source)) return children;
  const account = source.mcpAccounts && Object.hasOwn(source.mcpAccounts, name) ? source.mcpAccounts[name]! : "default";
  const saved = isRemoteMcpListing(server) ? server.accounts?.find(a => a.id === account) : undefined;
  if (!usesAccount(source, name, account) || (account !== "default" && saved?.auth !== "connected")) return children;
  const bots = state.bots.filter(bot => bot.id !== source.id && bot.ownerUserId === source.ownerUserId
    && !viewerLocalBotSettings(state.config, bot));
  if (!bots.length) return children;
  const scope = appScope(source.toolScope, name);
  const limited = scope.deny.length || !scope.allow.includes(`mcp:${name}:*`) || server.disabledTools?.length;
  const scopes = isRemoteMcpListing(server) ? server.oauth?.scopes : undefined;
  const level = limited ? t("mcp.copy.limited")
    : scopes?.includes("write") && scopes.includes("read") ? t("botPanel.access.scopeWrite")
    : scopes?.length === 1 && scopes[0] === "read" ? t("botPanel.access.scopeRead") : null;
  const subtitle = [readableOr(app, name), readableOr(saved?.label, label), level].filter(Boolean).join(" · ");
  return <div {...zone}>
    <SettingsChoiceBlocks zoneId="appAccess" items={{
      add: children,
      launch: <button type="button" data-copy-access="" className={PILL + " w-full"}
        onClick={() => setRequest({ source, bots, account, name, subtitle })}>{t("mcp.copy.action")}</button>,
    }} />
    {request && <CopyAccessDialog {...request} close={() => setRequest(undefined)} />}
  </div>;
}

export function CopyAccessDialog({ source, bots, name, account, subtitle, close }: Request & { close: () => void }) {
  const zone = useUiZoneProps("appAccess");
  const titleId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<Map<string, Result>>();
  const [busy, setBusy] = useState(false);
  const dismiss = () => { if (!busy) close(); };
  useModalDialog(frame, dismiss);
  const retry = selected.filter(id => results?.get(id) === "lost");
  const ids = results ? retry : selected;
  const count = [...(results?.values() ?? [])].filter(value => value === "ok").length;
  async function copy() {
    if (busy || !ids.length) return;
    setBusy(true);
    const next = new Map(results);
    await Promise.all(ids.map(async id => {
      try {
        const response = await api(`/api/bots/${encodeURIComponent(id)}`, {
          method: "PATCH", timeoutMs: 30000,
          body: JSON.stringify({ copyMcpAccess: { source: source.id, account, name } }),
        });
        next.set(id, response.bot && !usesAccount(response.bot, name, account) ? "failed" : "ok");
      } catch (error) {
        const status = (error as { status?: number })?.status;
        next.set(id, status === 403 ? "denied" : error instanceof TypeError ||
          (error instanceof DOMException && error.name === "TimeoutError") ? "lost" : "failed");
      }
    }));
    setResults(next);
    setBusy(false);
  }
  const text = query.trim().toLocaleLowerCase();
  const rows = bots.map(bot => {
    const status: Result | "blocked" | "already" | undefined = results?.get(bot.id) ?? (usesAccount(bot, name, account) ? "already"
      : !copyPlan(source, bot, name, account) ? "blocked" : undefined);
    return { bot, status } as const;
  }).filter(({ bot }) => results ? results.has(bot.id) : botName(bot).toLocaleLowerCase().includes(text))
    .sort((a, b) => Number(!!a.status) - Number(!!b.status));
  const total = selected.length;
  const action = results ? ids.length === 1 ? "mcp.copy.retryOne" : "mcp.copy.retry"
    : ids.length === 1 ? "mcp.copy.copyOne" : "mcp.copy.copy";
  return <DialogLayer onBackdropMouseDown={dismiss}>
    <DialogFrame frameProps={zone} frameRef={frame} titleId={titleId} className="max-w-[400px] [overflow-wrap:anywhere]"
      title={results ? t(count === 1 ? "mcp.copy.resultOne" : "mcp.copy.result", { count, total })
        : t("mcp.copy.title", { name: botName(source) })} subtitle={subtitle} footerDivider
      footer={<SettingsChoiceBlocks zoneId="appAccess" items={{
        cancel: <button type="button" className={PILL + " md:min-h-[44px]!"} disabled={busy} onClick={dismiss}>{t(results ? "common.close" : "common.cancel")}</button>,
        confirm: ids.length ? <button type="button" data-copy-confirm="" className={PRIMARY_PILL + " md:min-h-[44px]!"}
          disabled={busy} aria-busy={busy} onClick={() => void copy()}>{t(action, { count: ids.length })}</button> : null,
      }} />}>
      <SettingsChoiceBlocks zoneId="appAccess" items={{
        search: results ? null : <>
          {text && total > 0 ? <p className="mb-4 text-[13px]">{t(total === 1 ? "mcp.copy.priorOne" : "mcp.copy.prior", { count: total })}</p> : null}
          <label className="flex min-h-[46px] items-center gap-2 rounded-xl border border-hairline px-3 text-[13px] text-ink-secondary focus-within:border-accent">
            <Search size={16} /><input className="min-w-0 flex-1 bg-transparent text-ink outline-none" value={query}
              placeholder={t("mcp.copy.search")} aria-label={t("mcp.copy.search")} onChange={e => setQuery(e.target.value)} />
            {query && <button type="button" onClick={() => setQuery("")}>{t("keys.clear")}</button>}
          </label>
        </>,
        bots: <div aria-live="polite" className="text-[14px] leading-5">
          {!rows.length && <p className="py-7 text-center text-[13px] text-ink-secondary">{t("mcp.copy.empty")}</p>}
          {rows.map(({ bot, status }) => {
            const checked = selected.includes(bot.id);
            const avatar = <BotAvatar bot={bot} state="happy" size={24} />;
            if (!status) return <button key={bot.id} type="button" role="checkbox" aria-checked={checked} disabled={busy}
              className="flex min-h-16 w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-hover motion-reduce:transition-none"
              onClick={() => setSelected(prev => prev.includes(bot.id) ? prev.filter(id => id !== bot.id) : [...prev, bot.id])}>
              {avatar}<span className="min-w-0 flex-1">{botName(bot)}</span>
              <span className={"grid size-[18px] shrink-0 place-items-center rounded-full " + (checked ? "bg-accent text-accent-ink" : "border border-hairline")}>{checked && <Check size={13} />}</span>
            </button>;
            const success = status === "ok" || status === "already";
            const failed = status === "lost" || status === "failed";
            const Icon = success ? CircleCheck : failed ? CircleAlert : LockKeyhole;
            return <div key={bot.id} data-copy-result={results ? status : undefined} className={"flex items-center gap-3 border-t border-hairline py-2.5 " + (results ? "min-h-[68px]" : "min-h-[74px] first-of-type:mt-5")}>
              {avatar}<div className="min-w-0">{botName(bot)}
                <div className={"flex items-center gap-1 text-[13px] " + (failed ? "text-danger" : status === "ok" ? "text-success" : "text-ink-secondary")}>
                  <Icon size={14} />{t(`mcp.copy.${status}`)}
                </div>
              </div>
            </div>;
          })}
        </div>,
      }} />
    </DialogFrame>
  </DialogLayer>;
}
