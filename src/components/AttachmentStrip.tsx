// The strip of files over the message box. With `motion` (the Claude layout,
// #11827) it unfolds with its first file, each new file moves in, a file the
// person removes fades out where it stood, and the others travel to their new
// place. The page is laid out at its final size from the first frame: only
// transform, opacity and clip move, so the message box never does.
import { Component, createRef, type ReactNode } from "react";
import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import { pageZoom } from "@/lib/popover-placement";

interface Props {
  /** The files in their order, one child each. */
  ids: readonly string[];
  /** Another draft is another message: its files are simply there. */
  draftId?: string;
  motion: boolean;
  /** The files the person took away, as opposed to a sent or replaced draft. */
  removed: ReadonlySet<string>;
  children: ReactNode;
}
interface Seen { node: HTMLElement; box: DOMRect }
type Before = { files: Map<string, Seen>; host: HTMLElement | null } | null;

const fits = (strip: HTMLElement) => strip.scrollHeight <= strip.clientHeight + 1;

export class AttachmentStrip extends Component<Props> {
  private strip = createRef<HTMLDivElement>();
  private running: Animation[] = [];
  private leaving = new Set<HTMLElement>();

  /** Where each file shows, mid-travel included, just before the page changes. */
  getSnapshotBeforeUpdate(previous: Props): Before {
    const { ids, draftId, motion } = this.props;
    if (!motion || draftId !== previous.draftId || prefersReducedMotion()) return null;
    if (ids.length === previous.ids.length && ids.every((id, at) => id === previous.ids[at])) return null;
    const strip = this.strip.current;
    const files = new Map<string, Seen>();
    previous.ids.forEach((id, at) => {
      const node = strip?.children[at];
      if (node instanceof HTMLElement) files.set(id, { node, box: node.getBoundingClientRect() });
    });
    return { files, host: strip?.parentElement ?? null };
  }

  componentDidUpdate(previous: Props, _state: unknown, before: Before): void {
    if (previous.draftId !== this.props.draftId) this.stop();
    if (!before) return;
    for (const animation of this.running) animation.cancel();
    this.running = [];
    const strip = this.strip.current;
    const timing = { duration: MOTION_MS.ui, easing: EASE.outQuint };
    if (strip && typeof strip.animate === "function") {
      const zoom = pageZoom(strip);
      const places = this.props.ids.map((id, at) => ({ node: strip.children[at] as HTMLElement, from: before.files.get(id)?.box }))
        .map((file) => ({ ...file, to: file.node.getBoundingClientRect() }));
      const travels = places.some(({ from, to }) => from && Math.hypot(from.left - to.left, from.top - to.top) >= 1);
      if (before.files.size === 0) this.running.push(strip.animate({ clipPath: ["inset(100% 0 0)", "inset(0)"] }, timing));
      // a file on its way from a line the strip no longer has is not cut by its edge
      else if (travels && fits(strip)) this.running.push(strip.animate({ overflow: ["visible", "visible"] }, timing));
      for (const { node, from, to } of places) {
        if (!from) this.running.push(node.animate({ opacity: [0, 1], transform: ["translateY(4px) scale(0.92)", "none"] }, timing));
        else if (Math.hypot(from.left - to.left, from.top - to.top) >= 1) {
          this.running.push(node.animate({ transform: [`translate(${(from.left - to.left) / zoom}px, ${(from.top - to.top) / zoom}px)`, "none"] }, timing));
        }
      }
    }
    for (const [id, file] of before.files) {
      if (this.props.removed.has(id) && !this.props.ids.includes(id) && before.host) this.leave(file, before.host);
    }
  }

  componentWillUnmount(): void {
    this.stop();
  }

  /** The removed file itself, out of the layout and of everyone's reach. */
  private leave({ node, box }: Seen, host: HTMLElement): void {
    if (typeof node.animate !== "function" || node.isConnected) return;
    const zoom = pageZoom(host);
    const frame = host.getBoundingClientRect();
    node.inert = true;
    node.setAttribute("aria-hidden", "true");
    node.removeAttribute("title");
    Object.assign(node.style, {
      position: "absolute", margin: "0", pointerEvents: "none",
      left: `${(box.left - frame.left) / zoom}px`, top: `${(box.top - frame.top) / zoom}px`, width: `${box.width / zoom}px`, height: `${box.height / zoom}px`,
    });
    // under the files that travel over it
    host.prepend(node);
    this.leaving.add(node);
    const gone = () => { node.remove(); this.leaving.delete(node); };
    const animation = node.animate({ opacity: [1, 0], transform: ["none", "scale(0.5)"] }, { duration: MOTION_MS.micro, easing: EASE.exit, fill: "forwards" });
    animation.onfinish = gone;
    animation.oncancel = gone;
  }

  private stop(): void {
    for (const animation of this.running) animation.cancel();
    this.running = [];
    for (const node of this.leaving) node.remove();
    this.leaving.clear();
  }

  render(): ReactNode {
    if (!this.props.ids.length) return null;
    return (
      <div ref={this.strip} data-composer-attachments="" className="-mx-2 -mt-2 mb-2 flex max-h-[40dvh] flex-wrap gap-2 overflow-y-auto overscroll-contain px-2 pt-2 pb-1">
        {this.props.children}
      </div>
    );
  }
}
