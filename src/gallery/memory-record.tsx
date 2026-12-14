/** Headless gallery of one memory record in the side panel.
 * ?skin=&lang=&state=sentences|open|edit|saved|menu|changes|narrow
 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { RECORD_PANEL_BOUNDS, useDockedPanelWidth } from "../components/DockedPanelResize";
import { RecordPanelFace, type RecordFaceModel, type RecordFactFace } from "../components/memory-record/RecordPanelFace";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
const state = params.get("state") ?? "sentences";
const french = (params.get("lang") ?? "en").startsWith("fr");

const facts: RecordFactFace[] = french
  ? [
      { key: "a1", text: "Lit ses courriels le matin", sourceLine: t("memoryManager.record.fromEmail", { date: "3 déc." }), quote: "Je lis mes courriels le matin." },
      { key: "b2", text: "Décide des achats chez Example Furniture", sourceLine: t("memoryManager.record.fromEmail", { date: "20 nov." }), quote: null },
      { key: "c3", text: "Approuve jusqu'à 5 000 $", sourceLine: t("memoryManager.record.fromEmail", { date: "2 nov." }), quote: null },
      { key: "d4", text: "En vacances du 22 déc. au 4 janv.", sourceLine: t("memoryManager.record.youWrote"), quote: null },
    ]
  : [
      { key: "a1", text: "Reads email in the morning", sourceLine: t("memoryManager.record.fromEmail", { date: "Dec 3" }), quote: "I read email in the morning." },
      { key: "b2", text: "Decides purchases at Example Furniture", sourceLine: t("memoryManager.record.fromEmail", { date: "Nov 20" }), quote: null },
      { key: "c3", text: "Approves up to $5,000", sourceLine: t("memoryManager.record.fromEmail", { date: "Nov 2" }), quote: null },
      { key: "d4", text: "On vacation Dec 22 to Jan 4", sourceLine: t("memoryManager.record.youWrote"), quote: null },
    ];

const savedText = french ? "Lit ses courriels après 13 h" : "Reads email after 1 pm";

function modelFor(which: string): RecordFaceModel {
  const shown = which === "saved"
    ? facts.map((fact, index) => index === 0 ? { ...fact, text: savedText, corrected: true, sourceLine: t("memoryManager.record.youWrote"), quote: null } : fact)
    : facts;
  return {
    title: "Ada Example",
    subtitle: "Example Furniture",
    facts: shown,
    openKey: which === "open" || which === "edit" ? "a1" : null,
    editing: which === "edit",
    draft: savedText,
    showQuote: false,
    toast: which === "saved" ? t("memoryManager.saved") : null,
    menu: which === "menu",
    changes: which === "changes",
    changeRows: [
      { id: "c1", when: french ? "Hier, 14 h 05, par toi" : "Yesterday, 2:05 pm, by you", what: french ? "« Le matin » est devenu « après 13 h »" : "“In the morning” became “after 1 pm”", canUndo: true },
      { id: "c2", when: french ? "Hier, 14 h 20, par toi" : "Yesterday, 2:20 pm, by you", what: french ? "Une phrase effacée" : "One sentence erased", canUndo: false },
    ],
    busy: false,
  };
}

function Gallery() {
  const panel = useDockedPanelWidth(RECORD_PANEL_BOUNDS);
  const [model, setModel] = useState(() => modelFor(state === "narrow" ? "sentences" : state));
  const idle = {
    onClose: () => {},
    onOpen: (key: string) => setModel((current) => ({ ...current, openKey: current.openKey === key ? null : key, editing: false, menu: false })),
    onCorrect: () => setModel((current) => ({ ...current, editing: true })),
    onDraft: (text: string) => setModel((current) => ({ ...current, draft: text })),
    onSave: () => setModel((current) => ({ ...current, editing: false, openKey: null, toast: t("memoryManager.saved") })),
    onKeep: () => setModel((current) => ({ ...current, editing: false })),
    onErase: () => setModel((current) => ({ ...current, openKey: null })),
    onSeeEmail: () => setModel((current) => ({ ...current, showQuote: !current.showQuote })),
    onMenu: () => setModel((current) => ({ ...current, menu: !current.menu })),
    onChanges: () => setModel((current) => ({ ...current, menu: false, changes: true })),
    onEraseFile: () => setModel((current) => ({ ...current, menu: false })),
    onUndoToast: () => setModel((current) => ({ ...current, toast: null })),
    onUndoChange: () => {},
    onDone: () => setModel((current) => ({ ...current, changes: false })),
  };
  return (
    <div className="relative flex h-screen bg-app text-ink" data-gallery-ready="1" data-memory-record-gallery={state}>
      <div className="min-w-0 flex-1" />
      <RecordPanelFace model={model} actions={idle} panel={panel} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
