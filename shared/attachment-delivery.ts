/** The bot's copy into the chat attachment store. Source paths and turn
 * capabilities stay on the server. Preview/download has its own lifecycle. */
export type AttachmentDelivery = { name: string; process?: string } & (
  | { status: "copying"; percent?: number }
  | { status: "failed"; canRetry?: boolean }
  | { status: "ready" }
);
