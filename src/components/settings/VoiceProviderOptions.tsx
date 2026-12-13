import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";

import { api, type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { DescribedRow, FoldRow, PILL, PillSelect, SettingsGroup } from "../SettingsPrimitives";
import { ExternalLinkPill, StatusText } from "./SettingsPatterns";

import { FISH_TTS_MODELS, type FishTtsModel as FishModel } from "../../../shared/fish-models";

const INPUT_CLASS = "w-full rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[13px] text-ink placeholder:text-ink-secondary focus:outline-none";
const SAVE_CLASS = cn(PILL, "shrink-0 disabled:cursor-not-allowed");

/** Non-secret options of voice providers, independent of the person's choice. */
export function VoiceProviderOptions({ installation = false, children }: { installation?: boolean; children?: React.ReactNode }) {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const tts = state.config?.tts;
  const [serverUrl, setServerUrl] = useState("");
  const [model, setModel] = useState("");
  const [savingServer, setSavingServer] = useState(false);
  const [savingFishModel, setSavingFishModel] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const configured = Boolean(tts?.baseUrl);

  useEffect(() => {
    setServerUrl(tts?.baseUrl ?? "");
    setModel(tts?.model ?? "");
  }, [tts?.baseUrl, tts?.model]);

  const saveServer = () => {
    const next = serverUrl.trim();
    if (!next || savingServer) return Promise.resolve();
    if (!/^https?:\/\//i.test(next)) {
      setError(t("voice.engine.addressError"));
      return Promise.resolve();
    }
    setSavingServer(true);
    setError(null);
    return api("/api/config", { method: "PUT", body: JSON.stringify({ tts: { baseUrl: next, model: model.trim() } }) })
      .then((status: ConfigStatus) => dispatch({ type: "configStatus", config: status }))
      .catch((e: Error) => setError(e.message))
      .finally(() => setSavingServer(false));
  };

  const saveFishModel = (next: FishModel) => {
    if (next === tts?.fishModel || savingFishModel) return;
    setSavingFishModel(true);
    setError(null);
    api("/api/config", { method: "PUT", body: JSON.stringify({ tts: { fishModel: next } }) })
      .then((status: ConfigStatus) => dispatch({ type: "configStatus", config: status }))
      .catch((e: Error) => setError(e.message))
      .finally(() => setSavingFishModel(false));
  };

  // #2080 (L1): "No long dashes" moved to Models > Advanced; what is left
  // writes the installation.
  if (!installation) return null;

  return (
    // #2080: one Advanced card after Audio, one row per setting: the Fish
    // model as a pill menu, the Chatterbox server folded (its form opens on
    // demand) and, as children, Live calls.
    <div data-settings-card="connections.voice" data-voice-section="">
      <SettingsGroup title={t("voiceMode.call.advanced")} groupId="voice-options">
        {tts && (
        <div className="flex flex-col" data-voice-options="">
        <DescribedRow label={t("voice.fish.model")} help={t("voice.fish.modelHint")} rowId="fishModel">
          <PillSelect
            value={(tts.fishModel ?? "s2.1-pro") as FishModel}
            ariaLabel={t("voice.fish.model")}
            disabled={savingFishModel}
            onChange={(next) => saveFishModel(next)}
            options={FISH_TTS_MODELS.map(value => ({
              value,
              label: value === "s2.1-pro" ? t("voice.fish.modelPro") : t("voice.fish.modelFree").replace("s2.1-pro-free", value),
            }))}
          />
        </DescribedRow>

        <FoldRow
          cardId="voice.chatterbox"
          label={t("voice.engine.server")}
          help={t("voice.engine.serverHint")}
          description={configured ? <StatusText tone="success">{t("voice.engine.saved")}</StatusText> : t("voice.engine.notSaved")}
        >
            <div className="flex flex-col gap-2" data-settings-row="chatterbox">
              <ExternalLinkPill href="https://github.com/resemble-ai/chatterbox" className="w-fit">{t("voice.engine.serverDocs")}</ExternalLinkPill>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void saveServer()}
                  placeholder={t("voice.engine.addressPlaceholder")}
                  aria-label={t("voice.engine.address")}
                  autoComplete="off"
                  spellCheck={false}
                  className={INPUT_CLASS}
                />
                <button
                  type="button"
                  onClick={() => void saveServer()}
                  disabled={savingServer || !serverUrl.trim()}
                  className={SAVE_CLASS}
                >
                  {savingServer ? <Loader2 size={13} className="animate-spin" /> : <><Check size={13} />{t("common.save")}</>}
                </button>
              </div>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void saveServer()}
                placeholder={t("settings.card.optional")}
                aria-label={t("voice.engine.model")}
                autoComplete="off"
                spellCheck={false}
                className={INPUT_CLASS}
              />
            </div>
        </FoldRow>

      {error && <div role="alert" className="px-3.5 pb-2 text-[12px] text-danger">{error}</div>}
        </div>
        )}
        {children}
      </SettingsGroup>
    </div>
  );
}
