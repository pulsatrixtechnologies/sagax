// What the page may read, in the reader's bar (#3413 lot 1b): nothing the
// page can use is invisible. A button (only when this version declares a
// capability) opens the list: the data it reads with the reader's own
// access, the reader's name and role, opening links and chats. The same
// popover carries the organization's Ask first card and the confirmation of
// a link the page asks to open that no data answer named: the page is
// outside, the reader clicks here. In the page's person's look (reader.css).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Eye, Link2, ShieldQuestion, X } from "lucide-react";

import { pageCapabilitiesAct, pageCapabilitiesAny } from "../../shared/page-capabilities";
import { readerText, type ReaderBoot, type ReaderStringKey } from "../../shared/page-reader";
import { splitAddress, type CapabilityBroker, type PendingLink } from "./capabilities";

export function ReaderCapabilities({ boot, broker }: { boot: ReaderBoot; broker: CapabilityBroker }) {
  const state = useSyncExternalStore(broker.subscribe, broker.getState, broker.getState);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const text = (key: ReaderStringKey, values?: Record<string, string>) => readerText(boot.lang, key, values);
  const pending = state.approvals.length + state.links.length;
  const close = useCallback(() => setOpen(false), []);
  const shown = open || pending > 0;
  useEffect(() => {
    if (!shown) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && !ref.current?.contains(target) && !target.closest("[data-reader-caps]")) close();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [shown, close]);
  const caps = state.caps;
  // a page that declares nothing shows nothing: the bar is as it was
  if (!pageCapabilitiesAny(caps)) return null;
  const reads = caps.data.map((name) => state.reads.find((entry) => entry.name === name)?.label ?? name);
  // a page that also keeps, adds, asks or acts says what it may do, not only read
  const acts = pageCapabilitiesAct(caps);
  const title = text(acts ? "capTitleDo" : "capTitle");
  const label = text(acts ? "capDoes" : "capReads");
  return (
    <div className="sr-anchor sr-anchor-caps">
      <button type="button" className="sr-bar-button" data-reader-caps aria-expanded={shown} aria-haspopup="dialog" aria-label={label} title={text(acts ? "capDoesHint" : "capReadsHint")} onClick={() => setOpen((value) => !value)}>
        <Eye size={14} aria-hidden="true" />
        <span className="sr-bar-label">{label}</span>
      </button>
      {shown && (
        <div ref={ref} role="dialog" aria-label={title} data-page-caps-panel className="sr-popover">
          <div className="sr-popover-head">
            <h2>{title}</h2>
            {pending === 0 && <button type="button" className="sr-icon-button" aria-label={text("close")} onClick={close}><X size={15} aria-hidden="true" /></button>}
          </div>
          <ul className="sr-people sr-cap-list">
            {reads.map((label) => <li key={label} className="sr-row" data-cap-read><span className="sr-row-text"><span>{label}</span></span></li>)}
            {caps.viewer && <li className="sr-row" data-cap-viewer><span className="sr-row-text"><span>{text("capViewer")}</span></span></li>}
            {caps.open && <li className="sr-row" data-cap-open><span className="sr-row-text"><span>{text("capOpen")}</span></span></li>}
            {caps.files?.includes("download") && <li className="sr-row" data-cap-file><span className="sr-row-text"><span>{text("capFile")}</span></span></li>}
            {caps.files?.includes("add") && <li className="sr-row" data-cap-files-add><span className="sr-row-text"><span>{text("capFilesAdd")}</span></span></li>}
            {Object.values(caps.store ?? {}).some((rule) => rule.scope === "shared") && <li className="sr-row" data-cap-store><span className="sr-row-text"><span>{text("capStoreShared")}</span></span></li>}
            {Object.values(caps.store ?? {}).some((rule) => rule.scope === "reader") && <li className="sr-row" data-cap-store-mine><span className="sr-row-text"><span>{text("capStoreReader")}</span></span></li>}
            {caps.model && <li className="sr-row" data-cap-model><span className="sr-row-text"><span>{text("capModel")}</span></span></li>}
            {caps.propose && <li className="sr-row" data-cap-propose><span className="sr-row-text"><span>{text("capPropose")}</span></span></li>}
            {caps.actions?.map((action) => <li key={action.name} className="sr-row" data-cap-action><span className="sr-row-text"><span>{text(action.name === "renameTicket" ? "capRenameTicket" : "capUpdateTimeNote", { scope: action.targets.join(", ") })}</span></span></li>)}
            {Object.entries(caps.connectors ?? {}).map(([connector, tools]) => <li key={`c:${connector}`} className="sr-row" data-cap-connector><span className="sr-row-text"><span>{text("capConnector", { connector, tools: tools.join(", ") })}</span></span></li>)}
          </ul>
          <p className="sr-muted sr-cap-scope">{text(acts ? "capScopeDo" : "capScope")}</p>
          {state.refresh && (
            <div className="sr-muted sr-cap-scope" data-cap-refresh>
              {state.refresh.error
                ? <span title={state.refresh.error}>{text("capRefreshFailed")}</span>
                : state.refresh.waiting
                  ? <span>{text("capRefreshQueued")}</span>
                  : state.refresh.at !== null
                    ? <span>{text("capRefreshed", { when: new Date(state.refresh.at).toLocaleString(boot.lang === "fr" ? "fr-CA" : "en-CA") })}</span>
                    : null}
              <button type="button" className="sr-button sr-button-small" data-cap-refresh-now onClick={() => void broker.refreshNow()}>{text("capRefreshNow")}</button>
            </div>
          )}
          {state.approvals.map((entry) => (
            <div key={entry.id} className="sr-confirm sr-cap-card" role="alert" data-cap-approval={entry.name}>
              <span className="sr-cap-card-title"><ShieldQuestion size={14} aria-hidden="true" />{text(entry.by === "page" ? "capAct" : entry.by === "person" ? "capOwnAsk" : "capAsk")}</span>
              <span>{text(entry.name.startsWith("connector:") || entry.name.startsWith("action:") || entry.name === "model" ? "capActWhat" : "capAskWhat", { what: entry.label })}</span>
              <div className="sr-confirm-actions">
                <button type="button" className="sr-button sr-button-small" data-cap-decline onClick={() => broker.resolveApproval(entry.id, "decline")}>{text("decline")}</button>
                {entry.always && <button type="button" className="sr-button sr-button-small" data-cap-always onClick={() => broker.resolveApproval(entry.id, "always")}>{text("capAlways")}</button>}
                <button type="button" className="sr-button sr-button-small sr-button-primary" data-cap-allow onClick={() => broker.resolveApproval(entry.id, "once")}>{text("capAllow")}</button>
              </div>
            </div>
          ))}
          {state.links.map((entry) => <LinkCard key={entry.id} entry={entry} broker={broker} text={text} />)}
        </div>
      )}
    </div>
  );
}

/** The address a page asks to open, in full: the host first, in semibold,
 * then the path, query and fragment as written under it, cut in the middle
 * only when long, with a way to see it all. */
function LinkCard({ entry, broker, text }: { entry: PendingLink; broker: CapabilityBroker; text: (key: ReaderStringKey, values?: Record<string, string>) => string }) {
  const [all, setAll] = useState(false);
  const address = splitAddress(entry.url);
  return (
    <div className="sr-confirm sr-cap-card" role="alert" data-cap-link>
      <span className="sr-cap-card-title"><Link2 size={14} aria-hidden="true" />{text("capLinkTitle")}</span>
      <span className="sr-cap-address" title={entry.url}>
        <strong className="sr-cap-host" data-cap-host>{address.host}</strong>
        {address.rest && <code className="sr-cap-url" data-cap-rest>{all ? address.rest : address.short}</code>}
      </span>
      {address.cut && <button type="button" className="sr-link sr-cap-more" data-cap-more aria-expanded={all} onClick={() => setAll((value) => !value)}>{text(all ? "capLinkLess" : "capLinkMore")}</button>}
      <span>{text("capLinkNote")}</span>
      <div className="sr-confirm-actions">
        <button type="button" className="sr-button sr-button-small" data-cap-link-cancel onClick={() => broker.resolveLink(entry.id, "cancel")}>{text("cancel")}</button>
        {entry.always && <button type="button" className="sr-button sr-button-small" data-cap-link-always title={text("capLinkAlwaysHint")} onClick={() => broker.resolveLink(entry.id, "always")}>{text("capLinkAlways")}</button>}
        <button type="button" className="sr-button sr-button-small sr-button-primary" data-cap-link-open onClick={() => broker.resolveLink(entry.id, "open")}>{text("capLinkOpen")}</button>
      </div>
    </div>
  );
}
