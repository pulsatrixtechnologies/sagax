import { useState, type ReactNode } from "react";
import { Check, ChevronLeft, Copy, Plus, ShieldCheck, Users } from "lucide-react";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import type { ServerSession } from "../remote-session/my-device-rows";
import { FIELD, PILL, PRIMARY_PILL, SettingsGroup, SettingsNotice, SwitchRow } from "../SettingsPrimitives";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";

const primary = PRIMARY_PILL + " md:min-h-11";
const secondary = PILL + " md:min-h-11";
const buttons = "flex flex-wrap items-center justify-end gap-2";
const card = "flex min-w-0 flex-col gap-4 px-3.5 py-4";
type Receipt = { name: string; token: string };

function Blocks({ items }: { items: Record<string, ReactNode> }) {
  return <SettingsChoiceBlocks zoneId="applicationGrant" items={items} />;
}

function KeyCard({ receipt, close }: { receipt: Receipt; close: () => void }) {
  const { name, token } = receipt;
  const { state, copy } = useCopyFeedback(token);
  return <SettingsGroup groupId="applicationKey">
    <div className={card + " text-[14px] [overflow-wrap:anywhere] motion-safe:animate-panel-in"}>
      <Blocks items={{
        success: <h3 role="status" className="flex items-center gap-2 text-base font-semibold"><Check size={18} className="shrink-0" />{t("authorizeApp.success", { name })}</h3>,
        once: <p>{t("authorizeApp.once", { name })}</p>,
        key: <code translate="no" className="select-all rounded-lg bg-inset p-3 text-[13px]">{token}</code>,
      }} />
      <div className={buttons}>
        <Blocks items={{
          close: <button type="button" data-close-application="" className={secondary} onClick={close}>{t("common.close")}</button>,
          copy: <button type="button" data-copy-application="" className={primary} onClick={copy}>
            <Copy size={16} /><span aria-live="polite">{t(state === "copied" ? "approval.details.copied" : state === "failed" ? "common.copyFailed" : "routineWebhook.copyKey")}</span>
          </button>,
        }} />
      </div>
    </div>
  </SettingsGroup>;
}

export function ApplicationAccess({ list, addSession, children }: {
  list: ReactNode; addSession: (session: ServerSession) => void; children: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  if (editing) return <ApplicationForm cancel={() => setEditing(false)} issued={(session, token) => {
    addSession(session);
    setReceipt({ name: session.label, token });
    setEditing(false);
  }} />;
  return <>
    {receipt && <KeyCard receipt={receipt} close={() => setReceipt(null)} />}
    <Blocks items={{
      devices: list,
      launch: !receipt ? <button type="button" data-add-application="" className={primary + " w-full"} onClick={() => setEditing(true)}>
        <Plus size={16} />{t("authorizeApp.launch")}
      </button> : null,
      revoke: receipt ? <p className="text-[13px] text-ink-secondary [overflow-wrap:anywhere]">{t("authorizeApp.revoke", { name: receipt.name })}</p> : null,
    }} />
    {children}
  </>;
}

function ApplicationForm({ cancel, issued }: {
  cancel: () => void; issued: (session: ServerSession, token: string) => void;
}) {
  // Only server teams can be granted. A local sidebar grouping has no server identity.
  const { sections = [] } = useStoreFields("sections");
  const [draft, setDraft] = useState("");
  const [space, setSpace] = useState("");
  const [review, setReview] = useState(false);
  const [read, setRead] = useState(false);
  const [send, setSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = draft.trim();
  const ready = Boolean(name && space && sections.includes(space));
  const second = review && ready;
  const back = () => { setReview(false); setFailed(false); };
  const actions = [...(read ? ["agents.read"] : []), ...(send ? ["agents.send"] : [])];
  const authorize = async () => {
    if (!second || busy || !actions.length) return;
    setBusy(true);
    try {
      const { session, token } = await api<{ session: ServerSession; token: string }>("/api/me/applications", {
        method: "POST", body: JSON.stringify({ name, space, actions }),
      });
      issued(session, token);
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };
  return <div key={second ? "review" : "details"} data-application-form="" className="motion-safe:animate-panel-in flex min-w-0 flex-col gap-4 text-[13px] text-ink [overflow-wrap:anywhere]">
    <Blocks items={{
      back: <button type="button" disabled={busy} className="flex min-h-11 items-center self-start text-ink-secondary" onClick={cancel}><ChevronLeft size={14} />{t("settings.sub.devices")}</button>,
      title: <h2 className="text-2xl font-semibold tracking-tight">{second ? t("authorizeApp.review", { name }) : t("authorizeApp.new")}</h2>,
      progress: <div className="flex items-center gap-2 text-ink-secondary">
        <span className="h-1 w-9 rounded-full bg-ink" /><span className={second ? "h-1 w-9 rounded-full bg-ink" : "h-1 w-9 rounded-full bg-inset"} />
        {t("settings.card.step", { step: second ? 2 : 1, total: 2 })}
      </div>,
    }} />
    {!second ? <>
      <SettingsGroup groupId="applicationDetails">
        <div className={card}>
          <Blocks items={{
            name: <label className="flex flex-col gap-1.5">{t("authorizeApp.name")}
              <input className={FIELD + " md:min-h-11"} maxLength={80} placeholder={t("authorizeApp.example")} value={draft} onChange={e => setDraft(e.target.value)} />
            </label>,
            team: <label className="flex min-w-0 flex-col gap-1.5">{t("newBot.team")}
              <select className={FIELD + " md:min-h-11 w-full min-w-0 truncate"} value={space} onChange={e => setSpace(e.target.value)}>
                <option value="">{t("authorizeApp.choose")}</option>
                {sections.map(team => <option key={team} value={team}>{team}</option>)}
              </select>
            </label>,
          }} />
        </div>
      </SettingsGroup>
      <div className={buttons}>
        <Blocks items={{
          help: !ready ? <p className="mr-auto min-w-0 flex-1 text-ink-secondary">{t(sections.length ? "authorizeApp.required" : "authorizeApp.empty")}</p> : null,
          cancel: <button type="button" className={secondary} onClick={cancel}>{t("common.cancel")}</button>,
          next: ready ? <button type="button" data-review-application="" className={primary} onClick={() => setReview(true)}>{t("launch.continue")}</button> : null,
        }} />
      </div>
    </> : <>
      <SettingsGroup groupId="applicationTeam">
        <div className="flex items-center gap-3 p-3.5">
          <Blocks items={{
            chosen: <div className="flex min-w-0 flex-1 items-center gap-3"><Users size={18} className="shrink-0" /><div><p className="text-ink-secondary">{t("authorizeApp.chosen")}</p>{space}</div></div>,
            edit: <button type="button" disabled={busy} className={secondary} onClick={back}>{t("vault.settings.edit")}</button>,
          }} />
        </div>
      </SettingsGroup>
      <SettingsGroup groupId="applicationActions" title={t("authorizeApp.actions")}>
        <div className="px-3.5">
          <Blocks items={{
            read: <SwitchRow className="py-3.5" label={t("authorizeApp.read")} description={t("authorizeApp.readHelp")} checked={read} disabled={busy} onChange={setRead} />,
            send: <SwitchRow className="border-t border-border py-3.5" label={t("authorizeApp.send")} description={t("authorizeApp.sendHelp")} checked={send} disabled={busy} onChange={setSend} />,
          }} />
        </div>
      </SettingsGroup>
      <Blocks items={{
        summary: <p aria-live="polite" className="flex gap-3"><ShieldCheck size={18} className="shrink-0" />
          {t(read ? send ? "authorizeApp.both" : "authorizeApp.readOnly" : send ? "authorizeApp.sendOnly" : "authorizeApp.none", { name })}</p>,
        error: failed ? <SettingsNotice tone="danger">{t("authorizeApp.failed")}</SettingsNotice> : null,
      }} />
      <div className={buttons}>
        <Blocks items={{
          previous: <button type="button" disabled={busy} className={secondary} onClick={back}>{t("breadcrumb.back")}</button>,
          authorize: actions.length ? <button type="button" data-authorize="" disabled={busy} className={primary} onClick={authorize}>{t(failed ? "chat.retry" : "authorizeApp.confirm")}</button> : null,
        }} />
      </div>
    </>}
  </div>;
}
