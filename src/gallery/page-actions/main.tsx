import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ReaderBoot } from "../../../shared/page-reader";
import { createCapabilityBroker, type CapabilityBroker } from "../../page-reader/capabilities";
import { readerApi } from "../../page-reader/api";
import { ReaderCapabilities } from "../../page-reader/ReaderCapabilities";
import "../../page-reader/reader.css";

const boot: ReaderBoot = {
  v: 1, lang: "fr", title: "Suivi du service", kind: "html", version: 1, pageId: "demo",
  me: { id: "person-a", name: "Ada" }, can: { share: false, annotate: false },
};

function Gallery() {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [broker, setBroker] = useState<CapabilityBroker | null>(null);
  useEffect(() => {
    if (!frame) return;
    const next = createCapabilityBroker({
      frame: () => frame.contentWindow,
      pageId: "demo", version: 1, signedIn: true, lang: "fr",
      api: (path, init) => readerApi(`/gallery/page-actions${path}`, init),
      openUrl: () => undefined, openRef: () => false,
    });
    const handle = (event: MessageEvent) => { void next.onMessage(event); };
    window.addEventListener("message", handle);
    void next.start();
    setBroker(next);
    return () => window.removeEventListener("message", handle);
  }, [frame]);
  const search = new URLSearchParams(window.location.search);
  return <div style={{ background: "var(--sr-pop)", color: "var(--sr-pop-ink)", minHeight: "100vh", fontFamily: "var(--sr-font)" }}>
    <div style={{ padding: "0.6rem 1rem", display: "flex", justifyContent: "flex-end" }}>
      {broker && <ReaderCapabilities boot={boot} broker={broker} />}
    </div>
    <iframe ref={setFrame} title={boot.title} sandbox="allow-scripts" src={`/gallery/page-actions/frame?${search}`} style={{ display: "block", width: "100%", height: "calc(100vh - 55px)", border: 0 }} />
  </div>;
}
document.body.style.margin = "0";
createRoot(document.getElementById("root")!).render(<Gallery />);
