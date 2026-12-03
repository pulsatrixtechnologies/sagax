// A profile page's banner, the drawing part (M-20261127-183; moved out of bot-profile/BotProfileBanner.tsx for My
// profile, #6131): the default wash, a ready-made preset, or an image with its framing, with the optional effects
// (blur, darken, grain, animated wash, parallax), as bannerLayerStyle computes them. A soft veil keeps the round
// buttons over it and the face on its lower edge readable on any background. The bot page and My profile both draw
// it; what feeds it (the bot's banner fields, the person's) stays with each page.
import { useEffect, useState, type CSSProperties, type RefObject } from "react";

import { cn } from "@/lib/cn";
import { bannerLayerStyle } from "@/lib/profile-banner-style";
import type { BotBannerProfile } from "../../shared/bot-banner";

type DataAttributes = { [key: `data-${string}`]: string | undefined };

export function ProfileBanner({
  profile,
  wash,
  accent,
  scrollRef,
  reduceMotion,
  heightClass = "h-[124px]",
  style,
  ...rest
}: {
  profile: BotBannerProfile;
  /** The soft wash's two colours (src/lib/profile-banner.ts). */
  wash: { from: string; to: string };
  /** The raw accent before the soft wash (the mascot and mascot-deep presets). */
  accent?: string;
  /** The page's scroller, for the parallax effect. */
  scrollRef?: RefObject<HTMLElement | null>;
  reduceMotion: boolean;
  /** The band's height: the bot page's 124px cover by default. */
  heightClass?: string;
  /** Merged over the layers' colours (a window's drag region). */
  style?: CSSProperties;
} & DataAttributes) {
  const [scrollY, setScrollY] = useState(0);
  const parallax = profile.effects.parallax === true && !reduceMotion;

  useEffect(() => {
    if (!parallax) return;
    const scroller = scrollRef?.current;
    if (!scroller) return;
    const onScroll = () => setScrollY(scroller.scrollTop);
    onScroll();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [parallax, scrollRef]);

  const layers = bannerLayerStyle({ profile, wash, accent, scrollY, reduceMotion });

  return (
    <div
      aria-hidden="true"
      {...rest}
      data-banner-preset={layers.showImage ? "image" : layers.pattern}
      data-banner-veil={layers.veil ? "" : undefined}
      data-banner-effect-blur={layers.effects.blur ? "" : undefined}
      data-banner-effect-darken={layers.effects.darken ? "" : undefined}
      data-banner-effect-grain={layers.effects.grain ? "" : undefined}
      data-banner-effect-animated={layers.effects.animatedGradient && !reduceMotion ? "" : undefined}
      data-banner-effect-parallax={parallax ? "" : undefined}
      style={{ ...layers.root, ...style }}
      className={cn(
        "bot-profile-banner relative",
        heightClass,
        "w-full shrink-0 overflow-hidden",
        layers.effects.animatedGradient && !reduceMotion && "bot-profile-banner-animated",
        layers.showPattern && `bot-profile-banner-pattern-${layers.pattern}`,
      )}
    >
      {layers.image && (
        <div
          data-banner-image=""
          className="pointer-events-none absolute inset-[-12%] bg-cover bg-center"
          style={layers.image}
        />
      )}
      {layers.effects.grain && <div data-banner-grain="" className="bot-profile-banner-grain pointer-events-none absolute inset-0" />}
      {/* Readability veil: soft darken at the top-right (the round buttons) and
          bottom-left (the face), plus an optional full darken effect. */}
      {layers.veil && (
        <div
          data-banner-veil-layer=""
          className={cn(
            "pointer-events-none absolute inset-0",
            layers.effects.darken ? "bot-profile-banner-veil-strong" : "bot-profile-banner-veil",
          )}
        />
      )}
    </div>
  );
}
