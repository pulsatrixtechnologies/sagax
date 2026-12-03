// The bot page's top banner (M-20261127-183): default wash, preset, or
// own image, with optional effects, from the bot's banner fields. The drawing
// is ProfileBanner's, shared with My profile; Share and Close sit over it.
import type { CSSProperties, RefObject } from "react";

import { botBannerProfile } from "../../../shared/bot-banner";
import type { Bot } from "@/state/store";
import { ProfileBanner } from "../ProfileBanner";

export function BotProfileBanner({
  bot,
  wash,
  accent,
  palette,
  scrollRef,
  dragProps,
  reduceMotion,
  /** Override the default 124px profile cover (docked panel uses a shorter band). */
  heightClass = "h-[124px]",
}: {
  bot: Bot;
  wash: { from: string; to: string };
  /** Raw bot accent before the soft wash (mascot / mascot-deep presets). */
  accent: string;
  palette: string;
  scrollRef: RefObject<HTMLElement | null>;
  dragProps: { style?: CSSProperties; [key: string]: unknown };
  reduceMotion: boolean;
  heightClass?: string;
}) {
  const { style: dragStyle, ...dragRest } = dragProps;
  return (
    <ProfileBanner
      data-bot-profile-banner=""
      data-bot-profile-banner-palette={palette}
      {...(dragRest as { [key: `data-${string}`]: string | undefined })}
      profile={botBannerProfile(bot)}
      wash={wash}
      accent={accent}
      scrollRef={scrollRef}
      reduceMotion={reduceMotion}
      heightClass={heightClass}
      style={dragStyle}
    />
  );
}
