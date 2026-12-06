// The context every My profile view slot receives. Its own file so the
// frame and the slots both read it without importing each other (#6203).
import type { MutableRefObject } from "react";

export interface ProfileViewContext {
  /** The server is linked to a Perspicax organization. */
  organization: boolean;
  /** Back to the chat (the round close). */
  close: () => void;
  /** Routines' own back, as today's page has it. */
  onRoutinesBack: () => void;
  onOpenRoom: (id: string) => void;
  /** Set to a view's own back step (a detail inside it); Escape and Cmd+[
   * try it before going back one view. A page inside ProfileViewFrame sets it
   * with useProfileInnerBack. */
  innerBack: MutableRefObject<(() => boolean) | null>;
}
