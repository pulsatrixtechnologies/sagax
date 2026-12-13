import type { Bot } from "@/state/store";
import type { FloatingTheme } from "../floating-bots/theme";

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
  drag: boolean;
  failed: boolean;
  needs: boolean;
  relaunch: boolean;
};
export type QuickView = {
  permission?: PermissionView;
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
  | { kind: "start"; botId?: string }
  | { kind: "choose" | "open"; botId: string }
  | { kind: "send"; botId: string; text: string }
  | { kind: "close" };

declare global {
  interface Window {
    quickPanel?: {
      input(action: Exclude<QuickAction, { kind: "start" }> | { kind: "size"; height: number; card?: boolean } | { kind: "permission"; action: PermissionAction }): void;
      subscribe(cb: (view: QuickView) => void): () => void;
    };
  }
}
