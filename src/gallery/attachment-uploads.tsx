/** Real upload chips with invented data only. ?lang=fr&before=1 renders
 * the pinned base component saved by the screenshot recipe in scratch. */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AttachmentGallery } from "../components/AttachmentGallery";
import { ComposerAttachments } from "../components/ComposerAttachments";
import { handoffAttachmentImagePreview, type Attachment } from "../lib/composer-attachments";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, prefersDarkScheme, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
await loadLocale(params.get("lang") ?? "en");
applySkin((params.get("skin") ?? (prefersDarkScheme() ? "graphite" : "daylight")) as SkinId);
const beforeModule = "/.omb-scratch/work/ComposerAttachments.before.tsx";
const Chips = params.has("before")
  ? (await import(/* @vite-ignore */ beforeModule)).ComposerAttachments
  : ComposerAttachments;

function Gallery() {
  const [items, setItems] = useState<Attachment[]>([
    { kind: "file", id: "clip", name: "synthetic-demo.mp4", path: "", size: 600 * 1024 ** 2, uploading: true, uploadProgress: 58 },
    { kind: "file", id: "retry", name: "synthetic-report.pdf", path: "", size: 120 * 1024 ** 2, uploading: false, uploadError: t("composer.upload.interrupted") },
  ]);
  return <main className="min-h-screen bg-panel p-6 text-ink">
    <div className="mx-auto max-w-[760px] rounded-2xl border border-hairline bg-panel p-4">
      <Chips items={items} onAdd={() => {}} onRemove={(id: string) => setItems((current) => current.filter((item) => item.id !== id))}
        onChangeCitation={() => {}} onDisplayInChatBox={() => {}} allowImages notice={null} onNotice={() => {}}
        uploadImage={async () => null} onRetry={(id: string) => setItems((current) => current.map((item) => item.id === id ? { ...item, uploading: true, uploadProgress: 0, uploadError: undefined } as Attachment : item))} />
    </div>
  </main>;
}
const fileNames = ["library-inventory.csv", "meeting-notes.md", "budget.pdf", "reading-list.txt",
  "calendar.csv", "agenda.md", "checklist.md", "notes.txt", "summary.pdf"];
const photo = "library-sample.png";
const sample = await fetch("/brand/character-icons/sprout.png");
handoffAttachmentImagePreview(photo, URL.createObjectURL(await sample.blob()));

function DeliveryGallery() {
  const message = { threadId: "gallery", messageId: "delivery" };
  const [retried, setRetried] = useState(false);
  useEffect(() => {
    const previous = window.fetch;
    window.fetch = (input, init) => {
      if (String(input) !== "/api/threads/gallery/messages/delivery/attachment-retry") return previous(input, init);
      setRetried(true);
      return Promise.resolve(new Response("{}", { headers: { "content-type": "application/json" } }));
    };
    return () => { window.fetch = previous; };
  }, []);
  return (
    <main className="min-h-screen bg-app p-5 text-ink">
      <div data-rich-attachments-example="" className="mx-auto flex max-w-lg flex-col items-start gap-3">
        <AttachmentGallery images={[photo]} beneath eager />
        <AttachmentGallery message={message} files={fileNames.map((name) => ({ path: name, name, private: true }))} beneath />
        <div className="flex flex-wrap gap-1.5">
          <AttachmentGallery delivery={{ status: "copying", name: "branch-photos.zip", percent: 64 }} message={message} />
          {retried
            ? <AttachmentGallery files={[{ path: "supplier-list.csv", name: "supplier-list.csv", private: true }]} message={message} beneath />
            : <AttachmentGallery delivery={{ status: "failed", name: "supplier-list.csv", canRetry: true }} message={message} />}
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(params.has("delivery") ? <DeliveryGallery /> : <Gallery />);
