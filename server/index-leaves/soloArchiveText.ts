// @ts-nocheck
/** soloArchiveText (#1388). Pure move from server/index.ts. */
import { INLINE_TOTAL_MAX_BYTES, inlineAttachmentText } from "../attachments/attachment-staging.ts";

export type Host = Record<string, any>;

export function createSoloArchiveText(getHost: () => Host): any {
function soloArchiveText(text: string, opensNoFiles = false): { text: string; annotated: boolean } {
  const host = getHost();
  const { ATTACHMENTS_DIR, isArchiveAttachment } = host;
  const files = host.attachedFilesInText(text, ATTACHMENTS_DIR);
  // An engine with no file tools of its own (an API engine, a turn with none
  // mounted) can only read what the message itself carries: a small text
  // upload rides along as its content, newest first, within one turn budget
  // (the same rule and the same block server/attachments/attachment-staging.ts
  // uses where the tools run elsewhere).
  const bodies = new Map<string, string>();
  if (opensNoFiles) {
    const budget = { left: INLINE_TOTAL_MAX_BYTES };
    for (const file of [...files].sort((a, b) => b.start - a.start)) {
      if (isArchiveAttachment(file.file)) continue; // an archive carries its own texts
      const block = inlineAttachmentText(file, budget);
      if (block !== null) bodies.set(file.file, block);
    }
  }
  const listed = files.filter((file) => isArchiveAttachment(file.file) || bodies.has(file.file));
  if (!listed.length) return { text, annotated: false };
  let out = text;
  for (const file of [...listed].sort((a, b) => b.start - a.start)) {
    const block = bodies.get(file.file);
    const note = block ?? host.archiveNote({ name: file.name, manifest: host.storedArchiveManifest(file.file), extractedPath: host.localExtractedPath(file.serverPath), when: "ready", texts: host.archiveInlineTexts(file.serverPath) });
    out = `${out.slice(0, file.end)}\n${note}${out.slice(file.end)}`;
  }
  return { text: out, annotated: true };

}
  return soloArchiveText;
}
