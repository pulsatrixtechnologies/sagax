import type { BotDeletionAudience } from "./bot-deletion-audience.ts";

export interface PendingBotDeletion {
  botId: string;
  threadIds: string[];
  temporaryBrowser?: string;
  audience?: BotDeletionAudience;
}

export type FinishBotDeletion = (botId: string, temporaryBrowser?: string) => Promise<boolean | Error | void>;