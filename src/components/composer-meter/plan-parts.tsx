// The plan's limits (#10385, M-20261223-082): every account that can serve
// the bot in one list [M-20261130-015], each with its own session and week,
// their resets, its state, the star; the one that serves the conversation
// marked. An account with no figure is listed with the reason. The account
// menu draws the same accounts as a dense table (UsageAccountsDetail.tsx,
// D-20261208-033): the list, its order and its words are shared
// (lib/usage-pill.ts), the two drawings were each approved as they are.
import type { CSSProperties, ReactNode } from "react";
import { useRef } from "react";

import { CHART_PALETTE } from "@/lib/chart-palette";
import { cn } from "@/lib/cn";
import { accountTitle, accountWindows, atTime, orderedAccounts, windowTone, type AccountWindow } from "@/lib/composer-meter";
import { t } from "@/lib/i18n";
import { accountWords, type UsageAccount } from "@/lib/usage-pill";
import { FavoriteStar, type PlanUsageViewProps } from "../PlanUsage";
import { useSkinScheme } from "../rich-ui";
import { Bar, CAPTION, FIGURE, resetLine } from "./meter-parts";

export type Favorite = NonNullable<PlanUsageViewProps["favorite"]>;

export function AccountName({ account, favorite, title = accountTitle(account) }: { account: UsageAccount; favorite?: Favorite; title?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const scheme = useSkinScheme(ref);
  return (
    <p ref={ref} className="flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-ink-secondary">
      <span role={account.serving ? "img" : undefined} aria-label={account.serving ? t("usageDetail.serving") : undefined} aria-hidden={account.serving ? undefined : true}
        title={account.serving ? t("usageDetail.serving") : undefined}
        className={cn("size-1.5 shrink-0 rounded-full", account.serving ? "meter-fill" : "bg-ink/30")} style={{ "--meter-blue": CHART_PALETTE[scheme][0] } as CSSProperties} />
      <span className="min-w-0 truncate" title={[title, account.account].filter(Boolean).join(" · ")}>
        <span data-usage-account-name="" className="text-[14px] text-ink">{title}</span>{account.account && ` · ${account.account}`}
      </span>
      {favorite && account.row && <FavoriteStar provider={account.row} favorite={favorite} always />}
    </p>
  );
}

/** What an account is doing. */
export function AccountState({ account }: { account: UsageAccount }) {
  const { alert, none } = accountWords(account);
  if (account.blocked) {
    return (
      <p data-usage-col="back" className="pl-3 text-[12px] leading-4 text-danger">
        {[alert, account.backAt ? t("composer.meter.backInline", { when: atTime(account.backAt) }) : ""].filter(Boolean).join(" · ")}
      </p>
    );
  }
  const doing = t(account.serving ? "usageDetail.serving" : "composer.meter.freeAccount");
  return (
    <p data-usage-state={account.serving ? "serving" : "free"} className="pl-3 text-[12px] leading-4 text-ink-secondary">
      {[doing, none].filter(Boolean).join(" · ")}{alert && <span className="text-danger"> · {alert}</span>}
    </p>
  );
}

/** The windows side by side, each with its own reset. */
export function Windows({ account, strict, only }: { account: UsageAccount; strict: boolean; only?: (entry: AccountWindow) => boolean }) {
  const entries = accountWindows(account).filter((entry) => !only || only(entry));
  if (!entries.length) return null;
  return (
    <div className={cn("mt-2 grid gap-4", entries.length > 1 && "grid-cols-2")}>
      {entries.map((entry) => {
        const tone = windowTone(account, entry, strict);
        return (
          <div key={entry.key} data-usage-col={entry.key} className={cn("min-w-0", CAPTION)}>
            <div className="flex items-baseline justify-between gap-2">
              <span>{entry.label}</span>
              {entry.percent !== null && <span data-usage-percent="" className={cn("text-[13px] tabular-nums", FIGURE[tone])}>{t("usage.limits.figure", { percent: entry.percent })}</span>}
            </div>
            {entry.percent === null ? <span className="mt-1 block">{t("composer.meter.noLimit")}</span> : (
              <>
                <Bar percent={entry.percent} tone={tone} label={`${account.name} · ${entry.label}`} height={4} className="mb-1.5 mt-1" />
                {entry.resetsAt !== undefined && <span data-usage-reset="" className="block">{resetLine(entry.resetsAt)}</span>}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function AccountBox({ account, className, order, children }: { account: UsageAccount; className?: string; order: number; children: ReactNode }) {
  return (
    <div data-usage-account={account.id} data-usage-provider={account.provider || undefined} data-serving={account.serving ? "" : undefined} data-blocked={account.blocked ? "" : undefined}
      className={cn("meter-rise", className)} style={{ "--i": order } as CSSProperties}>
      {children}
    </div>
  );
}

/** Every account, one after the other; a state line only where there are several, or where one stopped. */
export function Accounts({ accounts, strict, favorite }: { accounts: readonly UsageAccount[]; strict: boolean; favorite?: Favorite }) {
  return orderedAccounts(accounts).map((account, order) => (
    <AccountBox key={account.id} account={account} order={order + 1} className={order ? "mt-4" : "mt-2.5"}>
      <AccountName account={account} favorite={favorite} />
      {(accounts.length > 1 || account.blocked || account.row?.note || !accountWindows(account).length) && <AccountState account={account} />}
      <Windows account={account} strict={strict} />
    </AccountBox>
  ));
}
