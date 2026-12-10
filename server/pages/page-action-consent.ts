import { createHash, randomBytes } from "node:crypto";
import { pageActionsAdded, pageActionScope, type PageAction } from "../../shared/page-actions.ts";
import type { PageAccess } from "../../shared/published-pages.ts";
import type { PageError, PageRecord, PageVersionRecord } from "./page-record-types.ts";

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

export interface PagePublicationInput {
  version: number;
  access: PageAccess;
  expiresAt: number | null;
  by?: string;
  actionFingerprint?: string;
}

function refuse(status: PageError["status"], code: string, error: string): PageError {
  return { ok: false, status, code, error };
}

export function publishPageVersion(
  page: PageRecord,
  input: PagePublicationInput,
  now: number,
  actionsFor: (version?: number) => readonly PageAction[],
): PageRecord | PageError {
  const version = page.versions.find((entry) => entry.n === input.version);
  if (!version) return refuse(404, "no_version", "This version does not exist.");
  if (version.state === "declined") return refuse(409, "declined", "This version was declined.");
  const actions = actionsFor(version.n);
  if (actions.length) {
    const fingerprint = pageActionFingerprint(actions);
    const owner = page.ownerId?.toLowerCase() ?? "owner";
    const consent = input.actionFingerprint === fingerprint && (input.by?.toLowerCase() ?? "owner") === owner
      ? { by: owner, fingerprint, author: version.botId ?? page.botId, at: now }
      : inheritedActionConsent(page, actions, actionsFor());
    if (!consent) return refuse(409, "action_consent", "Review this version's actions in Share, then publish.");
    version.actionConsent = consent;
    page.namedActionsOnly = true;
  }
  for (const entry of page.versions) if (entry.state === "published" && entry.n !== version.n) entry.state = "proposed";
  version.state = "published";
  page.currentVersion = version.n;
  if (page.status === "published" && page.access !== input.access) {
    page.history.push({ at: now, action: "access", ...(input.by ? { by: input.by } : {}) });
  }
  page.status = "published";
  page.access = input.access;
  page.expiresAt = input.expiresAt;
  page.linkId ??= randomBytes(16).toString("base64url");
  page.history.push({ at: now, action: "publish", version: version.n, ...(input.by ? { by: input.by } : {}) });
  return page;
}
