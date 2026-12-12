import { Minimize2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { COMPOSER_CHIP } from "@/lib/compact-chip";
import type { ContextHalf } from "@/lib/composer-meter";
import { activeLocale, documentLanguage, t } from "@/lib/i18n";
import { contextTone } from "@/lib/usage";
import { MenuDivider } from "./menu-look";
import { RollingNumber } from "./RollingNumber";

const ink = { quiet: "text-ink", warning: "text-warning", danger: "text-danger" };

export function ContextTrigger({ percent, pending, label, open, onClick }: {
  percent: number; pending: boolean; label: string; open: boolean; onClick: () => void;
}) {
  const tone = contextTone(percent);
  return (
    <button type="button" data-composer-meter-half="context" data-tone={tone} aria-haspopup="dialog"
      aria-expanded={open} aria-label={label} title={label} onClick={onClick}
      className={cn(COMPOSER_CHIP, "whitespace-nowrap tabular-nums", ink[tone],
        tone === "warning" && "hover:text-warning", tone === "danger" && "hover:text-danger")}>
      <svg data-meter-ring="" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"
        fill="none" strokeWidth="2" className={cn("shrink-0", pending && "motion-safe:animate-spin")}>
        <circle cx="8" cy="8" r="7" className="stroke-ink-secondary/25" />
        <circle cx="8" cy="8" r="7" stroke="currentColor" strokeLinecap={percent || pending ? "round" : "butt"}
          pathLength="100" strokeDasharray={`${pending ? 30 : Math.min(percent, 100)} 100`}
          transform="rotate(-90 8 8)" className={pending ? undefined : "rolling-meter"} />
      </svg>
      <span className="min-w-[4ch] text-center">{pending ? "…" : <RollingNumber value={t("usage.limits.figure", { percent })} />}</span>
    </button>
  );
}

// Keep a tenth even above 100k so the remaining space agrees with the header.
function tokenCount(n: number) {
  const divisor = n >= 1_000_000 ? 1_000_000 : n >= 1000 ? 1000 : 1;
  const unit = divisor === 1 ? "" : divisor === 1000 ? "k" : "M";
  const number = (n / divisor).toLocaleString(documentLanguage(activeLocale()), { maximumFractionDigits: 1 });
  return number + (unit && activeLocale() === "fr" ? "\u00a0" : "") + unit;
}

export function ContextDetail({ reading, children }: { reading: ContextHalf; children?: ReactNode }) {
  const { percent, tokens, window } = reading;
  const left = tokenCount(Math.max(0, window - tokens));
  return (
    <>
      <div className="space-y-2 p-2 tabular-nums">
        <div className="flex items-baseline justify-between gap-2 text-popover-ink">
          <span className="font-medium">{t("model.settings.context")}</span>
          <span className="text-[13px]">{tokenCount(tokens)} / {tokenCount(window)}</span>
        </div>
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-popover-ink/10">
          <div className={cn("h-full rounded-full bg-current", ink[contextTone(percent)])} style={{ width: `${Math.min(percent, 100)}%` }} />
        </div>
        <p className="text-[13px] text-popover-ink">{t("composer.meter.remaining", { percent, left })}</p>
        <p className="text-[12px] leading-4 text-popover-ink-secondary">{t("composer.meter.automatic")}</p>
      </div>
      {children && <>
        <MenuDivider />
        <div className="space-y-2 p-2">
          {children}
          <p className="text-[12px] leading-4 text-popover-ink-secondary">{t("composer.meter.summary")}</p>
        </div>
      </>}
    </>
  );
}

export function CompactButton({ busy, pending, onClick }: { busy: boolean; pending: boolean; onClick: () => void }) {
  return (
    <button type="button" data-composer-meter-compact="" disabled={busy || pending}
      title={busy ? t("contextWarning.busy") : undefined} onClick={onClick}
      className="ui-button w-full gap-1.5 disabled:cursor-not-allowed disabled:opacity-50">
      <Minimize2 size={15} aria-hidden="true" />
      {pending ? t("contextWarning.compacting") : t("contextWarning.compactNow")}
    </button>
  );
}
