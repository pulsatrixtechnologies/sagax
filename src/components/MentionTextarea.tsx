import { cn } from "@/lib/cn";
import { useCallback, useRef, type RefObject, type TextareaHTMLAttributes } from "react";
import { type MentionPeer } from "@/lib/mentions";
import { MentionText } from "./MentionText";

/** The in-flow text that reserves the field's height. A trailing newline
 * needs a mark after it or the last line collapses. An empty draft is one
 * line, the same as the placeholder. */
function sizerText(value: string): string {
  if (!value) return "\u200b";
  return value.endsWith("\n") ? `${value}\u200b` : value;
}

/** A native textarea retains selection, undo, IME and accessibility. Its
 * aria-hidden mirror paints mentions without changing wrapping or caret offsets.
 * Height comes from an in-flow sizer, not from the textarea: sizing the field
 * to its text from inside text insertion lays out the whole window on every key. */
export function MentionTextarea({ inputRef, peers, everyone = false, wrapperClassName, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  /** Classes for the flex child around the editor: the composer uses it to
   * move the editor onto its own line when the row is too narrow. */
  wrapperClassName?: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  peers: readonly MentionPeer[];
  everyone?: boolean;
}) {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const value = String(props.value ?? "");
  const sync = useCallback(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  }, [inputRef]);
  return <div className={cn("mention-editor relative min-w-0 flex-1 self-center", wrapperClassName)}>
    <div aria-hidden="true" className="mention-editor-sizer">{sizerText(value)}</div>
    <div ref={mirrorRef} dir={props.dir} aria-hidden="true" className="mention-editor-mirror pointer-events-none absolute inset-0 overflow-hidden">
      {/* Chrome will not ellipsize a textarea's own placeholder, so the
          mirror paints it on one line while the field is empty. */}
      {!value && props.placeholder
        ? <span className="mention-editor-placeholder">{props.placeholder}</span>
        : <MentionText text={value} peers={peers} everyone={everyone} />}{"\n"}
    </div>
    <textarea {...props} ref={inputRef} onScroll={(event) => { sync(); props.onScroll?.(event); }} />
  </div>;
}
