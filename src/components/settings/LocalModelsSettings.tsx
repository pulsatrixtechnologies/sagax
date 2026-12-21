// Settings > Computer > Local models. Both switches start off. Only the
// signed-in person can change their own list. Other people never edit it.
import { useEffect, useState, type ReactNode } from "react";
import { Eye, EyeOff, Key, Server, Trash2 } from "lucide-react";

import { t } from "@/lib/i18n";
import { loadLocalModels, localModelKeyBridge, normalizeEndpointBase, normalizeLoopbackBase, saveLocalModels, type LocalModelRecipients, type LocalModelSettings } from "@/lib/desktop-local-models";
import { isOllamaEndpoint } from "../../../shared/desktop-local-models";
import type { ModelDownload } from "../../../shared/model-download";
import { loadLocalModelTransfers, startLocalModelPull, transferInFlight } from "@/lib/local-model-transfers";
import { cn } from "@/lib/cn";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { api, useStoreOptional } from "@/state/store";
import { useOrgDirectory } from "../GroupPeoplePicker";
import { DescribedRow, FIELD, FoldRow, PILL, SettingsGroup, SettingsTextRow, Switch, cardCount } from "../SettingsPrimitives";
import { LocalModelSharing } from "./LocalModelSharing";

type Endpoint = LocalModelSettings["endpoints"][number];

/** The name shown for a loopback server: its label, else host:port. */
export function endpointName(endpoint: Endpoint): string {
  if (endpoint.label) return endpoint.label;
  try { return new URL(endpoint.baseUrl).host; } catch { return endpoint.baseUrl; }
}

/**
 * The last probe outcome shown under one loopback server, so the owner can
 * tell a listed server ("N models") from one that is running but empty,
 * reachable but asking for an API key, or not responding at all. A server
 * that has not been probed yet (an older desktop, or none connected) shows
 * nothing. Only "N models" servers also reach the model picker.
 */
export function endpointStatus(
  endpoint: Endpoint,
  published: LocalModelSettings["published"],
  probes: LocalModelSettings["probes"],
): { tone: "ok" | "muted" | "warn"; text: string } | null {
  const models = published.find((row) => row.id === endpoint.id)?.models.length ?? 0;
  if (models > 0) return { tone: "ok", text: cardCount("models", models) };
  const status = probes.find((row) => row.id === endpoint.id)?.status;
  if (!status) return null;
  if (status === "needs_key") return { tone: "warn", text: t("localModels.probe.needsKey") };
  if (status === "empty") return { tone: "muted", text: t("localModels.probe.empty") };
  if (status === "offline") return { tone: "muted", text: t("localModels.probe.offline") };
  return null;
}

/** GAP-5a (#9211): one download of this computer, as the line under its
 * server: the shared phase says it, and a lost or failed pull never reads as
 * cancelled or ready. */
export function transferLine(transfer: ModelDownload): string {
  const model = transfer.model;
  switch (transfer.phase) {
    case "unsupported": return t("localModels.transfer.unsupported");
    case "transferring":
    case "unobserved": return t("localModels.transfer.transferring", { model });
    case "verifying": return t("localModels.transfer.checking", { model });
    case "ready": return t("localModels.transfer.ready", { model });
    case "cancelled": return t("localModels.transfer.cancelled", { model });
    case "failed": return transfer.reason === "diskFull" ? t("localModels.transfer.diskFull", { model }) : t("localModels.transfer.failed", { model });
  }
}

/** The one-line summary of who it is shared with: "2 people · 1 team", or that nobody is chosen. */
export function sharedWithSummary(recipients: LocalModelRecipients): string {
  const parts = [
    ...(recipients.people.length ? [cardCount("people", recipients.people.length)] : []),
    ...(recipients.teams.length ? [cardCount("teams", recipients.teams.length)] : []),
  ];
  return parts.length ? parts.join(" · ") : t("localModels.shareWithNone");
}

/** Who can use the computer's models, as the line under the organization
 * switch says it: each state of the share reads true (#5266 review). The
 * whole organization covers the chosen people and teams. */
export function sharingStateText(share: boolean, recipients: LocalModelRecipients): string {
  if (share) return t("localModels.shareState.all");
  return recipients.people.length + recipients.teams.length > 0 ? t("localModels.shareState.chosen") : t("localModels.shareState.none");
}

/** The one-line summary of the folded list: "8 local servers · Splash, Ollama, …". */
export function endpointsSummary(endpoints: Endpoint[]): string {
  const count = cardCount("servers", endpoints.length);
  if (endpoints.length === 0) return count;
  const names = endpoints.slice(0, 3).map(endpointName).join(", ");
  return `${count} · ${names}${endpoints.length > 3 ? ", …" : ""}`;
}

/** The probe transport owns its credential, including when a solo server
 * is opened inside the desktop app. Both stores are write-only here. */
export function EndpointKeyEditor({ endpoint, hasKey, onChange, onSave, onError }: {
  endpoint: Endpoint; hasKey: boolean; onChange?: () => void;
  onSave?: (value: string | null) => Promise<void>; onError?: () => void;
}) {
  const bridge = onSave ? null : localModelKeyBridge();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!bridge && !onSave) return null;

  const close = () => { setEditing(false); setDraft(""); setReveal(false); };

  const write = async (value: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      if (onSave) await onSave(value);
      else if (bridge) {
        const saved = await (value === null ? bridge.clearKey(endpoint.baseUrl) : bridge.setKey(endpoint.baseUrl, value));
        if (saved === false) throw new Error("Key change refused");
        onChange?.();
      }
      close();
    } catch { onError?.(); }
    finally { setBusy(false); }
  };
  const commit = () => { if (draft.trim()) void write(draft.trim()); };
  const remove = () => { void write(null); };

  const paste = () => {
    void navigator.clipboard?.readText?.().then((value) => { if (typeof value === "string") setDraft(value.trim()); }).catch(() => {});
  };

  if (!editing) {
    return (
      <div className="flex items-center gap-2 pl-[26px]" data-loopback-endpoint={endpoint.id} data-loopback-key={hasKey ? "set" : "none"}>
        <Key size={12} aria-hidden="true" className="shrink-0 text-ink-secondary" />
        <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-ink-secondary">
          {hasKey ? t("localModels.key.saved") : t("localModels.key.none")}
        </span>
        <button type="button" className="shrink-0 text-[12px] leading-4 text-accent hover:underline" onClick={() => setEditing(true)}>
          {hasKey ? t("localModels.key.change") : t("localModels.key.add")}
        </button>
        {hasKey && (
          <button type="button" disabled={busy} className="shrink-0 text-[12px] leading-4 text-ink-secondary hover:text-danger disabled:opacity-50" onClick={remove}>
            {t("localModels.key.remove")}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 pl-[26px]" data-loopback-key-editing="true" data-loopback-endpoint={endpoint.id}>
      <div className="flex items-center gap-2">
        <input value={draft} type={reveal ? "text" : "password"} autoComplete="off" spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commit(); } if (event.key === "Escape") close(); }}
          placeholder={t("localModels.key.placeholder")} aria-label={t("localModels.key.placeholder")}
          className={cn(FIELD, "flex-1 font-mono text-[12px]/[18px]")} />
        <button type="button" aria-label={reveal ? t("localModels.key.hide") : t("localModels.key.show")}
          title={reveal ? t("localModels.key.hide") : t("localModels.key.show")}
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-control" onClick={() => setReveal((value) => !value)}>
          {reveal ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
        </button>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy || !draft.trim()} className={cn(PILL, "shrink-0")} onClick={commit}>{t("localModels.key.save")}</button>
        <button type="button" className="shrink-0 text-[12px] leading-4 text-accent hover:underline" onClick={paste}>{t("localModels.key.paste")}</button>
        <button type="button" className="shrink-0 text-[12px] leading-4 text-ink-secondary hover:underline" onClick={close}>{t("localModels.key.cancel")}</button>
      </div>
      <p className="text-[12px] leading-4 text-ink-secondary">{t(onSave ? "localModels.key.helpSolo" : "localModels.key.help")}</p>
    </div>
  );
}

/** GAP-5a (#9211): download one model on this computer's Ollama server. */
function LocalModelPull({ endpoint, onStarted, onError }: { endpoint: Endpoint; onStarted: (transfer: ModelDownload) => void; onError: () => void }) {
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = () => {
    if (busy || !model.trim()) return;
    setBusy(true);
    void startLocalModelPull({ endpointId: endpoint.id, model: model.trim() })
      .then((transfer) => { if (transfer) onStarted(transfer); else onError(); })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  return (
    <form className="flex items-center gap-2 pl-[26px]" data-local-model-pull={endpoint.id}
      onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <input value={model} onChange={(event) => setModel(event.target.value)} placeholder={t("localModels.downloadModel")}
        aria-label={t("localModels.downloadModel")} className={cn(FIELD, "min-w-0 flex-1 font-mono text-[12px]/[18px]")} />
      <button type="submit" disabled={busy || !model.trim()} className={cn(PILL, "shrink-0")}>{t("localModels.download")}</button>
    </form>
  );
}

const NOBODY: LocalModelRecipients = { people: [], teams: [] };
const OFF: LocalModelSettings = { expose: false, share: false, shareWith: NOBODY, endpoints: [], published: [], probes: [], connected: false };

/** `bare` (Settings > Providers, #2080): the rows alone, inside the local
 * models provider row, without their own card. */
export function LocalModelsSettings({ bare = false }: { bare?: boolean } = {}) {
  const [settings, setSettings] = useState<LocalModelSettings>(OFF);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState(false);
  // The loopback bases that have an API key on THIS computer. Only the list of
  // bases crosses the bridge, never a key value.
  const [keyedBases, setKeyedBases] = useState<string[]>([]);
  // GAP-5a (#9211): this computer's model downloads. Polled while one moves.
  const [transfers, setTransfers] = useState<ModelDownload[]>([]);
  const transferBusy = transfers.some(transferInFlight);
  useEffect(() => {
    let cancelled = false;
    const load = () => { void loadLocalModelTransfers().then((value) => { if (!cancelled) setTransfers(value); }).catch(() => {}); };
    load();
    if (!transferBusy) return () => { cancelled = true; };
    const timer = setInterval(load, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [transferBusy]);

  // D-20261123-023: people and teams exist on an organization server only
  const org = usePerspicaxOrg();
  const organization = settings.transport ? settings.transport === "desktop" : org !== null;
  const serverKeys = settings.transport === "server";
  const directory = useOrgDirectory(organization);
  const viewerId = useStoreOptional()?.state.config?.viewer?.principalId ?? null;
  const recipients = settings.shareWith ?? NOBODY;
  const compatServers = useStoreOptional()?.state.config?.openaiCompatServers ?? [];
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState<string[]>([]);
  const takeOverServers = !serverKeys ? [] : compatServers.filter((server) =>
    normalizeEndpointBase(server.url, true) && !moved.includes(server.instanceId));
  const moveServer = ({ instanceId }: { instanceId: string }) => {
    if (!loaded || moving) return;
    setMoving(true);
    setError(false);
    void api<LocalModelSettings>(`/api/instances/openai-compat-servers/${encodeURIComponent(instanceId)}`, {
      method: "PATCH", body: JSON.stringify({ takeOver: true }),
    }).then((value) => {
      setSettings(value);
      setMoved((ids) => [...ids, instanceId]);
    }).catch(() => setError(true)).finally(() => setMoving(false));
  };

  const refreshKeyBases = () => {
    const bridge = organization ? localModelKeyBridge() : null;
    if (!bridge) return;
    void bridge.keyBases().then((bases) => setKeyedBases(Array.isArray(bases) ? bases : [])).catch(() => {});
  };

  useEffect(() => {
    let cancelled = false;
    void loadLocalModels().then((value) => {
      if (cancelled || !value) return;
      setSettings(value);
      setLoaded(true);
    }).catch(() => { if (!cancelled) setError(true); });
    const bridge = organization ? localModelKeyBridge() : null;
    if (bridge) void bridge.keyBases().then((bases) => { if (!cancelled) setKeyedBases(Array.isArray(bases) ? bases : []); }).catch(() => {});
    return () => { cancelled = true; };
  }, [organization]);

  const save = (patch: { expose?: boolean; share?: boolean; shareWith?: LocalModelRecipients; endpoints?: LocalModelSettings["endpoints"]; keys?: Record<string, string | null> }) => {
    setError(false);
    void saveLocalModels(patch).then((value) => {
      setSettings(value);
      setLoaded(true);
    }).catch(() => setError(true));
  };

  const add = () => {
    if (!loaded) return;
    const baseUrl = normalizeEndpointBase(draft.trim(), !organization);
    if (!baseUrl) { setInvalid(true); return; }
    setInvalid(false);
    setDraft("");
    // Re-adding an address must keep its id, saved key and bot selections.
    if (settings.endpoints.some((row) => row.baseUrl === baseUrl)) return;
    save({ endpoints: [...settings.endpoints, { id: "", label: "", baseUrl }] });
  };

  // 2026-10-18 : a group of rows, as the other pages draw them
  // (SettingsPrimitives); the loopback servers fold under their row.
  return (
    <div data-settings-card={bare ? "providers.localModels" : "computer.localModels"} data-local-models={settings.expose ? "on" : "off"} data-local-models-share={settings.share ? "on" : "off"} className={bare ? "-mx-3.5 flex flex-col" : undefined}>
      <Card bare={bare}>
        {!bare && <SettingsTextRow>{t("localModels.help")}</SettingsTextRow>}
        <DescribedRow label={t("localModels.expose")} description={t(serverKeys ? "localModels.exposeHelpSolo" : "localModels.exposeHelp")} rowId="localModels.expose">
          <Switch checked={settings.expose} aria-label={t("localModels.expose")} onClick={() => save({ expose: !settings.expose })} />
        </DescribedRow>
        <DescribedRow label={t("localModels.share")} description={sharingStateText(settings.share, recipients)} rowId="localModels.share">
          <Switch checked={settings.share} aria-label={t("localModels.share")} onClick={() => save({ share: !settings.share })} />
        </DescribedRow>
        {organization && (
          <FoldRow cardId="computer.localModels.shareWith" label={t("localModels.shareWith")}
            description={loaded ? (settings.share ? t("localModels.shareWithAll") : sharedWithSummary(recipients)) : undefined} count={loaded ? recipients.people.length + recipients.teams.length : undefined}>
            <div className="flex flex-col gap-2">
              <p className="text-[12px] leading-4 text-ink-secondary">{t("localModels.shareWithHelp")}</p>
              <LocalModelSharing directory={directory} viewerId={viewerId} value={recipients} onChange={(shareWith) => save({ shareWith })} />
            </div>
          </FoldRow>
        )}
        {!organization && loaded && takeOverServers.length > 0 && (
          <div className="flex flex-col gap-1 px-3.5 py-1">
            {takeOverServers.map((server) => (
              <button key={server.instanceId} type="button" data-local-models-takeover={server.instanceId}
                className="text-left text-[12px] leading-4 text-accent hover:underline"
                disabled={moving} onClick={() => moveServer(server)}>
                {t("localModels.takeOver", { name: server.name })}
              </button>
            ))}
          </div>
        )}
        <FoldRow cardId="computer.localModels.endpoints" label={t(serverKeys ? "settings.section.servers" : "localModels.endpoints")}
          description={loaded ? endpointsSummary(settings.endpoints) : undefined} count={loaded ? settings.endpoints.length : undefined}>
          <div className="flex flex-col gap-2" data-loopback-servers={settings.endpoints.length}>
            <p className="text-[12px] leading-4 text-ink-secondary">{t(organization ? "localModels.endpointsHelp" : "localModels.endpointsHelpSolo")} {t("localModels.suggestions")}</p>
            {loaded && settings.endpoints.length > 0 && (
              <ul className="flex flex-col">
                {settings.endpoints.map((endpoint) => {
                  const name = endpointName(endpoint);
                  const status = settings.expose && settings.connected ? endpointStatus(endpoint, settings.published, settings.probes) : null;
                  return (
                    <li key={endpoint.id || endpoint.baseUrl} className="group flex flex-col gap-1 py-1" data-loopback-server={endpoint.baseUrl} data-loopback-status={status?.tone ?? ""}>
                      <div className="flex min-h-[44px] items-center gap-3">
                        <Server size={14} aria-hidden="true" className="shrink-0 text-ink-secondary" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] leading-[18px] text-ink">{name}</span>
                          <span className="block truncate font-mono text-[12px] leading-4 text-ink-secondary">{endpoint.baseUrl}</span>
                        </span>
                        {status && (
                          <span className={cn("shrink-0 text-[12px] leading-4", status.tone === "ok" ? "text-success" : status.tone === "warn" ? "text-warning" : "text-ink-secondary")}>
                            {status.text}
                          </span>
                        )}
                        <button type="button"
                          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-control hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 md:size-7"
                          aria-label={t("localModels.remove", { label: name })} title={t("localModels.remove", { label: name })}
                          onClick={() => save({ endpoints: settings.endpoints.filter((row) => row.baseUrl !== endpoint.baseUrl) })}>
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                      <EndpointKeyEditor endpoint={endpoint} onError={() => setError(true)}
                        hasKey={!serverKeys ? keyedBases.includes(normalizeLoopbackBase(endpoint.baseUrl) ?? endpoint.baseUrl) : (settings.keyed ?? []).includes(endpoint.id)}
                        onChange={refreshKeyBases}
                        onSave={!serverKeys ? undefined : async (value) => {
                          setError(false);
                          setSettings(await saveLocalModels({ keys: { [endpoint.id]: value } }));
                        }} />
                      {/* GAP-5a (#9211): the downloads of this server, and the pull form on Ollama. */}
                      {isOllamaEndpoint(endpoint.baseUrl) && (
                        <LocalModelPull endpoint={endpoint} onStarted={(transfer) => setTransfers((rows) => [...rows, transfer])} onError={() => setError(true)} />
                      )}
                      {transfers.filter((row) => row.endpointId === endpoint.id).map((row) => (
                        <span key={row.operationId} data-local-model-transfer={row.phase} className="block pl-[26px] text-[12px] leading-4 text-ink-secondary">
                          {transferLine(row)}
                        </span>
                      ))}
                    </li>
                  );
                })}
              </ul>
            )}
            <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); add(); }}>
              <input value={draft} onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
                placeholder={t("localModels.placeholder")} aria-label={t(serverKeys ? "settings.section.servers" : "localModels.endpoints")}
                className={cn(FIELD, "flex-1 font-mono text-[12px]/[18px]")} />
              <button type="submit" disabled={!loaded} className={cn(PILL, "shrink-0")}>{t("localModels.add")}</button>
            </form>
            {invalid && <p role="alert" className="text-[12px] text-danger">{t(organization ? "localModels.invalid" : "localModels.invalidSolo")}</p>}
          </div>
        </FoldRow>
        {loaded && settings.expose && !settings.connected && organization && <SettingsTextRow live>{t("localModels.offline")}</SettingsTextRow>}
        {loaded && settings.expose && settings.connected && settings.published.length === 0 && <SettingsTextRow live>{t("localModels.none")}</SettingsTextRow>}
        {error && <SettingsTextRow tone="danger">{t("localModels.error")}</SettingsTextRow>}
      </Card>
    </div>
  );
}

function Card({ bare, children }: { bare: boolean; children: ReactNode }) {
  if (bare) return <>{children}</>;
  return <SettingsGroup title={t("localModels.title")} groupId="localModels">{children}</SettingsGroup>;
}
