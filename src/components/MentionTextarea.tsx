import { cn } from "@/lib/cn";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject, type TextareaHTMLAttributes } from "react";
import { mentionRanges, type MentionPeer } from "@/lib/mentions";
import { MentionText } from "./MentionText";

/** The previous field parked the caret one padding-bottom plus 1 px short of
 * the scroll maximum (the composer's hairline; a bare textarea keeps 2).
 * This field grows a frame later, so the browser first pins the caret to the
 * maximum and the scrolled text sits too high. Park it back. A draft with no
 * line break never calls this, so a plain key still measures nothing. */
function parkCaret(input: HTMLTextAreaElement): void {
  if ((input.selectionEnd ?? 0) < input.value.length) return;
  const pad = metricsFor(input, false).paddingBottom;
  const max = input.scrollHeight - input.clientHeight;
  const reveal = Math.max(0, max - (pad + 1));
  if (input.scrollTop > reveal) input.scrollTop = reveal;
}

/** Past this, a wide field can fill the six-line cap and grow a classic bar.
 * A shorter one-line key still skips the read, unless the field is narrow
 * enough that this many characters already overflow, or a bar is padded. */
const GUTTER_READ_AT = 120;

/** A handful of letters cannot fill six lines, even in a 160 px field.
 * Clearing that draft does not read the box. */
const GUTTER_SKIP_UNDER = 8;

/** One em at the composer's 14 px size. The guess starts a line early, so a
 * wider glyph still measures before the bar appears. */
const WIDE_CHAR_PX = 14;

/** Horizontal padding on both sides (px-1) plus the classic bar. A 160 px
 * field still overflows at 118 characters, so the guess subtracts this
 * before it lets a key skip the read. */
const GUTTER_CHROME_PX = 4 + 4 + 16;

/** Width used until the field is observed. 160 px is the narrow field that
 * still shows a classic bar under 120 characters. */
const NARROW_FIELD_PX = 160;

function genuinelyShort(text: string): boolean {
  return !text.includes("\n") && text.length < GUTTER_SKIP_UNDER;
}

/** True when `after` is `before` with text inserted and nothing removed or replaced.
 * A field that only grew cannot have dropped a line or the classic bar, so a
 * key can reuse the last style read. */
export function onlyInserted(before: string, after: string): boolean {
  if (after.length < before.length) return false;
  let head = 0;
  while (head < before.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < before.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return head + tail === before.length;
}

type FieldMetrics = {
  direction: string;
  border: number;
  paddingBottom: number;
  maxHeight: number;
};

const fieldMetrics = new WeakMap<HTMLTextAreaElement, FieldMetrics>();

function readFieldMetrics(input: HTMLTextAreaElement): FieldMetrics {
  const style = getComputedStyle(input);
  const metrics: FieldMetrics = {
    direction: style.direction,
    border: (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0),
    paddingBottom: Number.parseFloat(style.paddingBottom) || 0,
    maxHeight: Number.parseFloat(style.maxHeight),
  };
  fieldMetrics.set(input, metrics);
  return metrics;
}

function metricsFor(input: HTMLTextAreaElement, refresh: boolean): FieldMetrics {
  if (!refresh) {
    const cached = fieldMetrics.get(input);
    if (cached) return cached;
  }
  return readFieldMetrics(input);
}

/** A skin, theme, font or text-size change can move padding and direction.
 * The next key must not keep the previous read. */
const THEME_METRICS = ["data-skin", "data-theme", "data-font", "data-chat-text-size"];

function watchThemeMetrics(onChange: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: THEME_METRICS });
  return () => observer.disconnect();
}

/** Characters that still fit in five lines at this width. The sixth line is
 * the cap, and the bar appears as that line fills. */
function charsBeforeScroll(width: number): number {
  const textWidth = Math.max(WIDE_CHAR_PX, width - GUTTER_CHROME_PX);
  const perLine = Math.max(1, Math.floor(textWidth / WIDE_CHAR_PX));
  return perLine * 5;
}

function gutterIsSet(mirror: HTMLElement): boolean {
  for (const name of ["--mention-bar-end", "--mention-bar-start"]) {
    const current = mirror.style.getPropertyValue(name);
    if (current && current !== "0px") return true;
  }
  return false;
}

function draftMayScroll(text: string, width: number, gutterSet: boolean): boolean {
  if (genuinelyShort(text)) return false;
  if (text.includes("\n") || text.length >= GUTTER_READ_AT) return true;
  if (gutterSet) return true;
  const known = width >= 0 ? width : NARROW_FIELD_PX;
  return text.length >= charsBeforeScroll(known);
}

/** Hibou 98's classic bar narrows the textarea. The mirror does not scroll,
 * so without this its text wraps wider than the caret. Overlay skins have
 * no bar; the variables stay 0 and the padding does not move. */
function syncMirrorGutter(input: HTMLTextAreaElement, mirror: HTMLElement, refresh = false): void {
  const metrics = metricsFor(input, refresh);
  const bar = Math.max(0, Math.round(input.offsetWidth - input.clientWidth - metrics.border));
  const rtl = metrics.direction === "rtl";
  const width = bar > 0 ? `${bar}px` : "0px";
  const end = rtl ? "0px" : width;
  const start = rtl ? width : "0px";
  if (mirror.style.getPropertyValue("--mention-bar-end") !== end) mirror.style.setProperty("--mention-bar-end", end);
  if (mirror.style.getPropertyValue("--mention-bar-start") !== start) mirror.style.setProperty("--mention-bar-start", start);
}

/** A draft that used to scroll and no longer does. The bar is gone, so a
 * leftover pad would wrap the highlight before the caret. Clearing does not
 * read the box: a short key must not lay the window out. */
function clearMirrorGutter(mirror: HTMLElement): void {
  for (const name of ["--mention-bar-end", "--mention-bar-start"]) {
    const current = mirror.style.getPropertyValue(name);
    if (current && current !== "0px") mirror.style.setProperty(name, "0px");
  }
}

/** The base gutter and a later width change follow the measured bar. A short
 * one-line draft clears and does not read the box. */
function applyMirrorGutter(input: HTMLTextAreaElement, mirror: HTMLElement): void {
  if (genuinelyShort(input.value)) {
    clearMirrorGutter(mirror);
    return;
  }
  syncMirrorGutter(input, mirror, true);
}

/** The first observation is the mount size; the layout effect already
 * measured a draft that can overflow. A later width change can show or hide
 * a classic bar with no key. A short draft clears and does not read the box.
 * The observed width is kept either way, so a key can decide without reading. */
function watchMirrorWidth(
  input: HTMLTextAreaElement,
  mirror: HTMLElement,
  onWidth: (width: number) => void,
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  let width = -1;
  const observer = new ResizeObserver((entries) => {
    const next = Math.round(entries[0]?.contentRect.width ?? -1);
    if (next < 0 || next === width) return;
    const initial = width < 0;
    width = next;
    onWidth(width);
    if (initial) return;
    applyMirrorGutter(input, mirror);
  });
  observer.observe(input);
  return () => observer.disconnect();
}

/** A native textarea retains selection, undo, IME and accessibility. Its
 * aria-hidden mirror paints mentions without changing wrapping or caret offsets.
 * A hidden native textarea measures wraps outside the editable field. A plain key only
 * writes the text nodes on the next frame and does not render: a render, or a
 * write during text insertion, lays the window out before the key is finished.
 * The shape of the mirror (placeholder, plain text, mention chips) still renders. */
export function MentionTextarea({ inputRef, peers, everyone = false, wrapperClassName, value: valueProp, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** Classes for the flex child around the editor: the composer uses it to
   * move the editor onto its own line when the row is too narrow. */
  wrapperClassName?: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  peers: readonly MentionPeer[];
  everyone?: boolean;
}) {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLTextAreaElement>(null);
  // Native textarea values use LF even when a draft came from Windows.
  const external = String(valueProp ?? "").replace(/\r\n?/g, "\n");
  const latest = useRef(external);
  const peersRef = useRef(peers);
  peersRef.current = peers;
  const everyoneRef = useRef(everyone);
  everyoneRef.current = everyone;
  const [, renderShape] = useState(0);
  // A parent render (a restore, a cleared send) is the only time `external`
  // moves. Keys write the text nodes themselves.
  useEffect(() => {
    const input = inputRef.current;
    if (input && input.value !== external) input.value = external;
    if (latest.current === external) return;
    latest.current = external;
    renderShape((n) => n + 1);
  }, [external, inputRef]);
  const sync = useCallback(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  }, [inputRef]);
  const shown = latest.current;
  const nativeSizing = globalThis.CSS?.supports("field-sizing", "content") ?? false;
  const applyHeight = useCallback((height: number) => {
    const input = inputRef.current;
    if (!input) return;
    const next = `${height}px`;
    if (input.style.height !== next) input.style.height = next;
  }, [inputRef]);
  const measureFallback = useCallback(() => {
    const input = inputRef.current;
    const sizer = sizerRef.current;
    if (!input || !sizer) return;
    const max = metricsFor(input, false).maxHeight;
    applyHeight(Number.isFinite(max) ? Math.min(sizer.scrollHeight, max) : sizer.scrollHeight);
  }, [inputRef, applyHeight]);
  useLayoutEffect(() => {
    const sizer = sizerRef.current;
    if (sizer && sizer.value !== shown) sizer.value = shown;
    if (!nativeSizing) measureFallback();
  }, [shown, nativeSizing, measureFallback]);
  useLayoutEffect(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    const sizer = sizerRef.current;
    if (!input || !mirror || !sizer || typeof ResizeObserver === "undefined") return;
    // The height write lands on the next frame. Written inside the callback,
    // the new box is measured in the same frame's second round; the write is
    // delivered again, and when the delivered box matches nothing the browser
    // ends the round as "ResizeObserver loop completed with undelivered
    // notifications" (one per height change, #7389).
    let frame = 0;
    let pendingHeight: number | null = null;
    const writeHeight = () => {
      frame = 0;
      if (pendingHeight === null) return;
      const height = pendingHeight;
      pendingHeight = null;
      applyHeight(height);
    };
    const observer = new ResizeObserver((entries) => {
      if (entries.some(({ target }) => target === input)) {
        // The classic scrollbar is already included in the mirror padding.
        sync();
      }
      const size = entries.find(({ target }) => target === sizer);
      if (!size) return;
      // The native probe is out of flow. Its height changes only on a real
      // wrap, and the browser supplies it without a layout read on every key.
      const height = size.borderBoxSize?.[0]?.blockSize;
      if (nativeSizing && height !== undefined) {
        pendingHeight = height;
        if (!frame) frame = requestAnimationFrame(writeHeight);
      } else {
        measureFallback();
      }
    });
    observer.observe(sizer, { box: "border-box" });
    observer.observe(input);
    if (!nativeSizing) document.fonts?.addEventListener("loadingdone", measureFallback);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      if (!nativeSizing) document.fonts?.removeEventListener("loadingdone", measureFallback);
    };
  }, [inputRef, nativeSizing, applyHeight, measureFallback, sync]);
  useEffect(() => {
    const input = inputRef.current;
    const sizer = sizerRef.current;
    const mirror = mirrorRef.current;
    if (!input || !sizer || !mirror) return;
    let frame = 0;
    let follow = 0;
    let fieldWidth = -1;
    const onInput = () => {
      const before = latest.current;
      // A shrink must not let the previous frame measure the bar back on.
      if (!draftMayScroll(input.value, fieldWidth, gutterIsSet(mirror)) && follow) {
        cancelAnimationFrame(follow);
        follow = 0;
      }
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const text = input.value;
        latest.current = text;
        sizer.value = text;
        if (!nativeSizing) measureFallback();
        const mirrorNode = mirror.firstChild;
        const plain = mentionRanges(text, peersRef.current, everyoneRef.current).length === 0;
        if (plain && mirrorNode?.nodeType === Node.TEXT_NODE) {
          mirrorNode.nodeValue = text || "\u200b";
          const placeholder = mirror.querySelector(".mention-editor-placeholder");
          if (placeholder instanceof HTMLElement) {
            const next = text ? "none" : "";
            if (placeholder.style.display !== next) placeholder.style.display = next;
          } else if (!text) {
            // A redraw while the field held text used to leave the span
            // unmounted. Emptiness flipped and the hint never came back.
            renderShape((n) => n + 1);
          }
        } else {
          renderShape((n) => n + 1);
        }
        // A short one-line key never scrolls, and reading the box there would
        // lay the window out. A line break parks the caret. A draft that can
        // overflow, including 118 characters in a 160 px field, pads the
        // mirror from the measured bar. When that bar is gone the pad clears.
        // The short path does not read the box.
        if (draftMayScroll(text, fieldWidth, gutterIsSet(mirror))) {
          if (follow) cancelAnimationFrame(follow);
          follow = requestAnimationFrame(() => {
            follow = 0;
            if (!draftMayScroll(input.value, fieldWidth, gutterIsSet(mirror))) {
              clearMirrorGutter(mirror);
              return;
            }
            if (input.value.includes("\n")) parkCaret(input);
            // Inserting text cannot drop a line or the classic bar, so the
            // style read from the last shrink, width change or theme stays.
            syncMirrorGutter(input, mirror, !onlyInserted(before, input.value));
            mirror.scrollTop = input.scrollTop;
            mirror.scrollLeft = input.scrollLeft;
          });
        } else {
          clearMirrorGutter(mirror);
        }
      });
    };
    input.addEventListener("input", onInput);
    const stopWidth = watchMirrorWidth(input, mirror, (next) => { fieldWidth = next; });
    const stopTheme = watchThemeMetrics(() => applyMirrorGutter(input, mirror));
    return () => {
      input.removeEventListener("input", onInput);
      stopWidth();
      stopTheme();
      if (frame) cancelAnimationFrame(frame);
      if (follow) cancelAnimationFrame(follow);
    };
  }, [inputRef, nativeSizing, measureFallback]);
  // A saved draft, or a shell render while text is already there, does not
  // go through the key path. Pad the mirror from the measured bar once then.
  // A short draft clears a gutter left by a longer one and does not read the box.
  useLayoutEffect(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    applyMirrorGutter(input, mirror);
  }, [shown, inputRef, props.className]);
  const plainShown = mentionRanges(shown, peers, everyone).length === 0;
  return <div className={cn("mention-editor relative min-w-0 flex-1 self-center", wrapperClassName)}>
    {/* The input is deeper than the probe so its resize can be reported in
        the same observer cycle after the probe sets its height. */}
    <div className="relative">
      <div ref={mirrorRef} dir={props.dir} aria-hidden="true" className="mention-editor-mirror pointer-events-none absolute inset-0 overflow-hidden">
        {/* Chrome will not ellipsize a textarea's own placeholder, so the
            mirror paints it on one line while the field is empty. A plain draft
            stays a text node, so a key can update it without rendering. */}
        {plainShown ? (shown || "\u200b") : <MentionText text={shown} peers={peers} everyone={everyone} />}{"\n"}
        {plainShown && props.placeholder
          ? <span className="mention-editor-placeholder" style={shown ? { display: "none" } : undefined}>{props.placeholder}</span>
          : null}
      </div>
      <textarea {...props} defaultValue={external} ref={inputRef} onScroll={(event) => { sync(); props.onScroll?.(event); }} />
    </div>
    <textarea
      ref={sizerRef}
      aria-hidden="true"
      inert
      readOnly
      rows={1}
      dir={props.dir}
      wrap={props.wrap}
      className={cn(props.className, "mention-editor-sizer")}
      defaultValue={shown}
    />
  </div>;
}
