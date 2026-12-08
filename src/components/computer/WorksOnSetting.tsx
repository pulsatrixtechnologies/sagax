// The bot's Works on, once, as the editor's Workspace page on a solo server
// and on an organization server. The bot follows the person's order until
// it has one of its own. Off stays stored and reads as following that order.
// Local VM is hidden on a cloud home and stays visible, not selectable,
// with the reason, only when it cannot be used.
import type { KeyboardEvent } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { localVmChoice, localVmDesktopState, type LocalVmChoice } from "@/lib/local-vm-choice";
import { placeOffered } from "@/lib/place";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import type { Bot } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";

import { useBotEditor } from "../bot-settings/BotEditorContext";
import { PaneSection } from "../bot-settings/PaneSection";
import { useSettingsSurface } from "../SettingsPrimitives";
import { useBotSettingsDerived } from "../bot-settings/useBotSettingsDerived";
import { botOrderSummary, botOrderTokenKey, moveBotOrderToken, orderForServer, patchForBotOrder, shownBotOrder, toggleBotOrderToken, type BotOrderPatch } from "./bot-order-ui";

/** null is Auto. This computer, the Local VM and the cloud computer are kept.
 * The browser or a saved Off reads as Auto: Off is gone from every menu. */
export type WorksOnMode = "local" | "vm" | "cloud" | null;
export const WORKS_ON_MODES: readonly WorksOnMode[] = [null, "local", "vm", "cloud"];

/** What the bot's stored Works on means now. */
export function worksOnMode(computer: Bot["computer"] | null | undefined): WorksOnMode {
  if (computer === "local" || computer === "cloud" || computer === "vm") return computer;
  return null;
}

const MEANS: Record<"auto" | "local" | "vm" | "cloud", LocaleKey> = {
  auto: "worksOn.tip.autoOnly",
  local: "worksOn.tip.local",
  vm: "worksOn.tip.vm",
  cloud: "worksOn.tip.cloud",
};

const VM_OFFERED: LocalVmChoice = { shown: true, selectable: true, reason: null };

/** The tooltip of one choice: what it means. */
export function worksOnTip(mode: WorksOnMode): string {
  return t(MEANS[mode ?? "auto"]);
}

function tokenLabel(token: string): string {
  const key = botOrderTokenKey(token);
  if (key) return t(key);
  return token.startsWith("computer:") ? token.slice("computer:".length) : token;
}

/** The view part, without the store: the panel feeds it, tests render it. */
export function WorksOnControl({ order, onChange, organization = true, mixed = false, vm = VM_OFFERED, cloudOffered = true }: {
  order: readonly string[] | null;
  onChange: (patch: BotOrderPatch) => void;
  /** False on a solo server: one place, the mirror a solo turn reads. */
  organization?: boolean;
  /** Bulk edit: bots differ; no place looks selected. */
  mixed?: boolean;
  /** Local VM: hidden on a cloud home, otherwise listed, disabled with its reason when it cannot be used. */
  vm?: LocalVmChoice;
  cloudOffered?: boolean;
}) {
  const plain = useSettingsSurface() === "plain";
  const saved = mixed ? null : orderForServer(order, organization);
  const tokens = [
    "computers",
    ...(vm.shown ? ["vm"] : []),
    ...(cloudOffered ? ["cloud"] : []),
    ...(saved ?? []).filter((token) => token.startsWith("computer:")),
  ];
  const summary = saved?.length ? botOrderSummary(saved, tokenLabel, t("botOrder.then")) : t("botOrder.follows");
  const onKey = (token: string) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!organization || !saved || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const index = saved.indexOf(token);
    if (index < 0) return;
    event.preventDefault();
    const to = event.key === "ArrowUp" ? index - 1 : index + 1;
    if (to < 0 || to >= saved.length) return;
    onChange(moveBotOrderToken(saved, token, to));
  };
  const rows = (
    <div role="group" aria-label={t("computer.worksOn")} className="mt-3 flex flex-col gap-0.5">
      <button type="button" role="radio" aria-checked={!saved} data-bot-order-choice="follows" onClick={() => { if (saved) onChange(patchForBotOrder(null)); }} className={cn("flex min-h-[36px] items-center rounded-md px-3 text-left text-[13px]", !saved ? "bg-selected text-ink" : "text-ink-secondary")}>{t("botOrder.follows")}</button>
      {tokens.map((token) => {
        const included = Boolean(saved?.includes(token));
        const blocked = token === "vm" && !vm.selectable;
        return (
          <button key={token} type="button" role="checkbox" aria-checked={included} data-bot-order-choice={token} disabled={blocked || undefined} title={blocked ? vm.reason ?? undefined : undefined} onClick={() => { if (!blocked) onChange(toggleBotOrderToken(saved, token, cloudOffered, !organization)); }} onKeyDown={onKey(token)} className={cn("flex min-h-[36px] items-center rounded-md px-3 text-left text-[13px]", blocked ? "text-ink-tertiary" : included ? "bg-selected text-ink" : "text-ink-secondary")}><span className="min-w-0 flex-1 truncate">{tokenLabel(token)}</span></button>
        );
      })}
    </div>
  );
  const body = (
    <>
      <p id="works-on-setting-hint" className={plain ? "text-[12px] leading-4 text-ink-secondary" : "text-[12.5px] leading-relaxed text-ink-secondary"}>{t("worksOn.autoOnlyHelp")}</p>
      {mixed && <p data-works-on-mixed-note className="mt-1 text-[12px] leading-4 text-ink-secondary">{t("bulkEdit.mixed")}</p>}
      {saved && <p data-bot-order-own="" className="mt-2 text-[12px] text-ink-secondary">{t("botOrder.own")}</p>}
      <p data-bot-order-summary="" className="mt-1 text-[13px] text-ink">{summary}</p>
      {rows}
      {vm.shown && !vm.selectable && vm.reason && <p data-works-on-vm-reason className="mt-2 text-[12px] leading-4 text-ink-secondary">{vm.reason}</p>}
    </>
  );
  const setting = mixed ? "mixed" : saved ? "order" : "follows";
  if (plain) {
    return (
      <PaneSection title={t("computer.worksOn")} data-works-on-setting={setting} data-works-on-org={organization ? "1" : "0"} data-works-on-mixed={mixed ? "" : undefined}>
        {body}
      </PaneSection>
    );
  }
  return (
    <section aria-labelledby="works-on-setting" aria-describedby="works-on-setting-hint" data-works-on-setting={setting} data-works-on-org={organization ? "1" : "0"} data-works-on-mixed={mixed ? "" : undefined}>
      <h3 id="works-on-setting" className="sr-only">{t("computer.worksOn")}</h3>
      {body}
    </section>
  );
}

/** The bot's own setting, saved like every bot edit. Hidden when this
 * person cannot save `computer` (an organization member who does not own
 * the bot). */
export function WorksOnSetting({ bot }: { bot: Bot }) {
  const derived = useBotSettingsDerived(bot);
  const organization = usePerspicaxOrg() !== null;
  const bridge = useDesktopBridgeStatus();
  const config = useStoreSelector((current) => current.config);
  const { bulk, mixedFields } = useBotEditor();
  if (!derived.canEdit("computer")) return null;
  const mixed = Boolean(bulk && mixedFields?.has("computer"));
  const vm = localVmChoice({
    cloudHome: config?.cloudHome === true,
    policyAllows: config?.managedPolicy?.computers.localVm !== false,
    organizationName: config?.managedPolicy?.organizationName,
    modelCanUseComputer: derived.engine ? derived.engine.capabilities?.computerMcp === true : null,
    modelName: derived.engine?.displayName,
    desktop: localVmDesktopState(bridge, organization),
  });
  return (
    <WorksOnControl
      order={shownBotOrder(bot)}
      organization={organization}
      mixed={mixed}
      vm={vm}
      cloudOffered={placeOffered("cloud", config, organization)}
      onChange={(patch) => derived.patch(patch)}
    />
  );
}
