import { createHash } from "node:crypto";
import { pageActionsAdded, pageActionScope, type PageAction } from "../../shared/page-actions.ts";
import type { PageRecord, PageVersionRecord } from "./page-record-types.ts";

export function pageActionFingerprint(actions: readonly PageAction[]): string {
  return createHash("sha256").update(pageActionScope(actions)).digest("hex");
}

export function actionConsentValid(page: PageRecord, version: PageVersionRecord | undefined, actions: readonly PageAction[]): boolean {
  const consent = version?.actionConsent;
  return Boolean(consent && consent.by === (page.ownerId?.toLowerCase() ?? "owner") && consent.fingerprint === pageActionFingerprint(actions));
}

export function inheritedActionConsent(page: PageRecord, actions: readonly PageAction[], current: readonly PageAction[]) {
  const previous = page.versions.find((entry) => entry.n === page.currentVersion);
  if (!actionConsentValid(page, previous, current) || pageActionsAdded(actions, current).length) return undefined;
  return { ...previous!.actionConsent!, fingerprint: pageActionFingerprint(actions) };
}
