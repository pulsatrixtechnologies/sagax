import type { Bot } from "@/state/store";
import type { FloatingTheme } from "../floating-bots/theme";

export type Choice = Pick<Bot, "id" | "name" | "title" | "color" | "mascotLook">;
export type QuickMenu = {
  scope: string;
  bots: { id: string; name: string; unread: boolean; icon?: string }[];
  labels: { heading: string; unavailable: string; bar: string; app: string; usage: string; settings: string; quit: string };
};
export type QuickView = {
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
      input(action: Exclude<QuickAction, { kind: "start" }> | { kind: "size"; height: number }): void;
      subscribe(cb: (view: QuickView) => void): () => void;
    };
  }
}
