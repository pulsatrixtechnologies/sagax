import { LocalServerChoice } from "./OpenAiCompatServers";
import { useState } from "react";
import { api } from "@/state/store";
import { useStoreCommands } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { PROVIDER_ACCOUNTS_PATH, providerAccountsChanged, useProviderAccounts } from "@/lib/provider-accounts";
import type { PersonalProviderServer, ProviderAccountsView } from "../../../shared/provider-accounts";
import { FIELD, PILL, PillSelect } from "../SettingsPrimitives";

/** Secret input is local to this one provider; metadata alone returns. */
export function PersonalProviderKey({ provider, name, onDone }: { provider: string; name: string; onDone?(): void }) {
  const { refreshInstances } = useStoreCommands();
  const { view, unavailable, error } = useProviderAccounts();
  const current = view?.keys.find((key) => key.provider === provider);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const change = async (remove: boolean) => {
    setBusy(true); setNote(null);
    try {
      if (remove) await removePersonalKey(provider);
      else { await api<ProviderAccountsView>(`${PROVIDER_ACCOUNTS_PATH}/keys/${encodeURIComponent(provider)}`, { method: "PUT", body: JSON.stringify({ key: value.trim() }) }); providerAccountsChanged(); }
      setValue("");
      await Promise.resolve(refreshInstances()).catch(() => {});
      setNote(t(remove ? "voiceKeys.removed" : "voiceKeys.saved"));
      onDone?.();
    } catch (failure) { setNote(failure instanceof Error ? failure.message : t("voiceKeys.error")); }
    finally { setBusy(false); }
  };
  if (unavailable) return <p data-needs-server-update="" className="text-[12px] text-ink-secondary">{unavailable}</p>;
  return <div className="flex min-w-0 flex-col gap-2" data-personal-provider-key={provider}>
    {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
    <label className="flex min-w-0 flex-col gap-1 text-[12px] text-ink-secondary">
      {t("voiceKeys.key", { provider: name })}
      <input className={FIELD} type="password" autoComplete="off" spellCheck={false} value={value} disabled={busy}
        data-personal-provider-key-input={provider} onChange={(event) => setValue(event.target.value)}
        placeholder={t(current ? "voiceKeys.key.replace" : "voiceKeys.key.placeholder")} />
    </label>
    {current && <p className="text-[12px] text-ink-secondary">{current.last4 ? t("voiceKeys.key.savedLast4", { last4: current.last4 }) : t("voiceKeys.key.saved")}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={PILL} disabled={busy || !value.trim()} onClick={() => void change(false)}>{t("voiceKeys.save")}</button>
      {current && <button type="button" className={PILL} disabled={busy} onClick={() => void change(true)}>{t("voiceKeys.remove")}</button>}
    </div>
    {note && <p role="status" className="text-[12px] text-ink-secondary">{note}</p>}
  </div>;
}

/** Remove one of the person's own keys (its form and its line's Remove). */
export async function removePersonalKey(provider: string): Promise<void> {
  await api<ProviderAccountsView>(`${PROVIDER_ACCOUNTS_PATH}/keys/${encodeURIComponent(provider)}`, { method: "DELETE" });
  providerAccountsChanged();
}

/** Remove a server the person added (its line's button and its form). */
export async function removePersonalServer(instanceId: string): Promise<void> {
  try { await api(`${PROVIDER_ACCOUNTS_PATH}/servers/${encodeURIComponent(instanceId)}`, { method: "DELETE" }); }
  finally { providerAccountsChanged(); }
}

export function PersonalProviderServerForm({ server, onDone }: { server?: PersonalProviderServer; onDone(): void }) {
  const { refreshInstances } = useStoreCommands();
  const { unavailable } = useProviderAccounts();
  const [name, setName] = useState(server?.name ?? "");
  const [local, setLocal] = useState(server?.local === true);
  const [url, setUrl] = useState(server?.url ?? "");
  const [protocol, setProtocol] = useState<PersonalProviderServer["protocol"]>(server?.protocol ?? "openai");
  const [headers, setHeaders] = useState<{ name: string; value: string }[] | null>(null);
  const [models, setModels] = useState(server?.models.map((model) => model.id === model.label ? model.id : `${model.id} | ${model.label}`).join("\n") ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instanceId = useState(() => server?.instanceId ?? `server-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`)[0];
  const save = async (remove: boolean) => {
    setBusy(true); setError(null);
    try {
      const path = `${PROVIDER_ACCOUNTS_PATH}/servers/${encodeURIComponent(instanceId)}`;
      const value: PersonalProviderServer = { instanceId, name: name.trim(), url: url.trim(), protocol, ...(local ? { local: true } : {}),
        models: models.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
          const at = line.indexOf("|"); const id = (at < 0 ? line : line.slice(0, at)).trim();
          return { id, label: at < 0 ? id : line.slice(at + 1).trim() || id };
        }) };
      if (remove) await removePersonalServer(instanceId);
      else {
        const entries = headers?.map(({ name, value }) => [name.trim().toLowerCase(), value] as const);
        if (entries && new Set(entries.map(([name]) => name)).size !== entries.length) throw new Error(t("providers.headers.invalid"));
        await api(path, { method: "PUT", body: JSON.stringify({ ...value, ...(entries ? { headers: Object.fromEntries(entries) } : {}) }) });
      }
      if (!remove && key.trim()) await api(`${PROVIDER_ACCOUNTS_PATH}/keys/${encodeURIComponent(`compat:${instanceId}`)}`, { method: "PUT", body: JSON.stringify({ key: key.trim() }) });
      setKey(""); providerAccountsChanged(); await Promise.resolve(refreshInstances()).catch(() => {}); onDone();
    } catch (failure) { providerAccountsChanged(); setError(failure instanceof Error ? failure.message : t("voiceKeys.error")); }
    finally { setBusy(false); }
  };
  if (unavailable) return <p data-needs-server-update="" className="text-[12px] text-ink-secondary">{unavailable}</p>;
  return <form className="flex min-w-0 flex-col gap-2" data-personal-provider-server="" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
    <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">{t("compatServers.name")}<input className={FIELD} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} /></label>
    <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">{t("compatServers.url")}<input type="url" className={FIELD} value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy} placeholder="https://api.example.com/v1" /></label>
    <LocalServerChoice checked={local} onChange={setLocal} disabled={busy} />
    <div className="flex flex-col items-start gap-1 text-[12px] text-ink-secondary">{t("providers.server.protocol")}<PillSelect<PersonalProviderServer["protocol"]> value={protocol} onChange={setProtocol} disabled={busy} ariaLabel={t("providers.server.protocol")} options={[{ value: "openai", label: "OpenAI" }, { value: "anthropic", label: "Anthropic" }]} /></div>
    <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">{t("providers.server.models")}<textarea className={FIELD} rows={3} value={models} onChange={(event) => setModels(event.target.value)} disabled={busy} /></label>
    <label className="flex flex-col gap-1 text-[12px] text-ink-secondary">{name.trim() ? t("voiceKeys.key", { provider: name }) : t("webSearch.key.optional")}<input type="password" autoComplete="off" className={FIELD} value={key} onChange={(event) => setKey(event.target.value)} disabled={busy} /></label>
    <div className="flex flex-col items-start gap-2 text-[12px] text-ink-secondary">
      {headers === null && !!server?.headerNames?.length && <span>{server.headerNames.join(", ")}</span>}
      {headers?.map((row, index) => (
        <div key={index} className="flex w-full gap-2">
          {(["name", "value"] as const).map((field) => (
            <input key={field} className={FIELD} type={field === "value" ? "password" : "text"} autoComplete="off"
              placeholder={t(field === "name" ? "providers.headers.name" : "providers.headers.value")}
              aria-label={t(field === "name" ? "providers.headers.name" : "providers.headers.value")}
              required disabled={busy} value={row[field]} onChange={(event) => setHeaders(headers.map((item, i) => i === index ? { ...item, [field]: event.target.value } : item))} />
          ))}
          <button type="button" className={PILL} disabled={busy} onClick={() => setHeaders(headers.filter((_, i) => i !== index))}>{t("compatServers.remove")}</button>
        </div>
      ))}
      <button type="button" className={PILL} disabled={busy} onClick={() => setHeaders([...(headers ?? []), { name: "", value: "" }])}>
        {t(headers === null && server?.headerNames?.length ? "providers.headers.replace" : "providers.headers.add")}
      </button>
    </div>
    <div className="flex flex-wrap gap-2"><button type="submit" className={PILL} disabled={busy || !name.trim() || !url.trim()}>{t("voiceKeys.save")}</button>{server && <button type="button" className={PILL} disabled={busy} onClick={() => void save(true)}>{t("compatServers.remove")}</button>}<button type="button" className={PILL} onClick={onDone}>{t("common.cancel")}</button></div>
    {server && <PersonalProviderKey provider={`compat:${instanceId}`} name={server.name} />}
    {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
  </form>;
}
