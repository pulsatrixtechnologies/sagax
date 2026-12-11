import { memo, useEffect, useState } from "react";
import { MessageSquareQuote, Reply, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { peerLine } from "@/lib/peer-message";
import { replyAuthor, replySnippet } from "@/lib/replies";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";

/** The soft quote strip, shared by a reply and a page's selected passage on
 * a sent message (#4099). */
export const QUOTE_STRIP = "flex min-w-0 items-center gap-2 rounded-2xl bg-ink/[0.06] text-ink-secondary";
export const QUOTE_STRIP_COMPACT = "py-1 ps-2.5 pe-2 text-[12.5px] leading-5";

/** The message a sent message answers, in the same soft strip family as the
 * composer's reply strip: a speech-bubble quote, who, a one-line excerpt. A
 * click jumps to it. */
export function ReplyQuote({
  message,
  fallbackName,
  onJump,
  onClear,
  compact = false,
}: {
  message: Message;
  fallbackName?: string;
  onJump?: () => void;
  onClear?: () => void;
  compact?: boolean;
}) {
  const name = replyAuthor(message, fallbackName);
  const body = (
    <>
      <MessageSquareQuote size={compact ? 14 : 15} strokeWidth={1.5} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
      <span className="sr-only">{t("chat.reply.replyingTo", { name })}: </span>
      <span aria-hidden="true" className="shrink-0 font-medium text-ink">{name}</span>
      <span dir="auto" className="min-w-0 flex-1 truncate">{replySnippet(peerLine(message)?.body ?? message.text ?? "")}</span>
    </>
  );
  return (
    <div className={cn(QUOTE_STRIP, compact ? QUOTE_STRIP_COMPACT : "py-1.5 ps-3 pe-1.5 text-[13px] leading-5")}>
      {onJump ? (
        <button type="button" onClick={onJump} className="flex min-w-0 flex-1 items-center gap-2 rounded-xl text-start hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" title={t("chat.reply.jump")}>
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2">{body}</div>
      )}
      {onClear && (
        <button type="button" onClick={onClear} aria-label={t("chat.reply.cancel")} className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-ink/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          <X size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function observedAttr(name: string): string {
  if (typeof document === "undefined") return "";
  return document.documentElement.getAttribute(name) ?? "";
}

/** The document's skin or language. A memoized row cannot see a module
 * variable, and the shell does not re-render for a skin or a catalog change. */
function useObservedAttr(name: string): string {
  const [value, setValue] = useState(() => observedAttr(name));
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const element = document.documentElement;
    const pull = () => {
      const next = element.getAttribute(name) ?? "";
      setValue((current) => (current === next ? current : next));
    };
    const observer = new MutationObserver(pull);
    observer.observe(element, { attributes: true, attributeFilter: [name] });
    return () => observer.disconnect();
  }, [name]);
  return value;
}

interface ReplyStripProps {
  message: Message;
  fallbackName?: string;
  onClear?: () => void;
  /** The row's own state (kind and channel). A change draws the strip again. */
  rowState?: string;
  /** Active skin. A change draws the strip again. */
  theme?: string;
  /** Active catalog language. A change draws the strip again. */
  locale?: string;
  /** The person's profile name. A change draws the strip again. */
  settingsName?: string;
  /** Called on each render so a test can see a skipped one. */
  onPaint?: () => void;
}

function sameReplyStrip(prev: ReplyStripProps, next: ReplyStripProps): boolean {
  return prev.message === next.message
    && prev.rowState === next.rowState
    && prev.theme === next.theme
    && prev.locale === next.locale
    && prev.settingsName === next.settingsName
    && prev.fallbackName === next.fallbackName
    && prev.onClear === next.onClear
    && prev.onPaint === next.onPaint;
}

/** The message being replied to, as one soft strip at the top of the
 * composer box: the reply arrow, a one-line excerpt and a small x. Who it
 * answers is in its accessible name and tooltip. Memoized: a keystroke in
 * the field does not redraw it, and its own message, state, theme, language
 * or the person's settings still do. */
export const ComposerReplyStrip = memo(function ComposerReplyStrip({
  message,
  fallbackName,
  onClear,
  rowState,
  theme,
  locale,
  settingsName,
  onPaint,
}: ReplyStripProps) {
  const skin = useObservedAttr("data-skin");
  const lang = useObservedAttr("lang");
  onPaint?.();
  const who = t("chat.reply.replyingTo", { name: replyAuthor(message, fallbackName) });
  const excerpt = replySnippet(peerLine(message)?.body ?? message.text ?? "");
  const shownTheme = theme || observedAttr("data-skin") || skin;
  const shownLocale = locale || observedAttr("lang") || lang;
  return (
    <div
      role="group"
      aria-label={who}
      title={who}
      data-composer-reply=""
      data-reply-state={rowState ?? ""}
      data-reply-theme={shownTheme}
      data-reply-locale={shownLocale}
      data-reply-settings={settingsName ?? ""}
      className="mb-1 flex min-w-0 items-center gap-2 rounded-2xl bg-ink/[0.06] py-1.5 ps-3 pe-1.5 text-[13px] leading-5 text-ink-secondary"
    >
      <Reply size={15} strokeWidth={1.5} aria-hidden="true" className="shrink-0 rtl:-scale-x-100" />
      <span className="sr-only">{who}: </span>
      <span dir="auto" className="min-w-0 flex-1 truncate">{excerpt}</span>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label={t("chat.reply.cancel")}
          title={t("chat.reply.cancel")}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-ink/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <X size={14} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}, sameReplyStrip);
