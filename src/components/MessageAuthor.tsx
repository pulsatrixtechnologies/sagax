// The name above a person's line when someone else wrote it: another member
// of the channel, or the operator seen from a member's session. Your own
// lines carry no name, as before.
import { useState, useSyncExternalStore } from "react";
import { otherAuthorName } from "@/lib/viewer";
import { useAchievements } from "@/lib/achievements";
import { prefersReducedMotion } from "@/lib/motion";
import { avatarDraw, shownProfilePhoto, type AvatarMotion } from "@/lib/person-avatars";
import { usePublicAchievement } from "@/lib/public-achievements";
import { InitialsAvatar } from "./Avatar";
import { WithPresence } from "./PresenceDot";
import type { Message } from "@/state/store";
import { useStoreOptional } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { t } from "@/lib/i18n";

/** Reduced motion from the system setting or the in-app switch
 * (`data-reduced-motion="true"`). The snapshot for a static render is off. */
function useReducedMotionFlag(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  media?.addEventListener?.("change", onChange);
  const observer = typeof MutationObserver === "function" ? new MutationObserver(onChange) : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-reduced-motion"] });
  return () => {
    media?.removeEventListener?.("change", onChange);
    observer?.disconnect();
  };
}

export function OtherAuthorLabel({ message }: { message: Pick<Message, "role" | "sender"> }) {
  // the name only: every bubble holds one, and another bot's frame renders none (#3624)
  const dispatch = useStoreDispatch();
  const name = useStoreSelector((current) => otherAuthorName(message, current.config));
  if (!name) return null;
  const personId = message.sender?.id?.trim();
  if (personId) {
    return (
      <button
        type="button"
        data-open-person={personId}
        onClick={() => dispatch({ type: "openPersonPanel", personId })}
        title={t("personPanel.open", { name })}
        className="mb-1 mr-1.5 max-w-[80%] truncate text-[12px] leading-4 text-ink-secondary hover:text-ink hover:underline"
      >
        {name}
      </button>
    );
  }
  return <div className="mb-1 mr-1.5 max-w-[80%] truncate text-[12px] leading-4 text-ink-secondary">{name}</div>;
}

/** A person's round avatar: their picture when this server serves one, else
 * their initials (the same look as the group's people list). An animated file
 * plays on the profile (`motion="profile"`) and while the pointer is over the
 * face (`hover`, the default). It stays a still image everywhere else, under
 * reduced motion, and while the switch is off. With `presenceId`, their
 * online / away / offline dot on its corner, ringed in `presenceRing`. */
export function PersonAvatar({ avatarUrl, initials, size = 20, presenceId, presenceRing, onError, motion = "hover", animatedUrl: animatedProp, animate: animateProp }: {
  avatarUrl?: string;
  initials: string;
  size?: number;
  presenceId?: string | null;
  presenceRing?: string;
  onError?: () => void;
  motion?: AvatarMotion;
  /** Set to override the card. `null` draws no animation. */
  animatedUrl?: string | null;
  /** Set to override the switch. Absent on the card means on. */
  animate?: boolean;
}) {
  const reduced = useReducedMotionFlag();
  const [hovering, setHovering] = useState(false);
  const store = useStoreOptional();
  const { snapshot, status } = useAchievements();
  const pub = usePublicAchievement(presenceId ?? null);
  const ownStill = store ? shownProfilePhoto(store.state.config) : undefined;
  const own = Boolean(avatarUrl && ownStill && avatarUrl === ownStill);
  const ownAvatar = own && status === "ready" ? snapshot?.card?.avatar : undefined;
  const animatedUrl = animatedProp !== undefined ? animatedProp : own ? ownAvatar?.animatedUrl : pub?.card?.avatar?.animatedUrl;
  const animate = animateProp !== undefined ? animateProp : own ? ownAvatar?.animate !== false : true;
  const draw = avatarDraw({ stillUrl: avatarUrl, animatedUrl, animate, motion, hovering, reduced });
  const hover = motion === "hover" ? { onPointerEnter: () => setHovering(true), onPointerLeave: () => setHovering(false) } : {};
  const face = draw.src ? (
    <img src={draw.src} alt="" width={size} height={size} data-avatar-source={draw.source} onError={onError} {...hover} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <InitialsAvatar initials={initials} size={size} />
  );
  if (!presenceId) return face;
  return <WithPresence principalId={presenceId} avatarSize={size} ringClassName={presenceRing}>{face}</WithPresence>;
}

/** Above the first line of another person's run in a group: avatar and name.
 * With `onOpen` (a person of the directory), both open their panel. */
export function RoomPersonLabel({ name, initials, avatarUrl, personId, onOpen }: { name: string; initials: string; avatarUrl?: string; personId?: string; onOpen?: (personId: string) => void }) {
  const face = (
    <>
      <PersonAvatar avatarUrl={avatarUrl} initials={initials} />
      <span className="max-w-[60vw] truncate text-[12px] font-medium leading-4 text-ink-secondary">{name}</span>
    </>
  );
  return (
    <div data-testid="room-person" className="-mb-1.5 ms-1.5 mt-3 flex items-center gap-1.5 px-1.5">
      {personId && onOpen ? (
        <button
          type="button"
          data-open-person={personId}
          onClick={() => onOpen(personId)}
          title={t("personPanel.open", { name })}
          className="flex min-w-0 items-center gap-1.5 rounded-md hover:[&>span]:text-ink hover:[&>span]:underline"
        >
          {face}
        </button>
      ) : face}
    </div>
  );
}
