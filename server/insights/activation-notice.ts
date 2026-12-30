import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SseClient } from "../index-leaves/sseClient.ts";
import { principalDir } from "../people/principal-dir.ts";
import { deliverSseFrame } from "../streams/sse-fanout.ts";
import { productInsightsActivationNotice } from "./events-store.ts";

/** Activation and later connections compete for the same account marker.
 * The principal-folder eraser removes it. Keep it out of the anonymous log
 * and the notice out of shared replay, including on another device. */
export function sendInsightsNoticeOnce(dataDir: string, client: SseClient): void {
  const person = client.approvalUserId?.trim().toLowerCase();
  if (!person || person.startsWith("anon:") || client.res.destroyed || client.res.writableEnded) return;

  try {
    const folder = principalDir(dataDir, person);
    const marker = join(folder, "insights-notice-seen");
    if (existsSync(marker)) return;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
    const payload = { kind: "notify", notification: productInsightsActivationNotice() };
    if (deliverSseFrame(client, "notify", `data: ${JSON.stringify(payload)}\n\n`) !== "sent") {
      rmSync(marker, { force: true });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      console.warn("Could not record the product insights notice.");
    }
  }
}
