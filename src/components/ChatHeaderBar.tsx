// One header for every chat view (JC 2026-11-06, hotfix 0.8.57): the bot
// chat, a group, a split pane, a coding chat, a bot-to-bot conversation and
// a routine run all float the same bar over their transcript. No band of its
// own: the transcript scrolls under it and ChatEdgeFade softens it (#2343).
// The pill sits in the middle (40px, ChatPill), what goes back or closes at
// the left, the conversation's controls at the right.
//
// ChatBottomEdge is the matching bottom: a positioned dock whose fade rises
// above it over the transcript, like the chat's composer dock.
import type { CSSProperties, HTMLAttributes, MouseEventHandler, ReactNode, Ref } from "react";

import { cn } from "@/lib/cn";
import { shellCall, shellTopbar, useMarkedRef } from "@/lib/shell-facts";
import { ChatEdgeFade } from "./ChatEdgeFade";

/** Height the transcript keeps free at its top for the floating bar. */
export const CHAT_HEADER_BAR_PX = 52;
/** Set on the chat bar with the right controls' measured width plus their
 * edge room (#8498). The centered title's max width reads it, so at narrow
 * widths the pill ends before the controls instead of covering them (the
 * "Private" chip hid under the pill at 900x700). */
export const HEADER_CONTROLS_RESERVE_VAR = "--header-controls-reserve";
/** The bar's right padding (px-5, 20px) plus the 8px that keeps the title
 * off the controls. */
export const HEADER_CONTROLS_RESERVE_PAD_PX = 28;
/** The transcript's top room under the bar (scroll content starts below it). */
export const CHAT_UNDER_BAR_PAD = "pt-[52px]";

type DataAttributes = { [key: `data-${string}`]: string | boolean | undefined };

export function ChatHeaderBar({
  start,
  center,
  align = "center",
  children,
  className,
  startClassName,
  centerClassName,
  centerStyle,
  style,
  onClick,
  ref,
  ...rest
}: {
  /** Back arrow or X, the thread title: left end. */
  start?: ReactNode;
  /** The title. Centered on the column, or at the left when align is start. */
  center?: ReactNode;
  /** #4536: "start" puts the bot conversation's title at the top left, on the bar, where it does not float over the messages (the person's choice, src/lib/conversation-header.ts). */
  align?: "center" | "start";
  /** Controls at the right end. */
  children?: ReactNode;
  className?: string;
  startClassName?: string;
  centerClassName?: string;
  centerStyle?: CSSProperties;
  style?: CSSProperties;
  onClick?: MouseEventHandler<HTMLDivElement>;
  ref?: Ref<HTMLDivElement>;
} & DataAttributes & Omit<HTMLAttributes<HTMLDivElement>, "children" | "className" | "style" | "onClick">) {
  const bar = useMarkedRef(ref, shellTopbar);
  const callPlace = rest["data-call-bar-place"];
  return (
    <div
      {...rest}
      ref={bar}
      data-chat-header-bar=""
      onClick={onClick}
      style={style}
      className={cn(
        "content-topbar",
        "@container/chathead absolute inset-x-0 top-0 z-[3] flex min-h-[52px] items-center justify-end gap-2 px-5 py-2.5",
        // Room for the drawer button, which overlays this corner below the
        // drawer boundary (#5985: max-drawer / drawer, ~420px).
        "pl-13 drawer:pl-5",
        // Its 40px name pill must not push the phone's centre line under the
        // other headers' (y=28, where the drawer button sits).
        "max-drawer:py-2",
        // A left title sits on the chat ground, so message text cannot show through it.
        align === "start" && "bg-app",
        className,
      )}
    >
      <ChatEdgeFade edge="top" />
      {start && <div data-chat-header-start="" className={cn("flex min-w-0 max-w-[20%] items-center gap-1", align !== "start" && "mr-auto", startClassName)}>{start}</div>}
      {/* Centered by auto margins, never a transform: Blink takes a
          -webkit-app-region box from the untransformed layout, so a
          translate(-50%, -50%) left the pill's no-drag box half a pill to the
          right and below it and the window drag ate clicks on its left half.
          align start keeps the title in the bar's flow, at the left. */}
      <div
        // the row learns of a live call from inside the bar, whose own ref carries the top band
        ref={callPlace === "header" || callPlace === "flow" ? shellCall[callPlace] : undefined}
        data-chat-header-center=""
        data-chat-header-align={align}
        className={cn(
          align === "start"
            ? "relative z-[1] mr-auto flex h-fit min-w-0 max-w-[70%] items-center gap-2"
            : "absolute inset-0 m-auto flex h-fit w-fit max-w-[60%] items-center gap-2",
          centerClassName,
        )}
        // Reserve the same width on both sides to keep the title centered.
        // The second term keeps the pill off the right controls (#8498).
        style={align === "start" ? centerStyle : {
          // The last term is the Customize mode's tight title (#9989): the
          // start slot plus the controls' width it keeps clear of, 0 outside.
          maxWidth: "min(60%, calc(100% - 2 * var(--pinned-trigger-reserve, 0px)), calc(100% - 2 * var(--header-controls-reserve, 0px)), calc(100% - var(--header-title-inset, 0px)))",
          ...centerStyle,
        }}
      >
        {center}
      </div>
      {children}
    </div>
  );
}

/** The bottom of a chat view without the chat's composer dock (a window's
 * action row, or nothing): positioned over the transcript's end, with the
 * same bottom fade. Empty, it is a 0px edge whose fade still rises. */
export function ChatBottomEdge({ children, className, onClick, ...rest }: {
  children?: ReactNode;
  className?: string;
  onClick?: MouseEventHandler<HTMLDivElement>;
} & DataAttributes) {
  return (
    <div {...rest} data-chat-bottom-edge="" onClick={onClick} className={cn("relative z-[2] shrink-0", !children && "pointer-events-none h-0", className)}>
      <ChatEdgeFade edge="bottom" />
      {children}
    </div>
  );
}
