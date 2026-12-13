import { attachmentImageUrl, type Attachment } from "./composer-attachments";
import type { PreviewImage } from "@/components/preview-image";

export interface ComposerImagePreview {
  id: string;
  image: PreviewImage;
}

/** Every image chip, in chip order. A file, a paste, or an image with no pixels is not in the queue. */
export function composerImagePreviews(items: readonly Attachment[]): ComposerImagePreview[] {
  const previews: ComposerImagePreview[] = [];
  for (const item of items) {
    if (item.kind !== "image") continue;
    const fromPath = attachmentImageUrl(item.path);
    const src = fromPath ?? item.previewUrl;
    if (!src) continue;
    previews.push({
      id: item.id,
      image: fromPath
        ? { src: fromPath, name: item.name, downloadUrl: fromPath, downloadName: item.name }
        : { src, name: item.name },
    });
  }
  return previews;
}
