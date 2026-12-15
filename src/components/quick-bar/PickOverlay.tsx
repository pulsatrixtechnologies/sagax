import { useEffect, useLayoutEffect, useState } from "react";
import { activeLocale, loadLocale, t } from "@/lib/i18n";
import { mascotHex } from "@/lib/mascot";
import { KeyCap } from "../KeyCap";
import { BotAvatar } from "../Avatar";
import { applyFloatingTheme } from "../floating-bots/theme";
import type { QuickView } from "./protocol";

type Bridge = NonNullable<Window["quickPanel"]>;

/** Covers the screen while the person picks in another app. The main process reads what is under the
 * pointer and says where its outline goes; a press here only says "take it", never where. */
export function PickOverlay({ view, input }: { view: QuickView; input: Bridge["input"] }) {
  const [, refresh] = useState(0);
  const { bots, selected, locale, theme } = view;
  const bot = bots.find(choice => choice.id === selected) ?? bots[0]!;
  const color = mascotHex(bot.color);
  const frame = view.picking?.frame;
  useLayoutEffect(() => {
    applyFloatingTheme(theme);
    if (activeLocale() !== locale) void loadLocale(locale).then(() => refresh(n => n + 1));
  }, [locale, theme]);
  useEffect(() => {
    const back = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.isComposing) input({ kind: "close" }); };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [input]);
  // The hint sits on the outline's top right corner, under it when there is no room above.
  const hint = frame
    ? { left: frame.x + frame.width, top: frame.y >= 48 ? frame.y - 40 : frame.y + frame.height + 8, transform: "translateX(-100%)" }
    : { left: "50%", top: "24%", transform: "translateX(-50%)" };
  return (
    <div data-pick-overlay className="fixed inset-0 cursor-crosshair overflow-hidden text-ink select-none"
      onMouseDown={event => { if (event.button === 0) input({ kind: "pickAt" }); }}>
      {frame && <div data-pick-outline className="absolute rounded-lg" style={{
        left: frame.x, top: frame.y, width: frame.width, height: frame.height,
        boxShadow: `0 0 0 2px ${color}`, backgroundColor: `color-mix(in srgb, ${color} 14%, transparent)`,
      }} />}
      <div role="status" style={hint}
        className="menu-edge absolute flex items-center gap-2 rounded-full bg-composer px-3 py-1.5 text-[13px] whitespace-nowrap shadow-xl">
        <BotAvatar bot={bot} size={16} state="idle" animated={false} />{t("quickBar.pick.hover")}
      </div>
      <div className="menu-edge absolute bottom-8 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-full bg-composer px-3 py-2 text-[13px] whitespace-nowrap shadow-xl">
        <BotAvatar bot={bot} size={20} state="idle" animated={false} />
        <strong>{t("quickBar.pick.for", { name: bot.name })}</strong>
        <span className="h-4 w-px bg-hairline" />
        <span className="inline-flex items-center gap-1.5 rounded-full bg-ink/5 px-2.5 py-1 text-ink-secondary">
          <KeyCap>{t("desktopViewer.keyEscape")}</KeyCap>{t("quickBar.pick.back")}
        </span>
      </div>
    </div>
  );
}
