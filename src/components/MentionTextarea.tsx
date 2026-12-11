import { cn } from "@/lib/cn";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject, type TextareaHTMLAttributes } from "react";
import { mentionRanges, type MentionPeer } from "@/lib/mentions";
import { MentionText } from "./MentionText";

/** The in-flow text that reserves the field's height. A trailing newline
 * needs a mark after it or the last line collapses. An empty draft is one
 * line, the same as the placeholder. */
function sizerText(value: string): string {
  if (!value) return "\u200b";
  return value.endsWith("\n") ? `${value}\u200b` : value;
}

/** The previous field parked the caret one padding-bottom plus 1 px short of
 * the scroll maximum (the composer's hairline; a bare textarea keeps 2).
 * This field grows a frame later, so the browser first pins the caret to the
 * maximum and the scrolled text sits too high. Park it back. A draft with no
 * line break never calls this, so a plain key still measures nothing. */
function parkCaret(input: HTMLTextAreaElement): void {
  if ((input.selectionEnd ?? 0) < input.value.length) return;
  const pad = Number.parseFloat(getComputedStyle(input).paddingBottom) || 0;
  const max = input.scrollHeight - input.clientHeight;
  const reveal = Math.max(0, max - (pad + 1));
  if (input.scrollTop > reveal) input.scrollTop = reveal;
}

/** Past this, a draft can fill the six-line cap and grow a classic bar.
 * A short one-line key stays under it and does not read the box. */
const GUTTER_READ_AT = 120;

function draftMayScroll(text: string): boolean {
  return text.includes("\n") || text.length >= GUTTER_READ_AT;
}

/** Hibou 98's classic bar narrows the textarea. The mirror does not scroll,
 * so without this its text wraps wider than the caret. Overlay skins have
 * no bar; the variables stay 0 and the padding does not move. */
function syncMirrorGutter(input: HTMLTextAreaElement, mirror: HTMLElement): void {
  const style = getComputedStyle(input);
  const border = (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0);
  const bar = Math.max(0, Math.round(input.offsetWidth - input.clientWidth - border));
  const rtl = style.direction === "rtl";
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

function applyMirrorGutter(input: HTMLTextAreaElement, mirror: HTMLElement): void {
  if (!draftMayScroll(input.value)) {
    clearMirrorGutter(mirror);
    return;
  }
  syncMirrorGutter(input, mirror);
}

/** The first observation is the mount size; the layout effect already
 * measured a long draft. A later width change can show or hide a classic
 * bar with no key. A short draft clears and does not read the box. */
function watchMirrorWidth(input: HTMLTextAreaElement, mirror: HTMLElement): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  let width = -1;
  const observer = new ResizeObserver((entries) => {
    const next = Math.round(entries[0]?.contentRect.width ?? -1);
    if (next < 0 || next === width) return;
    const initial = width < 0;
    width = next;
    if (initial) return;
    applyMirrorGutter(input, mirror);
  });
  observer.observe(input);
  return () => observer.disconnect();
}

/** A native textarea retains selection, undo, IME and accessibility. Its
 * aria-hidden mirror paints mentions without changing wrapping or caret offsets.
 * Height comes from an in-flow sizer, not from the textarea. A plain key only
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
  const sizerRef = useRef<HTMLDivElement>(null);
  const external = String(valueProp ?? "");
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
  useEffect(() => {
    const input = inputRef.current;
    const sizer = sizerRef.current;
    const mirror = mirrorRef.current;
    if (!input || !sizer || !mirror) return;
    let frame = 0;
    let follow = 0;
    const onInput = () => {
      // A shrink must not let the previous frame measure the bar back on.
      if (!draftMayScroll(input.value) && follow) {
        cancelAnimationFrame(follow);
        follow = 0;
      }
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const text = input.value;
        latest.current = text;
        const sizerNode = sizer.firstChild;
        const mirrorNode = mirror.firstChild;
        const plain = mentionRanges(text, peersRef.current, everyoneRef.current).length === 0;
        if (plain && sizerNode?.nodeType === Node.TEXT_NODE && mirrorNode?.nodeType === Node.TEXT_NODE) {
          sizerNode.nodeValue = sizerText(text);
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
        // One line never scrolls, and reading the box there would lay the
        // window out on the plain-key path. A line break parks the caret.
        // A draft long enough to grow a classic bar pads the mirror. When
        // that draft shrinks, the bar goes away and the old pad would wrap
        // the highlight before the caret, so the short path clears it and
        // does not read the box.
        if (draftMayScroll(text)) {
          if (follow) cancelAnimationFrame(follow);
          follow = requestAnimationFrame(() => {
            follow = 0;
            if (!draftMayScroll(input.value)) {
              clearMirrorGutter(mirror);
              return;
            }
            if (input.value.includes("\n")) parkCaret(input);
            syncMirrorGutter(input, mirror);
            mirror.scrollTop = input.scrollTop;
            mirror.scrollLeft = input.scrollLeft;
          });
        } else {
          clearMirrorGutter(mirror);
        }
      });
    };
    input.addEventListener("input", onInput);
    const stopWidth = watchMirrorWidth(input, mirror);
    return () => {
      input.removeEventListener("input", onInput);
      stopWidth();
      if (frame) cancelAnimationFrame(frame);
      if (follow) cancelAnimationFrame(follow);
    };
  }, [inputRef]);
  const sync = useCallback(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  }, [inputRef]);
  const shown = latest.current;
  // A saved draft, or a shell render while text is already there, does not
  // go through the key path. Pad the mirror once then. A short draft clears
  // a gutter left by a longer one and does not read the box.
  useLayoutEffect(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    applyMirrorGutter(input, mirror);
  }, [shown, inputRef]);
  const plainShown = mentionRanges(shown, peers, everyone).length === 0;
  return <div className={cn("mention-editor relative min-w-0 flex-1 self-center", wrapperClassName)}>
    <div ref={sizerRef} aria-hidden="true" className="mention-editor-sizer">{sizerText(shown)}</div>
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
  </div>;
}
