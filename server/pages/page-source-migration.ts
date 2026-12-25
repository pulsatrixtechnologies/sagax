// The stored artifacts move into the page registry once (M-20261210-003,
// D-20261209-036; the plan's section 4). Each artifact of artifacts.json
// becomes the page that refreshes itself (page-source-store.ts) under the
// same id, so an older card, a window address, an older client and the
// bot's old tools keep resolving the same thing. Kept as they were: the
// owner, the bot and the conversation, the title and the document, every
// earlier document as a page version numbered by its old `rev` (all of
// them, past the page cap of 20, as the artifact store kept them), each
// version's source and data, the source and interval, the refresh state
// and last data, the pin (favorite) and the window (popped, bounds). The
// page is private to its person: a draft, never published, no link.
//
// Idempotent and resumable: an id the registry already holds is left as it
// is; the pages and their contents are written before what is kept beside
// the index, and artifacts.json is renamed aside (artifacts.json.moved,
// out of every read) only once every artifact is in the registry. An
// artifact that cannot move (an id the registry cannot hold) stays in
// artifacts.json, read as before beside the pages.
import { existsSync, renameSync } from "node:fs";

import { writeFileAtomic } from "../atomic.ts";
import { readAtRestTextSync } from "../encryption/content-at-rest.ts";
import { createArtifactStore } from "../artifacts/artifacts.ts";
import type { PageRecord } from "./page-record-types.ts";
import { readPageSourceSidecar, sourcePageRecord, sourcePageVersion, type PageSourceRegistry } from "./page-source-store.ts";

const PAGE_ID = /^[A-Za-z0-9_-]{8,40}$/;

export interface PageSourceMigration {
  moved: string[];
  /** Already in the registry: a run after an interrupted one. */
  present: string[];
  /** Left in artifacts.json: ids the registry cannot hold. */
  left: string[];
  /** Where artifacts.json went, when everything moved. */
  aside?: string;
}

/** Move every stored artifact into the page registry, once. */
export function migrateStoredArtifacts(options: {
  /** artifacts.json */
  file: string;
  /** page-sources.json, what page-source-store.ts keeps beside the index */
  sources: string;
  pages: PageSourceRegistry;
}): PageSourceMigration {
  const report: PageSourceMigration = { moved: [], present: [], left: [] };
  if (!existsSync(options.file)) return report;
  // the artifact store's own reading: the same checks, nothing written
  const stored = createArtifactStore({ file: options.file });
  const kept = readPageSourceSidecar(options.sources);
  let sidecarChanged = false;
  const moving: Array<{ record: PageRecord; contents: Array<[number, string]> }> = [];
  for (const artifact of stored.all()) {
    if (!PAGE_ID.test(artifact.id)) {
      report.left.push(artifact.id);
      continue;
    }
    const present = options.pages.get(artifact.id);
    if (present) {
      report.present.push(artifact.id);
      if (Object.hasOwn(kept, artifact.id)) continue;
    }
    const earlier = [...new Map(stored.versions(artifact.id).map((version) => [version.rev, version])).values()].sort((a, b) => a.rev - b.rev);
    const last = earlier.at(-1)?.rev ?? 0;
    const head = Math.max(artifact.rev, last + 1);
    if (!present) {
      const versions = [
        ...earlier.map((version) => sourcePageVersion(version.rev, { ...version, botId: artifact.botId }, version.at)),
        sourcePageVersion(head, artifact, artifact.updatedAt),
      ];
      const { html: _html, data: _data, refresh: _refresh, rev: _rev, ...fields } = artifact;
      moving.push({ record: sourcePageRecord(fields, versions), contents: [...earlier.map((version): [number, string] => [version.rev, version.html]), [head, artifact.html]] });
      report.moved.push(artifact.id);
    }
    const versionData = Object.fromEntries(earlier.filter((version) => version.data).map((version) => [String(version.rev), version.data!]));
    kept[artifact.id] = {
      rev: head,
      refresh: artifact.refresh,
      ...(artifact.data ? { data: artifact.data } : {}),
      ...(Object.keys(versionData).length ? { versions: versionData } : {}),
    };
    sidecarChanged = true;
  }
  if (moving.length) {
    // the contents first, then the index that names them: one save
    options.pages.change((pages, write) => {
      for (const { record, contents } of moving) {
        for (const [n, content] of contents) write(record.id, n, content);
        pages.push(record);
      }
    });
  }
  // An interruption after the index save leaves the legacy file as the recovery source.
  if (sidecarChanged) writeFileAtomic(options.sources, JSON.stringify({ version: 1, pages: kept }), { mode: 0o600 });
  if (!report.left.length) {
    report.aside = `${options.file}.moved`;
    renameSync(options.file, report.aside);
  }
  return report;
}

/** Account deletion: the file the move set aside keeps this person's artifacts
 * whole. Their entries leave it; the others stay as they were. */
export function forgetPersonMovedArtifacts(file: string, principalId: string): void {
  const aside = `${file}.moved`;
  if (!existsSync(aside)) return;
  const who = principalId.trim().toLowerCase();
  const parsed = JSON.parse(readAtRestTextSync(aside)) as { artifacts?: Array<{ id?: string; ownerPrincipalId?: string }>; history?: Record<string, unknown> };
  const theirs = new Set((parsed.artifacts ?? []).filter((row) => row.ownerPrincipalId?.trim().toLowerCase() === who).map((row) => row.id));
  if (!theirs.size) return;
  const history = Object.fromEntries(Object.entries(parsed.history ?? {}).filter(([id]) => !theirs.has(id)));
  writeFileAtomic(aside, JSON.stringify({ ...parsed, artifacts: parsed.artifacts!.filter((row) => !theirs.has(row.id)), ...(parsed.history ? { history } : {}) }), { mode: 0o600 });
}
