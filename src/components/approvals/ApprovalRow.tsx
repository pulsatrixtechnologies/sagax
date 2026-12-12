// The pieces every line of the Inbox tray shares: the bot with its mascot
// and how long a request has waited (green under an hour, amber under a day,
// red beyond). Never an id.
import { inboxAge, inboxAgeTone } from "../../../shared/approvals-inbox";
import { BotAvatar } from "@/components/Avatar";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { Bot } from "@/state/store";

const AGE_STYLE = {
  fresh: "bg-success/12 text-success",
  aging: "bg-warning/14 text-warning",
  stale: "bg-danger/12 text-danger",
} as const;

export function ageLabel(at: number, now: number): string {
  const age = inboxAge(at, now);
  if (age.unit === "now") return t("approvals.age.now");
  return t(`approvals.age.${age.unit}`, { n: age.n });
}

export function AgePill({ at, now }: { at: number; now: number }) {
  const tone = inboxAgeTone(at, now);
  return (
    <span data-age={tone} className={cn("shrink-0 rounded-full px-1.5 py-px text-[11px] font-medium tabular-nums", AGE_STYLE[tone])}>
      {ageLabel(at, now)}
    </span>
  );
}

/** The bot's own mascot when this screen knows the bot, else its initial. */
export function InboxAvatar({ bot, name, size }: { bot?: Bot; name: string; size: number }) {
  if (bot) return <BotAvatar bot={bot} size={size} animated={false} />;
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-full bg-control text-[12px] font-semibold text-ink-secondary"
    >
      {name.trim().charAt(0).toLocaleUpperCase() || "?"}
    </span>
  );
}
