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

/** Folders of the people who saw the notice while their marker could not be
 * written. Until a restart they count as seen; each connection tries the
 * write again. */
const unsaved = new Set<string>();

/** Only display receipts compete for the account marker. The principal-folder
 * eraser removes it and no identity enters the anonymous event log. True for
 * the receipt that wrote it, false when it was there, undefined without an
 * account. */
export function recordInsightsDisplay(dataDir: string, id?: string): boolean | "unsaved" | undefined {
  const folder = noticeFolder(dataDir, id);
  return folder ? record(folder) : undefined;
}

function record(folder: string): boolean | "unsaved" {
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(marker(folder), "", { flag: "wx", mode: 0o600 });
    unsaved.delete(folder);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST" && existsSync(marker(folder))) {
      unsaved.delete(folder);
      return false;
    }
    unsaved.add(folder);
    console.warn("Could not save that the product insights notice was seen.");
    return "unsaved";
  }
}

/** The account is gone, and with it what is held here. */
export function forgetInsightsDisplay(dataDir: string, id: string): void {
  const folder = noticeFolder(dataDir, id);
  if (folder) unsaved.delete(folder);
}

function send(client: SseClient, extra: { insightsNotice?: true }): void {
  const payload = { kind: "notify", ...extra, notification: productInsightsActivationNotice() };
  deliverSseFrame(client, "notify", `data: ${JSON.stringify(payload)}\n\n`);
}

/** Keep the notice out of shared replay. A successful write proves no display. */
export function sendPendingInsightsNotice(dataDir: string, client: SseClient): void {
  if (client.res.destroyed || client.res.writableEnded) return;
  try {
    const folder = noticeFolder(dataDir, client.approvalUserId);
    if (!folder || existsSync(marker(folder))) return;
    if (unsaved.has(folder)) {
      record(folder);
      return;
    }
    send(client, { insightsNotice: true });
  } catch {
    console.warn("Could not send the product insights notice.");
  }
}

/** The moment insights turn on: every connected stream. A stream with no
 * account (a device paired for chat only, a local service) has nowhere to
 * keep a receipt: it gets the plain notice now, and nothing later. */
export function announceInsights(dataDir: string, clients: Iterable<SseClient>): void {
  for (const client of clients) {
    const id = client.approvalUserId?.trim();
    if (id && !id.startsWith("anon:")) sendPendingInsightsNotice(dataDir, client);
    else if (!client.res.destroyed && !client.res.writableEnded) send(client, {});
  }
}
