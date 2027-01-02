// The Claude layout's home (interface presets, lot D3d of M-20261217-036,
// #8342; plan section 2.1): a new conversation greets the person by the time
// of day, with the bot's mascot and their first name. #8702: no "To:" control
// under it, the reference does not ask who the box writes to on an empty
// chat. The box itself (the conversation's own composer) sits under the
// greeting, moved there by GREETING_HOST; Claude's fixed suggestions (Write,
// Learn, Code) are left out (plan section 6).
import { useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import type { Bot } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { BotAvatar } from "../Avatar";
import { UiMovable, useUiCustomize } from "../ui-customize";
import { HomePages } from "./HomePages";

/** The conversation's column on the home: the box under the greeting, at the
 * greeting's width (the column's own dock, moved, never a second box). */
export const GREETING_HOST = "[&_[data-chat-column]_[data-composer-dock]]:bottom-auto [&_[data-chat-column]_[data-composer-dock]]:top-[var(--home-line,max(9rem,46%))]";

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

const HOME_IDS = ["greeting", "pages"];

export function GreetingHome({ bot }: { bot: Bot }) {
  const name = useStoreSelector((state) => state.config?.profile?.name);
  const pages = useInterfaceLayout().homePages;
  const layout = useUiLayout();
  const customize = useUiCustomize();
  // The greeting fades in once (layout-claude.css, #11804): moved across the
  // box in Customize, it is drawn anew and must not play again.
  const [arrived, setArrived] = useState(false);
  // The box stands still: the greeting above it and the latest pages under it,
  // or the other way round once the person moved one (Customize, zone `home`).
  const ids = orderedOf((customize.active ? customize.draft : layout).zones.home, HOME_IDS);
  const swapped = ids[0] === "pages" && ids.length > 1;
  const parts: Record<string, ReactNode> = {
    greeting: <div data-greeting-home="" data-greeting-enter={arrived ? undefined : ""} className="flex max-w-full flex-col items-center px-6 text-center"
      onAnimationEnd={(event) => { if (event.target === event.currentTarget) setArrived(true); }}>
      {/* #10229: a long name wraps inside the column instead of being cut on
          both sides by the truncate on a phone. */}
      <UiMovable zoneId="home" id="greeting" label={t("ui.customize.item.greeting")} list={ids}><div className="pointer-events-auto flex min-w-0 max-w-full items-center gap-2.5">
        <BotAvatar bot={bot} size={34} />
        <span data-greeting-line="" className="min-w-0 break-words [font-family:var(--font-display,var(--font-sans))] text-[32px] font-[420] leading-tight tracking-[-0.02em] text-ink">{greetingLine(new Date().getHours(), name)}</span>
      </div></UiMovable>
    </div>,
    pages: pages && <div className="flex w-full justify-center px-4"><div className="pointer-events-auto w-full max-w-[656px]"><UiMovable zoneId="home" id="pages" label={t("chat.home.pages")} list={ids}><HomePages /></UiMovable></div></div>,
  };
  const [above, under] = swapped ? ["pages", "greeting"] : ["greeting", "pages"];
  return <>
    {ids.includes(above!) && <div data-home-above={above} className="pointer-events-none absolute inset-x-0 bottom-[calc(100%-var(--home-line,max(9rem,46%))+18px)] z-[4] flex flex-col items-center">{parts[above!]}</div>}
    {ids.includes(under!) && <div data-home-under={under} className="pointer-events-none absolute inset-x-0 top-[calc(var(--home-line,max(9rem,46%))+var(--home-under,13.4rem))] z-[1] flex flex-col items-center">{parts[under!]}</div>}
  </>;
}
