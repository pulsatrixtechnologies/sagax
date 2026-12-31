import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SseClient } from "../index-leaves/sseClient.ts";
import { principalDir } from "../people/principal-dir.ts";
import { deliverSseFrame } from "../streams/sse-fanout.ts";
import { productInsightsActivationNotice } from "./events-store.ts";

function noticeFolder(dataDir: string, id?: string) {
  const person = id?.trim().toLowerCase();
  return person && !person.startsWith("anon:") ? principalDir(dataDir, person) : undefined;
}

const marker = (folder: string) => join(folder, "insights-notice-seen");

/** Only display receipts compete for the account marker. The principal-folder
 * eraser removes it and no identity enters the anonymous event log. */
export function recordInsightsDisplay(dataDir: string, id?: string) {
  const folder = noticeFolder(dataDir, id);
  if (!folder) return undefined;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(marker(folder), "", { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

/** Keep the notice out of shared replay. A successful write proves no display. */
export function sendPendingInsightsNotice(dataDir: string, client: SseClient): void {
  if (client.res.destroyed || client.res.writableEnded) return;
  try {
    const folder = noticeFolder(dataDir, client.approvalUserId);
    if (!folder || existsSync(marker(folder))) return;
    const payload = { kind: "notify", insightsNotice: true, notification: productInsightsActivationNotice() };
    deliverSseFrame(client, "notify", `data: ${JSON.stringify(payload)}\n\n`);
  } catch {
    console.warn("Could not send the product insights notice.");
  }
}
