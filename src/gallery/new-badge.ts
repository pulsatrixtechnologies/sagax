// Draw all three proposals on the real Settings gallery fixture.
import { INTERFACE_LAYOUT_KEY } from "../lib/interface-layout";

const url = new URL(location.href);
const params = url.searchParams;
params.set("section", "general");
params.set("subPage", "general.appearance");
if (!params.has("lang")) params.set("lang", "fr");
history.replaceState(null, "", url);
const variant = params.get("variant") ?? "A";
document.body.dataset.preview = variant;
Object.assign(globalThis, { __APP_VERSION__: "0.8.212" });
localStorage.setItem(INTERFACE_LAYOUT_KEY, params.get("skin")?.startsWith("reference") ? "grok" : "sagax");
const observer = new MutationObserver(() => {
  const header = document.querySelector("[data-settings-subpage] nav");
  if (!header || !document.querySelector("[data-setting-new]")) return;
  observer.disconnect();
  if (variant === "B") {
    for (const badge of document.querySelectorAll<HTMLElement>("[data-setting-new]")) badge.tabIndex = 0;
  }
  if (variant === "C") {
    const action = document.createElement("button");
    action.className = "ml-auto mr-10 shrink-0 text-[13px] text-ink underline underline-offset-2";
    action.textContent = params.get("lang") === "fr" ? "Tout marquer comme vu" : "Mark all as seen";
    action.onclick = () => {
      document.body.dataset.cleared = "";
      action.remove();
    };
    header.after(action);
  }
});
observer.observe(document.body, { childList: true, subtree: true });
await import("./settings-pages");
