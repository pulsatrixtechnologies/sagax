// A frame of the bot's computer in the transcript. The frame is a screenshot
// the user often needs to actually read, so it opens in the same viewer as
// attached images rather than sitting as an inert thumbnail-sized <img>.
//
// The pixels always come from the server's image route: live frames and
// transcript pages carry only a flag, so one path serves both.
import { useState } from "react";
import { ZoomIn } from "lucide-react";

import { AttachmentPreviewDialog, type MessageAttachmentContext, type PreviewImage } from "@/components/AttachmentPreview";
import { MessageExtra } from "@/components/BlockActions";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";

/** The viewer entry for one frame; the image route doubles as its download. */
export function screenFramePreview(message: MessageAttachmentContext, mime = "image/png"): PreviewImage {
  const src = `/api/threads/${encodeURIComponent(message.threadId)}/messages/${encodeURIComponent(message.messageId)}/image`;
  return {
    src,
    name: t("chat.botScreen"),
    downloadUrl: src,
    downloadName: mime === "image/jpeg" ? "screen.jpg" : "screen.png",
  };
}

/** Nothing when the server holds no image for this screen message. */
export function ScreenFrame({ threadId, message }: { threadId: string; message: Message }) {
  const [open, setOpen] = useState(false);
  if (!message.hasImage && !message.png) return null;
  const image = screenFramePreview({ threadId, messageId: message.id }, message.mime);
  const viewer = open && <AttachmentPreviewDialog image={image} onClose={() => setOpen(false)} />;
  // A finished session's last frame nobody asked for (#9883): one row, the
  // picture itself only once opened. Customize can hide it.
  // The transcript row clips what is painted outside it: the focus ring is
  // drawn inside, and the Customize frame gets a margin of its own.
  if (message.finalCapture) {
    return (
      <MessageExtra id="finalCapture" className="m-1.5 self-start rounded-xl">
        <div className="flex justify-start" data-final-capture="">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={t("attach.previewAria", { name: t("chat.finalScreen") })}
            className="group/capture flex max-w-full items-center gap-3 rounded-xl border border-hairline/40 bg-panel py-1.5 pl-1.5 pr-3 text-left text-sm transition-colors hover:bg-raised focus-visible:-outline-offset-2!"
          >
            <img src={image.src} alt="" loading="lazy" className="h-10 w-16 shrink-0 rounded-lg bg-inset object-cover object-top" />
            <span className="min-w-0 truncate text-ink">{t("chat.finalScreen")}</span>
            <ZoomIn size={13} aria-hidden className="shrink-0 text-ink-tertiary" />
          </button>
        </div>
        {viewer}
      </MessageExtra>
    );
  }
  return (
    <div className="flex justify-start">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("attach.previewAria", { name: image.name })}
        className="group/image relative w-fit max-w-[min(42rem,78%)] overflow-hidden rounded-2xl border border-hairline/40 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <img
          src={image.src}
          alt={image.name}
          className="block max-w-full transition duration-ui group-hover/image:scale-[1.015]"
        />
        <span
          aria-hidden
          className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover/image:opacity-100 group-focus-within/image:opacity-100"
        >
          <ZoomIn size={13} />
        </span>
      </button>
      {viewer}
    </div>
  );
}
