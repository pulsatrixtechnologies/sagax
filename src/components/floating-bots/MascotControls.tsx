// The desktop mascot's activity card, and the call's captions with its status
// chip beside the character. They only draw what the brain sends and report
// clicks; the rules live in placement.ts and captions.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bell, Check, ExternalLink, Loader2, Square, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { phaseLabel } from "@/lib/voice-mode/call-labels";
import { popoverClosesOnKey, popoverClosesOnPointer } from "@/hooks/use-popover-dismiss";
import { captionFeed, captionLines, captionText, nextWordIn, WORDS_PER_SECOND, type CaptionState } from "./captions";
import type { FloatingCall, FloatingEvent, FloatingTray } from "./protocol";

type Rect = { x: number; y: number; width: number; height: number };

/** This bot's running work and its approvals, above the mascot's head while it is open (placement.ts CARD_PLACE): Allow / Stop, and a row opens its thread in the app. */
export function MascotTray({ tray, name, onEvent, hover, style, room, closing = false }: { tray: FloatingTray; name: string; onEvent: (event: FloatingEvent) => void; hover: (on: boolean) => void; style?: React.CSSProperties; /** The tallest its list may be on this display, px. */ room?: number; /** Closed, and playing its way out: a picture of the card. */ closing?: boolean }) {
  const root = useRef<HTMLElement>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  // opened from the mascot's count or the field's bell: the card takes the focus, and gives it back as it closes
  const from = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.closest("[data-tray-toggle]")) return;
    from.current = active;
    root.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (closing && from.current?.isConnected && root.current?.contains(document.activeElement)) from.current.focus({ preventScroll: true });
  }, [closing]);
  // Escape, or a press outside the tray, closes it. What opened it is left to
  // its own toggle (the bell would otherwise close the tray and reopen it).
  useEffect(() => {
    if (closing) return;
    const close = () => onEventRef.current({ type: "tray", open: false });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && popoverClosesOnKey(event)) close();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Partial<Element> | null;
      if (typeof target?.closest === "function" && target.closest("[data-tray-toggle]")) return;
      if (popoverClosesOnPointer(event.target, root.current)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [closing]);
  return (
    <section
      ref={root}
      tabIndex={-1}
      inert={closing || undefined}
      data-closing={closing ? "" : undefined}
      className="fb-tray pointer-events-auto overflow-hidden outline-none rounded-[18px] border border-hairline-weak bg-elevated text-ink shadow-[0_8px_28px_rgba(0,0,0,0.28)]"
      role="dialog"
      aria-label={t("floatingBots.tray.title", { name })}
      data-tray
      style={style}
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
    >
      <header className="flex items-center gap-2 px-3 pb-1 pt-2.5">
        <Bell size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink-secondary">{t("floatingBots.tray.title", { name })}</h2>
        <button
          type="button"
          aria-label={t("floatingBots.tray.close")}
          title={t("floatingBots.tray.close")}
          onClick={() => onEvent({ type: "tray", open: false })}
          className="flex size-6 items-center justify-center rounded-full text-ink-tertiary hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X size={13} />
        </button>
      </header>
      <div className="max-h-[min(55vh,300px)] overflow-y-auto px-2 pb-2" data-tray-list="" style={room === undefined ? undefined : { maxHeight: `min(55vh, 300px, ${room}px)` }}>
        {tray.items.length === 0 ? (
          <p className="flex items-center gap-2 px-1.5 py-2 text-[12.5px] text-ink-tertiary" role="status" data-tray-empty>
            {tray.loading && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            {tray.loading ? t("floatingBots.tray.loading") : t("floatingBots.tray.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label={t("floatingBots.tray.title", { name })}>
            {tray.items.map((item) => (
              <li key={item.id} className="rounded-xl bg-raised/60 px-2.5 py-2" data-tray-item={item.kind}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-start gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  disabled={!item.canOpen}
                  title={item.canOpen ? t("floatingBots.tray.open") : undefined}
                  onClick={() => onEvent({ type: "work", action: "open", id: item.id })}
                >
                  {item.kind === "approval" ? (
                    <span className="mt-1 size-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                  ) : (
                    <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin text-ink-tertiary" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] leading-[18px] text-ink">{item.title}</span>
                    {item.detail && <span className={cn("block text-[11.5px] leading-[16px] text-ink-tertiary", item.whole ? "break-words" : "truncate")} data-tray-detail={item.whole ? "whole" : undefined}>{item.detail}</span>}
                  </span>
                  {item.canOpen && <ExternalLink size={12} className="mt-0.5 shrink-0 text-ink-tertiary" aria-hidden="true" />}
                </button>
                {(item.kind === "approval" || item.canStop) && (
                  <div className="mt-1.5 flex justify-end gap-1.5">
                    {item.canStop && (
                      <button
                        type="button"
                        data-tray-stop
                        onClick={() => onEvent({ type: "work", action: "stop", id: item.id })}
                        className="flex items-center gap-1 rounded-full border border-hairline/50 px-2.5 py-0.5 text-[12px] text-ink hover:bg-hover"
                      >
                        <Square size={10} aria-hidden="true" />
                        {t("floatingBots.tray.stop")}
                      </button>
                    )}
                    {item.kind === "approval" && (
                      <button
                        type="button"
                        data-tray-allow
                        onClick={() => onEvent({ type: "work", action: "allow", id: item.id })}
                        className="flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[12px] text-accent-ink hover:brightness-110"
                      >
                        {!item.review && <Check size={11} aria-hidden="true" />}
                        {t(item.review ? "approval.review.open" : "floatingBots.tray.allow")}
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** The width of the captions' card, px (it sits in the room the window already holds beside the character). */
export const CAPTIONS_WIDTH = 168;
/** About this many characters fit one of its lines. */
export const CAPTIONS_CHARS = 24;

/** The caption state following the call's snapshots; re-renders as the bot's words are revealed. */
export function useCaption(call: FloatingCall | null): { lines: string[]; who: "you" | "bot" | null } {
  const last = call?.transcript[call.transcript.length - 1] ?? null;
  const [state, setState] = useState<CaptionState | null>(() => (call ? captionFeed(null, { phase: call.phase, line: call.line, last, now: performance.now() }) : null));
  const [, tick] = useState(0);
  const phase = call?.phase;
  const line = call?.line ?? "";
  useEffect(() => {
    if (!phase) {
      setState(null);
      return;
    }
    setState((current) => captionFeed(current, { phase, line, last, now: performance.now() }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, line, last?.id, last?.text]);
  const pace = WORDS_PER_SECOND * (call?.settings.speed ?? 1);
  const now = performance.now();
  const wait = nextWordIn(state, now, pace);
  useEffect(() => {
    if (wait === null) return;
    const timer = setTimeout(() => tick((n) => n + 1), wait);
    return () => clearTimeout(timer);
  });
  return { lines: captionLines(captionText(state, now, pace), CAPTIONS_CHARS), who: state?.who ?? null };
}

/** The call's status chip and live captions beside the character. */
export function MascotCaptions({ call, box, side, captions }: { call: FloatingCall; box: Rect; side: "left" | "right"; captions: boolean }) {
  const { lines, who } = useCaption(captions ? call : null);
  const status = phaseLabel(call.phase, call.muted);
  return (
    <div
      className="fb-captions"
      data-side={side}
      data-voice-captions
      data-phase={call.muted ? "muted" : call.phase}
      style={{ left: box.x, top: box.y, width: box.width }}
      aria-hidden="true"
    >
      <span className="fb-captions-chip" data-caption-chip>
        <span className="fb-captions-dot" />
        {status}
      </span>
      {captions && lines.length > 0 && (
        <div className="fb-captions-text" data-caption-who={who ?? undefined}>
          {lines.map((text, index) => (
            <span key={index} className="fb-captions-line" data-caption-line>{text}</span>
          ))}
        </div>
      )}
    </div>
  );
}
