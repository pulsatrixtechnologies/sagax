import type { Bot } from "@/state/store";
import type { FloatingTheme } from "../floating-bots/theme";

import type { FloatingCall, FloatingCallAction } from "../floating-bots/protocol";
import type { DictationEngine } from "@/lib/composer-dictation";
import type { DictationPhase } from "../useComposerDictation";

export type VoiceHelp = import("../voice-mode/voice-access-card").VoiceUnavailableAction | "microphone";

export type VoiceAction =
  | { kind: "voiceHelp"; botId: string; action: VoiceHelp }
  | { kind: "dictate"; botId: string; action: "start" | "stop" | "cancel"; text?: string }
  | { kind: "callText"; botId: string; text: string }
  | { kind: "call"; botId: string; action: FloatingCallAction; patch?: Record<string, unknown>; voice?: string };

export interface QuickVoice {
  engine: DictationEngine | null;
  offer: boolean;
  error?: string;
  actions?: VoiceHelp[];
  dictation: { phase: DictationPhase; text?: string; seconds: number; levels: number[]; final?: string };
  call?: FloatingCall;
  dots?: number[];
  folded?: boolean;
}

export type Choice = Pick<Bot, "id" | "name" | "title" | "color" | "mascotLook">;
/** What the menu of the menu bar item shows: each own bot's row ("Name · Role" in `label`) and the menu's texts. */
export type QuickMenu = {
  scope: string;
  dot?: { botId: string; visible: boolean; chord: string | null };
  /** The person's layout opens the bar on a quick entry: its key does not start pointing there. */
  quickEntry?: true;
  bots: { id: string; name: string; label: string; unread: boolean; busy?: boolean; waiting?: boolean; icon?: string }[];
  labels: { unavailable: string; bar: string; point: string; app: string; usage: string; settings: string; quit: string };
};
export type PermissionAction = "pick" | "dismiss" | "allow" | "retry" | "drag" | "relaunch" | "accessibility" | "screen";
export type PermissionView = {
  state: "entry" | "before" | "closed" | "accessibility" | "screen" | "granted";
  list?: keyof typeof import("./permissionLabels").permissionLabels;
  canPick: boolean;
  drag: boolean;
  failed: boolean;
  needs: boolean;
  relaunch: boolean;
};
/** What a person picked in another app, as the main process read it. */
export type PickContent =
  | { kind: "element"; app: string; window?: string; icon?: string; title: string; text: string }
  | { kind: "selection"; app: string; window?: string; icon?: string; text: string };
/** A chip of the bar: the app it came from and what was taken there, quoted when it is the person's highlighted text. */
export type PickChip = { id: string; app: string; /** The title of its window, sent with the message. */ window?: string; icon?: string; label: string; quoted: boolean };
export type PickNote = keyof typeof import("./pick-messages").pickMessages;
/** The conversation a pick would go to (pickTarget.ts): the viewer's own bot, on the thread the bar shows. */
export type PickTarget = { kind: "privateBot"; account: string; viewer: string; botId: string; threadId: string; revision: number };
export type PickFrame = { x: number; y: number; width: number; height: number };
export type EntryThread = { botId: string; threadId: string; title: string };
export type QuickView = {
  dot?: string[];
  entry?: { recent: EntryThread[]; current?: string; creating?: boolean; failed?: boolean };
  permission?: PermissionView;
  /** The conversation a pick would go to: read by the main process, which starts and ends every pick. */
  target?: PickTarget | null;
  picks?: PickChip[];
  pickNote?: PickNote;
  /** Set on the window that covers the screen while the person picks: the outline under the pointer, the
   * system's role for it, its app's name and icon (PNG in base64) and its own title, and the outlines already picked. */
  picking?: { frame?: PickFrame | null; role?: string; app?: string; icon?: string; title?: string; picked?: PickFrame[];
    /** The title of the window the element stands in. */
    window?: string;
    /** Point and chat (#11705): the bot's mascot left the desktop and follows the pointer here. */
    mascot?: boolean;
    /** The last press found nothing it could read; the words and the earlier picks are still there. */
    missed?: boolean;
    /** Where the system's pointer was when the main process last drew the layer, so the arrow shows before any move. */
    pointer?: { x: number; y: number };
    /** Where the Quick bar's window is inside the layer (D-20261217-017): the layer draws the bar in that frame. */
    bar?: { x: number; y: number; width: number } };
  /** What the person kept of the mascot's layer (Customize, zone mascotPoint); all of it when absent. */
  pointParts?: string[];
  voice?: QuickVoice;
  bots: Choice[];
  selected: string;
  locale: string;
  app: string;
  theme?: FloatingTheme;
  answer?: {
    lines: { id: string; user: boolean; text: string }[];
    waiting: boolean;
    error: boolean;
    busy: boolean;
  };
};
export type QuickAction =
  | VoiceAction
  | { kind: "start"; dot?: boolean; botId?: string }
  /** pass: the point layer the pick was taken in; replace: a plain click there, which takes this pick in place of
   * the ones taken earlier in the same layer (the add key keeps them). */
  | { kind: "picked"; target: { viewer: string; botId: string; threadId: string }; pick: PickContent; pass?: number; replace?: boolean }
  | { kind: "pickEnd"; reason: string }
  | { kind: "unpick"; id: string }
  | { kind: "pickAt"; more?: boolean }
  /** The layer's field holds words (or no longer does): the layer does not close by itself under them. */
  | { kind: "typing"; on: boolean }
  | { kind: "choose" | "open" | "read"; botId: string; threadId?: string }
  | { kind: "send"; botId: string; text: string }
  | { kind: "close" };

declare global {
  interface Window {
    quickPanel?: {
      input(action: Exclude<QuickAction, { kind: "start" }> | { kind: "fold" | "expand" | "grab" | "move" } | { kind: "size"; height: number; card?: boolean } | { kind: "permission"; action: PermissionAction }): void;
      subscribe(cb: (view: QuickView) => void): () => void;
    };
  }
}
