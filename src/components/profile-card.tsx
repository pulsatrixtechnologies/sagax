// A profile page's section card (moved from bot-profile/BotProfilePage.tsx-parts/cards.tsx for My profile, #6131):
// a grey label (and its accessory) over a card of rows. The bot page draws it as it always did: the label 12px in,
// a borderless card a step lighter than the page (Grok Bot). Inside My profile's frame (PageLookProvider "profile")
// it wears the approved mock-up's look, version 12 (D-20261202-016): a 15px grey label with its "N · Open ›" pill
// on the right (ProfileCardLink), a card with a hairline and a hairline between its rows, each row a 32px icon tile,
// its name in medium and its state in grey, and the row itself opening what it shows when it can.
import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/cn";
import { useProfileLook } from "./content-page";
import { useRepeatsModalTitle } from "./bot-profile/modal-title";

type DataAttributes = { [key: `data-${string}`]: string | undefined };

/** One row of a card: icon, name, state under it, an action on the right,
 * and what the action unfolds under the row. With `onOpen`, the name and its
 * state are one button that opens what the row shows. `meta` (My profile) is
 * the row's figures and status before its action ("● ran 8:00"); under 560px
 * of column it moves to a second line under the name, the action staying on
 * the first (the mock-up's). */
export function CardRow({ icon, label, state, meta, action, children, rowId, onOpen, expanded }: {
  icon: ReactNode;
  label: ReactNode;
  state?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  rowId: string;
  onOpen?: () => void;
  /** The row unfolds its children in place (a run of the Run logs): said on its button. */
  expanded?: boolean;
}) {
  const framed = useProfileLook();
  const hasState = state !== undefined && state !== null;
  const text = (
    <>
      {typeof label === "string"
        ? <span className={cn("truncate text-[14px] leading-5 text-ink", framed && "font-medium", onOpen && "group-hover/row:underline")}>{label}</span>
        : label}
      {hasState && <span data-bot-profile-state="" className={cn("text-ink-secondary", framed ? "text-[13.5px] leading-5" : "text-[12px] leading-4")}>{state}</span>}
    </>
  );
  return (
    <div data-bot-profile-row={rowId} className="flex flex-col">
      {/* every two-line row is 56 high, with or without an action (#3399); in My profile 12px above and below */}
      <div className={cn("flex items-center gap-3 px-4", framed ? "min-h-[56px] py-3 @max-[560px]/profile:flex-wrap" : action || hasState ? "min-h-[56px] py-2.5" : "min-h-[44px] py-2")}>
        <span className={cn("flex shrink-0 items-center justify-center text-ink-secondary", framed ? "size-8 rounded-lg bg-ink/[0.06] [&>svg]:size-4" : "size-5 [&>svg]:size-5")} aria-hidden="true">{icon}</span>
        {onOpen
          ? <button type="button" data-card-row-open="" aria-expanded={expanded} onClick={onOpen} className="group/row flex min-w-0 flex-1 flex-col rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">{text}</button>
          : <div className="flex min-w-0 flex-1 flex-col">{text}</div>}
        {meta && <div data-card-row-meta="" className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 text-[14px] leading-5 text-ink-secondary @max-[560px]/profile:order-3 @max-[560px]/profile:w-full @max-[560px]/profile:justify-start @max-[560px]/profile:pl-11">{meta}</div>}
        {action && meta ? <div className="flex shrink-0 items-center @max-[560px]/profile:order-2">{action}</div> : action}
      </div>
      {children && <div className="px-4 pb-3 pt-1">{children}</div>}
    </div>
  );
}

/** My profile's card surface (the mock-up's): 16px corners, a hairline, the card's ground. A card that is not a list
 * of rows (the level card, a recent unlock) wears it too. */
export const PROFILE_CARD_BOX = "rounded-2xl border border-hairline/50 bg-card";

/** My profile's card of rows (the mock-up's): a hairline around it and between its rows. ProfileCard draws it under
 * its label; a list that brings its own heading (a group of a table) wears it directly. */
export const PROFILE_CARD_ROWS = `flex flex-col overflow-hidden ${PROFILE_CARD_BOX} [&>:where(:not(:first-child))]:border-t [&>:where(:not(:first-child))]:border-hairline/50`;

/** A card of the page: a grey label (and its accessory) over a borderless
 * surface a step lighter than the page (Grok Bot). With `plain`, the children
 * are their own surface (a strip of cards, a dashed empty state): the label
 * and its accessory only, no card around them (as SettingsGroup's `plain`). */
export function ProfileCard({ title, groupId, accessory, plain = false, children }: {
  title: string;
  groupId: string;
  accessory?: ReactNode;
  plain?: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  const repeated = useRepeatsModalTitle(title);
  const framed = useProfileLook();
  return (
    <section aria-labelledby={headingId} data-settings-group={groupId} className={cn("flex flex-col gap-2", framed && "mt-3")}>
      {/* the grey label on the page's left edge, 12px in, with the name and the tabs (#4420);
          a label that repeats the modal's title is kept for screen readers only.
          My profile: 15px, 4px in, its accessory at the right end (the mock-up's section label) */}
      {(!repeated || accessory) && (
      <div className={cn("flex min-w-0 items-center", framed ? "mx-1 justify-between gap-3" : "gap-1.5 px-3")}>
        <h3 id={headingId} className={cn("shrink-0 font-normal text-ink-secondary", framed ? "min-w-0 truncate text-[15px] leading-5" : "text-[13px] leading-[18px]", repeated && "sr-only")}>{title}</h3>
        {accessory}
      </div>
      )}
      {repeated && !accessory && <h3 id={headingId} className="sr-only">{title}</h3>}
      {plain
        ? children
        : <div className={framed ? PROFILE_CARD_ROWS : "flex flex-col rounded-2xl bg-card py-1"}>{children}</div>}
    </section>
  );
}

/** The pill at the right of a section's label in My profile ("128 notes · Open ›"): the round controls' fill and
 * ring, 13px, a chevron after the words; it opens the section's whole view. */
export function ProfileCardLink({ children, onClick, ...rest }: { children: ReactNode; onClick: () => void } & DataAttributes) {
  return (
    <button type="button" {...rest} onClick={onClick}
      className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-circle-ring bg-circle pl-3 pr-2 text-[13px] leading-[18px] text-ink transition-colors hover:bg-circle-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
      {children}
      <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-secondary" />
    </button>
  );
}
