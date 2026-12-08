// A person's banner (the bot's colour band, ProfileBanner): My profile's page, a colleague's profile page and a
// person's right panel all draw this one (#6179, M-20261207-002). A person has no colour of their own as a bot has, so
// the wash is taken from the skin they wear: the token of the Primary Bot's mark (`--color-primary-badge`, the orange
// of the default skin, each skin's own elsewhere) at the strong wash's shares (tokenBannerWash); My profile's trophy
// and level bar wear the same token, so the head of a person's page reads as one colour in every skin.
import type { CSSProperties, RefObject } from "react";

import { botBannerProfile, type BotBannerFields } from "../../shared/bot-banner";
import { tokenBannerWash } from "@/lib/profile-banner-style";
import { ProfileBanner } from "./ProfileBanner";
import { useReducedMotion } from "./skin-fx/skin-fx";

/** The token a person's banner, trophy and level bar take their colour from. */
export const PERSON_PROFILE_HUE = "--color-primary-badge";
const WASH = tokenBannerWash(PERSON_PROFILE_HUE);

type DataAttributes = { [key: `data-${string}`]: string | undefined };

export function PersonBanner({ fields, heightClass, scrollRef, style, ...data }: {
  /** The person's banner fields (a bot's banner fields). Absent: the default wash. */
  fields?: BotBannerFields;
  /** The band's height: My profile's 150px cover, the panel's 96px band. */
  heightClass: string;
  scrollRef?: RefObject<HTMLElement | null>;
  /** Merged over the layers' colours (a window's drag region). */
  style?: CSSProperties;
} & DataAttributes) {
  const reduceMotion = useReducedMotion();
  return <ProfileBanner {...data} profile={botBannerProfile(fields ?? {})} wash={WASH} scrollRef={scrollRef} reduceMotion={reduceMotion} heightClass={heightClass} style={style} />;
}
