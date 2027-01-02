import { createRoot } from "react-dom/client";
import { ConfirmProvider } from "@/components/ConfirmProvider";
import { PdfViewer } from "@/components/PdfViewer";
import { UiCustomizeChrome, UiCustomizeContextMenu, UiCustomizeProvider } from "@/components/ui-customize";
import { loadLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { createStoreSource, StoreSourceContext } from "@/state/store-selector";
import "../styles.css";

const query = new URLSearchParams(location.search);
const layout = (query.get("layout") ?? "sagax") as InterfaceLayoutId;
interfaceLayoutChoice.set(layout);
document.documentElement.dataset.skin = (layout === "grok" ? "reference" : layout) + "-" + (query.get("theme") ?? "light");
await loadLocale(query.get("lang") ?? "en");

const source = createStoreSource({ bots: [{ id: "atlas", threadId: "demo" }] }, () => {});
const root = createRoot(document.getElementById("root")!);
root.render(
  <StoreSourceContext.Provider value={source}>
    <ConfirmProvider>
      <UiCustomizeProvider>
        <UiCustomizeChrome />
        <UiCustomizeContextMenu />
        <PdfViewer path="Atlas.pdf" name={query.get("name") ?? "Atlas.pdf"} message={{ threadId: "demo", messageId: "demo" }}
          returnFocus={null} onClose={() => root.unmount()} />
      </UiCustomizeProvider>
    </ConfirmProvider>
  </StoreSourceContext.Provider>,
);
