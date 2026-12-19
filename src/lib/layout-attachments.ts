// The attachment ceilings a layout's message box applies (the `attachments`
// slot of src/lib/interface-layout.ts, #8699). "sagax" adds nothing: the
// shared ceilings of src/lib/composer-attachments.ts stand alone. "grok" is
// what Grok Bot publishes for one message: 20 attachments, and 25 MB for one
// image. Both are narrower than what the server takes (32 images, 32 MB for
// one image), so this is a rule of that message box only: the server, the
// API and the other layouts keep their own ceilings, which are still checked
// after this one. The ceilings this layout shares with Sagax (200 MB of
// images together, 250 MB for a document, 1 GB for a video) stay where they
// are.
import type { Attachment } from "./composer-attachments";
import { t } from "./i18n";
import { INTERFACE_LAYOUTS, interfaceLayoutChoice, type InterfaceLayout } from "./interface-layout";

export type AttachmentCeilingSet = InterfaceLayout["attachments"];

export interface AttachmentCeilings {
  /** Files and images one message carries, together. */
  perMessage: number;
  /** One image, in bytes. */
  imageBytes: number;
}

const MB = 1024 * 1024;
const CEILINGS: Readonly<Record<AttachmentCeilingSet, AttachmentCeilings | null>> = {
  sagax: null,
  grok: { perMessage: 20, imageBytes: 25 * MB },
};

export function attachmentCeilingsFor(set: AttachmentCeilingSet): AttachmentCeilings | null {
  return CEILINGS[set];
}

/** The ceilings of the layout the person wears now, or null when it adds none. */
export function activeAttachmentCeilings(): AttachmentCeilings | null {
  return CEILINGS[INTERFACE_LAYOUTS[interfaceLayoutChoice.get()].attachments];
}

/** What counts toward a message's attachments: its files and its images. A
 * long paste kept as text and a quoted passage are words, not files. */
function counts(attachment: Attachment): boolean {
  return attachment.kind === "file" || attachment.kind === "image";
}

function refusal(message: string): Error {
  return Object.assign(new Error(message), { status: 413 });
}

/** Refuse, before any byte is uploaded, the file that would take the message
 * past the layout's ceilings. The sentence is the box's notice. */
export function assertLayoutAttachment(
  ceilings: AttachmentCeilings | null,
  file: { type: string; size: number },
  pending: readonly Attachment[],
): void {
  if (!ceilings) return;
  if (file.type.startsWith("image/") && file.size > ceilings.imageBytes) {
    throw refusal(t("composer.attachLimit.image", { size: ceilings.imageBytes / MB }));
  }
  if (pending.filter(counts).length >= ceilings.perMessage) {
    throw refusal(t("composer.attachLimit.count", { count: ceilings.perMessage }));
  }
}

/** The attachments already made (a file taken by its path, a recorded clip,
 * a picture of the screen) that still fit the message, in order, and the
 * notice when some did not. */
export function fitLayoutAttachments(
  ceilings: AttachmentCeilings | null,
  pending: readonly Attachment[],
  additions: readonly Attachment[],
): { kept: Attachment[]; notice: string | null } {
  if (!ceilings) return { kept: [...additions], notice: null };
  let room = ceilings.perMessage - pending.filter(counts).length;
  const kept = additions.filter((attachment) => !counts(attachment) || room-- > 0);
  return {
    kept,
    notice: kept.length < additions.length ? t("composer.attachLimit.count", { count: ceilings.perMessage }) : null,
  };
}
