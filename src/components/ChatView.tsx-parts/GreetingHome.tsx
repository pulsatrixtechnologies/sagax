// The Claude layout's home (interface presets, lot D3d of M-20261217-036,
// #8342; plan section 2.1): a new conversation greets the person by the time
// of day, with the bot's mascot and their first name, then "To: {bot}", which
// opens the compose picker (ComposeToPicker) to choose who the box writes to.
// The box itself (the conversation's own composer) sits under the greeting,
// moved there by GREETING_HOST; Claude's fixed suggestions (Write, Learn,
// Code) are left out (plan section 6).
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import type { Bot } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import { BotAvatar } from "../Avatar";
import { ComposeToPicker } from "../ComposeToPicker";

/** The conversation's column on the home: the box under the greeting, at the
 * greeting's width (the column's own dock, moved, never a second box). */
export const GREETING_HOST = "[&_[data-chat-column]_[data-composer-dock]]:bottom-auto [&_[data-chat-column]_[data-composer-dock]]:top-[calc(24%+8.5rem)]";

/** Morning from 5 to noon, afternoon to 6 pm, evening after (the app's own three words). */
export function greetingKey(hour: number): LocaleKey {
  if (hour >= 5 && hour < 12) return "chat.greeting.morning";
  if (hour >= 12 && hour < 18) return "chat.greeting.afternoon";
  return "chat.greeting.evening";
}

/** "Morning, Alex", or "Morning" for a person without a name. */
export function greetingLine(hour: number, fullName: string | undefined): string {
  const first = (fullName ?? "").trim().split(/\s+/)[0] ?? "";
  const line = t(greetingKey(hour), { name: first });
  return first ? line : line.replace(/[\s,،、]+$/u, "");
}

export function GreetingHome({ bot }: { bot: Bot }) {
  const name = useStoreSelector((state) => state.config?.profile?.name);
  const [picking, setPicking] = useState(false);
  return <>
    <div data-greeting-home="" className="pointer-events-none absolute inset-x-0 top-[24%] z-[4] flex flex-col items-center gap-4 px-6 text-center">
      <div className="flex min-w-0 items-center gap-3">
        <BotAvatar bot={bot} size={40} />
        <span data-greeting-line="" className="min-w-0 truncate text-[34px] font-normal leading-tight tracking-[-0.01em] text-ink">{greetingLine(new Date().getHours(), name)}</span>
      </div>
      <button type="button" data-greeting-to="" onClick={() => setPicking(true)}
        className="pointer-events-auto flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] text-ink-secondary hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
        {t("compose.to")} <BotAvatar bot={bot} size={16} /> <span className="text-ink">{bot.name}</span><ChevronDown size={13} aria-hidden="true" />
      </button>
    </div>
    {picking && <ComposeToPicker onClose={() => setPicking(false)} />}
  </>;
}
