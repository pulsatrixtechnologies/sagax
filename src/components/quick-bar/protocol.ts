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
  dictation: { phase: DictationPhase; text?: string; seconds: number; levels: number[] };
  call?: FloatingCall;
  dots?: number[];
  folded?: boolean;
}

export type Choice = Pick<Bot, "id" | "name" | "title" | "color" | "mascotLook">;
export type QuickMenu = {
  scope: string;
  bots: { id: string; name: string; unread: boolean; icon?: string }[];
  labels: { heading: string; unavailable: string; bar: string; app: string; usage: string; settings: string; quit: string };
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
export type QuickView = {
  permission?: PermissionView;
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
  | { kind: "start"; botId?: string }
  | { kind: "choose" | "open"; botId: string }
  | { kind: "send"; botId: string; text: string }
  | { kind: "close" };

declare global {
  interface Window {
    quickPanel?: {
      input(action: Exclude<QuickAction, { kind: "start" }> | { kind: "fold" | "expand" } | { kind: "grab" | "move"; x: number; y: number } | { kind: "size"; height: number; card?: boolean } | { kind: "permission"; action: PermissionAction }): void;
      subscribe(cb: (view: QuickView) => void): () => void;
    };
  }
}
