import { describe, expect, it } from "vitest";

import { orderGalleryEntries, type GalleryEntry } from "@/components/conversation-gallery-context";
import { previewKeyAction, wrappedImageIndex } from "@/components/preview-controls";
import { composerImagePreviews } from "./composer-image-preview";
import type { Attachment } from "./composer-attachments";

function element(position: number): Element {
  return {
    isConnected: true,
    compareDocumentPosition(other: Element) {
      const theirs = (other as unknown as { position: number }).position;
      return theirs > position ? 4 : theirs < position ? 2 : 0;
    },
    position,
  } as unknown as Element;
}

const image = (id: string, name: string, previewUrl?: string): Attachment => ({
  kind: "image",
  id,
  path: previewUrl ? "" : `/tmp/${name}`,
  name,
  size: 12,
  mime: "image/png",
  ...(previewUrl ? { previewUrl } : {}),
});

describe("composer image queue", () => {
  it("arrows through every image chip and skips anything that is not an image", () => {
    const items: Attachment[] = [
      image("a", "one.png"),
      { kind: "file", id: "notes", path: "/tmp/notes.txt", name: "notes.txt", size: 4 },
      { kind: "paste", id: "paste", text: "hello", size: 5, lines: 1 },
      image("b", "two.png"),
      { kind: "image", id: "c", path: "notes/my file.png", name: "my file.png", size: 12, mime: "image/png" },
    ];
    const queue = composerImagePreviews(items);
    expect(queue.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(queue[0]?.image.name).toBe("one.png");
    expect(previewKeyAction("ArrowRight", queue.length)).toBe("next");
    expect(previewKeyAction("ArrowLeft", queue.length)).toBe("previous");
    expect(wrappedImageIndex(1, 1, queue.length)).toBe(0);
    expect(wrappedImageIndex(0, -1, queue.length)).toBe(1);
  });

  it("does not arrow a single image, and keeps a local preview when the path has no pixels yet", () => {
    const only = composerImagePreviews([image("solo", "solo.png")]);
    expect(only).toHaveLength(1);
    expect(previewKeyAction("ArrowRight", only.length)).toBeNull();
    expect(previewKeyAction("Escape", only.length)).toBe("close");
    const local = composerImagePreviews([image("draft", "draft.png", "blob:draft")]);
    expect(local.map((entry) => entry.image.src)).toEqual(["blob:draft"]);
    const empty: Attachment = { kind: "image", id: "empty", path: "", name: "empty.png", size: 1, mime: "image/png" };
    expect(composerImagePreviews([empty])).toEqual([]);
  });

  it("keeps the chat gallery in reading order, including wraparound", () => {
    const shot = (id: string, position: number): { id: string; entry: GalleryEntry } => ({
      id,
      entry: { element: element(position), image: { src: `/img/${id}.png`, name: id } },
    });
    const ordered = orderGalleryEntries([shot("third", 30), shot("first", 10), shot("second", 20)]);
    expect(ordered.map((entry) => entry.id)).toEqual(["first", "second", "third"]);
    expect(wrappedImageIndex(2, 1, ordered.length)).toBe(0);
    expect(wrappedImageIndex(0, -1, ordered.length)).toBe(2);
  });
});
