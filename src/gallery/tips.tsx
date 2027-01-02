/** The app's tooltip (src/lib/tip-layer.ts) over every kind of control that
 * carries a title, for scripts/testing/tip-layer-ui.e2e.test.ts and headless
 * captures. Invented names. Not shipped in the app.
 * ?skin=<id>&lang=<code>&size=default|large|xlarge&dir=rtl&off=1 (no layer) */
import { StrictMode, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { LinkHoverCard } from "../components/LinkHoverCard";
import { MENU_BOX, MENU_ROW } from "../components/menu-look";
import { loadLocale } from "../lib/i18n";
import { trackInputModality } from "../lib/input-modality";
import { ariaKeyShortcuts } from "../lib/keyboard-shortcuts";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { installTipLayer } from "../lib/tip-layer";
import { holdTitle } from "../lib/tip-title";
import "../styles.css";
import "../styles/tip-layer.css";

const params = new URLSearchParams(location.search);
const skin = params.get("skin") as SkinId | null;
applySkin(skin && (SKIN_IDS as readonly string[]).includes(skin) ? skin : readSkin());
await loadLocale(params.get("lang") ?? "en");
document.documentElement.dataset.textSize = params.get("size") ?? "default";
if (params.get("dir")) document.documentElement.dir = params.get("dir")!;
trackInputModality();
// every control at once, for the accessibility tree read before and after
Object.assign(window, { holdEveryTitle: () => document.querySelectorAll("[data-cases] [title]").forEach((node) => holdTitle(node)) });
if (!params.has("off")) installTipLayer();

const ICON = "flex size-8 items-center justify-center rounded-lg bg-raised text-ink focus-visible:ring-2 focus-visible:ring-focus";
const LONG = "The backup of the front desk computer has waited since Monday morning for the network drive to come back, and starts again by itself as soon as it does. ".repeat(2).trim();
const Glyph = () => <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" /></svg>;
const Icon = ({ id, title, ...rest }: { id: string; title: string } & Record<string, unknown>) => <button type="button" id={id} title={title} className={ICON} {...rest}><Glyph /></button>;
const Corner = ({ at, children }: { at: string; children: ReactNode }) => <div className={`fixed ${at}`}>{children}</div>;

function Page() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pinned, setPinned] = useState(false);
  const [there, setThere] = useState(true);
  const [menu, setMenu] = useState(false);
  return (
    <main className="min-h-screen bg-app p-16 text-[14px] text-ink">
      <Corner at="left-1 top-1"><Icon id="top-left" title="Top left corner of the window" /></Corner>
      <Corner at="right-1 top-1"><Icon id="top-right" title="Top right corner of the window" /></Corner>
      <Corner at="bottom-1 left-1"><Icon id="bottom-left" title={LONG} /></Corner>
      <Corner at="bottom-1 right-1"><Icon id="bottom-right" title="Bottom right corner of the window" /></Corner>
      <div className="flex flex-wrap items-center gap-2" data-cases="">
        <Icon id="one" title="Attach a file" />
        <Icon id="two" title="Record a note" />
        <Icon id="three" title="Collapse sidebar" aria-keyshortcuts={ariaKeyShortcuts("toggle-sidebar")} />
        <Icon id="labelled" title="Open the calendar" aria-label="Open the calendar" />
        <Icon id="labelled-more" title="Shown to you only" aria-label="Notes" />
        <Icon id="disabled" title="Waiting for the computer" disabled />
        <Icon id="described" title="Extra words" aria-describedby="words" aria-label="Help" />
        <span id="words" className="sr-only">Words for a screen reader</span>
        <button type="button" id="text" title="Sends it now, without a check" className="rounded-lg bg-raised px-3 py-1.5">Send</button>
        <button type="button" id="same" title="Archive" className="rounded-lg bg-raised px-3 py-1.5">Archive</button>
        <button type="button" id="inside" title="Pepper" className="rounded-lg bg-raised px-3 py-1.5"><b>Pepper</b> <span>3 min</span></button>
        <button type="button" id="around" title="Open the panel" className="rounded-lg bg-raised px-3 py-1.5"><span id="name" title="Scout">Scout</span></button>
        <span id="name-lines" title={"Scout\nHelp"}><b>Scout</b> <span>Help</span></span>
        <span id="name-part" title="Scout"><b>Scout</b> <span>Help</span></span>
        <span id="name-inside" title="Ada"><b>Ada</b></span>
        <span id="repeat-description" title="Scout">Scout</span>
        <img id="same-alt" title="Cloud" alt="Cloud" width="20" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        <button id="same-reference" aria-labelledby="repeat-description" title="Open">Open</button>
        <button id="repeat-label" aria-labelledby="repeat-description" title="Scout">Scout</button>
        <button type="button" id="lines" title={"Pepper\nService desk"} className="rounded-lg bg-raised px-3 py-1.5"><b>Pepper</b> <span>Service desk</span></button>
        <button type="button" id="part" title="On" className="rounded-lg bg-raised px-3 py-1.5">Online</button>
        <button type="button" id="cut" title="Quarterly network inventory" className="w-28 truncate rounded-lg bg-raised px-3 py-1.5">Quarterly network inventory</button>
        <button type="button" id="hidden-text" title="Close the panel" className={ICON}><Glyph /><span className="sr-only">Close the panel</span></button>
        <a id="link" href="#x" title="Opens the plan">Plan</a>
        <span id="plain" title="July 4, 2026, 10:12">3 d</span>
        <span id="dot" title="Online" className="inline-block size-2 rounded-full bg-success" />
        <span id="image" role="img" title="High priority" className="inline-block size-3 bg-danger" />
        <img id="picture" alt="" title="Front desk" width="20" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        <img id="picture-alt" alt="Desk" title="Front desk" width="20" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        <input id="field" title="Name of the bot" className="w-24 rounded border border-hairline bg-inset" />
        <input id="field-hint" title="Name of the bot" placeholder="Pepper" className="w-24 rounded border border-hairline bg-inset" />
        <label>Team <input id="field-label" title="Shown to everyone" className="w-24 rounded border border-hairline bg-inset" /></label>
        <h2 id="heading" title="Made on Monday">Report</h2>
        <time id="time" title="July 4, 2026">Friday</time>
        <p id="words-line" title="Written by Pepper">Two tickets wait</p>
        <code id="code" title="A path">report.md</code>
        <ul><li id="item-line" title="First of two">Printer</li><li id="item-empty" title="Nothing yet" /></ul>
        <button type="button" id="with-picture" title="Opens Ada" className={ICON}><img alt="Ada" width="8" height="8" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" /></button>
        <div id="group" role="group" title="Two choices">A B</div>
        <kbd id="empty-key" title="A key" />
        <div id="status" role="status" title="Saved a moment ago">Saved</div>
        <button type="button" id="switch" role="switch" aria-checked="true" title="Applies to you only">Sound</button>
        <button type="button" id="tab" role="tab" title="What ran today">Activity</button>
        <div id="option" role="option" aria-selected="false" title="Fastest">Small</div>
        <details><summary id="summary" title="Shows the steps">Steps</summary></details>
        <section id="section" title="Plans">A</section>
        <strong id="strong" title="Since Monday">4</strong>
        <table><thead><tr><th>State</th></tr></thead><tbody><tr id="line" title="A whole line"><td id="cell" title="Closed on Friday">Closed</td></tr></tbody></table>
        <div role="grid" aria-label="Runs"><div role="row" id="grid-line" title="Ran on Monday"><div role="gridcell" id="grid-cell" title="Took two minutes">Done</div></div></div>
        <div id="row" title="Two tickets wait">Tickets</div>
        <div id="tall" title="Sent on Monday" className="h-64 w-[420px] rounded-lg bg-raised" />
        <Icon id="toggle" title={pinned ? "Unpin" : "Pin"} onClick={() => setPinned(!pinned)} />
        {there && <Icon id="leaves" title="Remove this" />}
        <LinkHoverCard href="https://docs.acme.example/plan">{(anchor) => <a {...anchor} id="card" href="https://docs.acme.example/plan" title="https://docs.acme.example/plan">the plan</a>}</LinkHoverCard>
      </div>
      <div className="relative mt-6 w-fit">
        <button type="button" id="menu-button" title="More actions" aria-haspopup="menu" aria-expanded={menu} className={ICON} onClick={() => setMenu(!menu)}><Glyph /></button>
        {menu && <div role="menu" className={`absolute left-0 top-10 w-44 p-1 ${MENU_BOX}`}>
          <button type="button" role="menuitem" id="item" title="Keeps its notes and files" className={MENU_ROW}>Duplicate</button>
          <button type="button" role="menuitem" className={MENU_ROW}>Delete</button>
        </div>}
      </div>
      <aside data-sidebar="true" className="mt-6 w-64 bg-panel p-1"><div data-virtual-root="">
        <div className="flex gap-2"><Icon id="first-row" title="Pepper, service desk" /> Pepper</div>
        <div className="flex gap-2"><Icon id="next-row" title="Ada, service desk" /> Ada</div>
      </div></aside>
      <div id="scroller" className="mt-6 h-24 w-64 overflow-auto border border-hairline"><div className="h-96 p-2"><Icon id="scrolled" title="In a list" /></div></div>
      <button type="button" id="open-dialog" className="mt-4 rounded-lg bg-raised px-3 py-1.5" onClick={() => dialog.current!.showModal()}>Open</button>
      <dialog ref={dialog} className="m-auto h-40 w-72 rounded-2xl bg-panel p-4 text-ink"><Icon id="in-dialog" title="In the dialog" /></dialog>
      <button type="button" id="drop" className="ml-2 rounded-lg bg-raised px-3 py-1.5" onClick={() => setThere(false)}>Drop</button>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Page /></StrictMode>);
