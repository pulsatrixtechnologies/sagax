/** Isolated gallery for headless captures of the chat bar and its mode menu
 * (#4900, #5088, #5372; M-20261126-104): the real composer field
 * (COMPOSER_PILL) holding the +, the field, the real chip (ModelPickerTrigger)
 * reading the mode and its effort, and the voice button; under it the quiet
 * row with the real context and usage meter (ComposerMeterView); the real
 * ModelPanel with its modes (Auto, Fast, Expert, Heavy, Custom, Effort) in the
 * model menu's box, over the chip, its sections built by the real buildModelPickerSections
 * from demo accounts (two Claude accounts, one more signed out, Grok, OpenAI).
 * Synthetic data only. Not shipped in the app.
 * ?skin=<id>&lang=<code>&mode=auto|fast|expert|heavy|pinned&view=short|all
 * &tokens=71400 (standalone context out of 256k) &pending=1 (compacting)
 * &open=0 (the bar at rest, no menu) &meter=context|usage (a detail open)
 * &place=left|right (the bar at a side of the window)
 * &pin=<name> (the model picked by hand, to try a long name) &level=<effort> (a level the person clicked)
 * &follow=1 (a thread: the "Use <bot>'s model" row leads the list Custom opens)
 * &hold=<kind> (the hand-picked model's account is held, M-20261207-077) &local=1 (the hand-picked
 * model is a computer's, listed under that held account, M-20261210-005) &typed=<text> (a draft in the field)
 * &settings=modes (Settings > Models > Modes alone; &set=1 with choices made)
 * (the capture hovers a row with a real pointer, as a person would) */
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AudioLines } from "lucide-react";
import { COMPOSER_PILL } from "../components/Composer.tsx-parts/ComposerEditor";
import { ATTACH_ICON, COMPOSER_WIDE_ONLY, ComposerMicButton, ComposerPlusMenu, RecordMark, SECONDARY_CIRCLE } from "../components/ComposerControls";
import { ModelPanel } from "../components/ModelPanel";
import { ClaudeMark, ProviderMonogram } from "../components/ProviderIcons";
import { ModelPickerTrigger } from "../components/ModelPicker.tsx-parts/ModelPickerTrigger";
import { CUSTOM_GLYPH, MODE_GLYPHS, MODE_MENU_WIDTH } from "../components/ModeMenu";
import { buildModelPickerSections } from "../components/ModelPicker.tsx-parts/buildSections";
import { heldReasonLine, modelPickerHoldKind } from "../components/ModelPicker.tsx-parts/useModelPickerHold";
import type { AccountHoldKind } from "../../shared/account-hold";
import { MENU_BOX } from "../components/menu-look";
import { cn } from "../lib/cn";
import { loadLocale, t } from "../lib/i18n";
import { chatBarChipLabel, type ModelMode } from "../lib/model-mode";
import { CompactButton } from "../components/ContextIndicator";
import { ComposerMeterView } from "../components/ComposerMeter";
import { MENU_ROW } from "../components/menu-look";
import type { PlanRow } from "../lib/plan-usage";
import { servingAccounts } from "../lib/usage-pill";
import { ComposerVoiceButton } from "../components/ComposerVoiceButton";
import { ModesSettingsView, type ModeEngine } from "../components/settings/ModesSettings";
import type { ModeModels } from "../../shared/mode-models";
import { trackInputModality } from "../lib/input-modality";
import { ErrorRow } from "../components/ChatView.tsx-parts/ErrorRows";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { ModeModel, ModeResolution } from "../../shared/model-mode";
import type { EffortLevel } from "../../shared/wire";
import type { InstanceInfo } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
const theme = params.get("theme");
applySkin(theme === "dark" ? "pulsatrix" : theme === "light" ? "pulsatrix-light" : skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
// the menu opens from a click on the chip, as in the app: its first focus is the pointer's
trackInputModality();
document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
const current = (params.get("mode") ?? "auto") as ModelMode | "pinned";
const view = params.get("view") === "all" ? "all" : "short";
// place=left: a composer at the window's left, so the cascade has the room to open to the right (#5338)
const atLeft = params.get("place") === "left";
// place=right: a bar at the window's right, where the cascade has to open to the left
const atRight = params.get("place") === "right";
const menuOpen = params.get("open") !== "0";
const meterOpen = params.get("meter") === "context" ? "context" as const : params.get("meter") === "usage" ? "usage" as const : null;

const pending = params.get("pending") === "1";
const standalone = meterOpen === "context" || params.has("tokens") || pending;
const tokens = Number(params.get("tokens")) || 71_400;
const reading = standalone
  ? { tokens, window: 256_000, percent: Math.round(tokens / 2560), detail: null }
  : { tokens: 84_000, window: 200_000, percent: 42, detail: t("chat.usage.contextOfWindow", { tokens: "84k", percent: "42", window: "200k" }) };

const engine = (instanceId: string, driverKind: string, displayName: string, email: string | undefined, options: Array<[string, string]>, authenticated = true): InstanceInfo => ({
  instanceId, displayName, driverKind, access: "subscription",
  snapshot: { state: "available", authenticated, ...(email ? { account: { email } } : {}) },
  models: { default: options[0]?.[0] ?? "", options: options.map(([id, label]) => ({ id, label, contextWindow: 1_000_000 })) },
  capabilities: { effortLevels: ["low", "medium", "high", "xhigh", "max"] },
} as unknown as InstanceInfo);
const claudeModels: Array<[string, string]> = [["claude-fable-5-2", "Claude Fable 5.2"], ["claude-opus-5-5", "Claude Opus 5.5"], ["claude-sonnet-5-5", "Claude Sonnet 5.5"]];
const instances = [
  engine("claude-personal", "claudeAgent", "ada@example.com", "ada@example.com", claudeModels),
  engine("claude-team", "claudeAgent", "ada.admin@acme.test", "ada.admin@acme.test", [["claude-mythos-5-2", "Claude Mythos 5.2"], ...claudeModels]),
  engine("claude-old", "claudeAgent", "old@example.com", "old@example.com", claudeModels, false),
  engine("grok", "grokAgent", "Grok", undefined, [["grok-4.7", "Grok 4.7"], ["grok-4-fast", "Grok 4 Fast"], ["grok-code-2", "Grok Code 2"]]),
  engine("codex", "codex", "Codex", undefined, [["gpt-6-astra", "GPT-6 Astra"], ["gpt-5.5-codex", "GPT-5.5 Codex"]]),
  // signed out: its provider has nothing usable, so All models does not list it
  engine("gemini", "geminiAgent", "Gemini", undefined, [["gemini-3-pro", "Gemini 3 Pro"]], false),
];
// two local servers: "Local" is a provider, its servers where the accounts are
(instances[3]!.models.options as unknown as Array<Record<string, unknown>>).push(
  { id: "studio::qwen-flash-next", label: "Qwen Flash-Next", local: true, server: "Studio", loaded: true },
  { id: "mini::qwen-coder-30b", label: "Qwen Coder 30B", local: true, server: "Mini" },
);

const m = (instanceId: string, engineLabel: string, modelLabel: string): ModeModel => ({ instanceId, model: modelLabel.toLowerCase().replace(/\W+/g, "-"), engineLabel, modelLabel });
const resolutions: Record<ModelMode, ModeResolution> = {
  auto: { mode: "auto", pick: m("claude-personal", "Claude", "Claude Opus 5.5") },
  fast: { mode: "fast", pick: m("grok", "Grok", "Grok 4 Fast"), effort: "low" },
  expert: { mode: "expert", pick: m("codex", "OpenAI", "GPT-6 Astra"), effort: "high" },
  heavy: { mode: "heavy", pick: m("codex", "OpenAI", "GPT-6 Astra"), effort: "high",
    team: [m("codex", "OpenAI", "GPT-6 Astra"), m("claude-personal", "Claude", "Claude Fable 5.2"), m("claude-team", "Claude", "Claude Opus 5.5"), m("grok", "Grok", "Grok 4.7")] },
};
const heldMode = params.get("held");
if (heldMode === "auto" || heldMode === "fast" || heldMode === "expert" || heldMode === "heavy") {
  resolutions[heldMode] = { ...resolutions[heldMode], held: { kind: "subscription" } };
}
// the hand-picked model under a held account: a cloud model of that account, or a computer's model listed under it
const pinHold = params.get("hold") as AccountHoldKind | null;
const pinLocal = params.get("local") === "1";
const LOCAL_PIN = "deskcedar::qwen-coder-30b";
if (pinLocal) (instances[1]!.models.options as unknown as Array<Record<string, unknown>>).push({ id: LOCAL_PIN, label: "Qwen Coder 30B", custom: true, local: true, server: "Cedar" });
const REFUSAL = "Claude refused to run this bot: this Claude account does not allow it here (HTTP 403; Claude says: \"Your organization has disabled Claude subscription access\"). Connect Claude with an API key in Settings, or switch this bot to another engine.";

function Chip({ label, held }: { label: string; held?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  return ModelPickerTrigger({
    windowOnly: false, inComposer: true, headless: false, contained: false, bot: { id: "demo", busy: false } as never, triggerRef: ref, menu: menuOpen,
    toggleMenu: () => {}, composerLabel: label, composerLine: held ? `${label}\n${held}` : label, accountHeld: held, chipGlyph: current === "pinned" ? CUSTOM_GLYPH : MODE_GLYPHS[current], followLine: "", summary: label, selection: { instanceId: "demo", model: "demo" }, autoOn: current !== "pinned",
    autoRecord: null, autoInstance: undefined, active: undefined, showActiveAccount: false, selectedVariantLabel: undefined, advanced: false,
  });
}

const meterWindow = (used: number, hours: number) => ({ available: true, remainingPercent: 100 - used, usedPercent: used, resetsAt: new Date(Date.parse("2026-11-25T17:00:00Z") + hours * 3_600_000).toISOString() });
const meterRow: PlanRow = {
  id: "claude", name: "ada@example.com", driver: "claude", plan: "Max", state: "windows", access: "subscription", instanceId: "claude", instanceIds: ["claude"],
  message: null, fiveHour: meterWindow(31, 2.5), weekly: meterWindow(89, 52), extra: [], models: [],
};

/** Settings > Providers > Models > Modes, alone (?settings=modes). */
function ModesGallery() {
  const [value, setValue] = useState<ModeModels>(params.get("set") === "1"
    ? { fast: { instanceId: "grok", model: "grok-4-fast", effort: "low" }, heavy: [{ instanceId: "claude-team", model: "claude-opus-5-5" }, { instanceId: "grok", model: "grok-4.7" }] }
    : {});
  const engines: ModeEngine[] = instances.filter((instance) => instance.snapshot.authenticated !== false).map((instance) => ({
    instanceId: instance.instanceId,
    name: [instance.displayName, instance.snapshot.account?.email].filter((part, index, parts) => part && parts.indexOf(part) === index).join(" · "),
    models: instance.models.options.map((option) => ({ id: option.id, label: option.label, effortLevels: ["low", "medium", "high"] as const })),
  }));
  return (
    <div className="min-h-screen bg-app p-8 text-ink">
      <span data-gallery-chip="" aria-hidden="true" className="block size-px" />
      <div data-gallery-modes-settings="" className="mx-auto max-w-[720px]">
        <ModesSettingsView value={value} engines={engines} favorites={["grok\u0000grok-4.7", "claude-team\u0000claude-mythos-5-2"]} onChange={setValue} onReset={() => setValue({})} busy={false} error={null} />
      </div>
    </div>
  );
}

function Gallery() {
  const autoOn = current !== "pinned";
  const selection = { instanceId: "claude-team", model: pinLocal ? LOCAL_PIN : "claude-opus-5-5", ...(autoOn ? { auto: true as const } : {}), ...(autoOn && current !== "auto" ? { mode: current } : {}) };
  const [stars, setStars] = useState<string[]>(["grok\u0000grok-4.7", "claude-team\u0000claude-mythos-5-2"]);
  const bot = { id: "bot-1", name: "Wren", threadId: "t1", modelSelection: selection, tasks: [] };
  const sections = buildModelPickerSections({
    orgMode: false, accountModels: new Map(), selection, switches: {}, autoOn, follows: params.get("follow") === "1" ? false : undefined, selectedVariantLabel: undefined,
    fallback: undefined, instances, selectable: instances, viewerLocal: false, autoPreview: null, autoRecord: null,
    profile: bot as never, botModelInstance: instances[1], botModelName: "", health: { orgMode: false, myEngines: null },
    myEngines: null, ranOnName: () => "", favoriteKeys: stars,
  }).menuSections;
  // Custom's row names the model picked by hand, under a mode too (the selection keeps it)
  const pinnedLabel = pinLocal ? "Qwen Coder 30B" : params.get("pin") ?? "Claude Opus 5.5";
  const pinnedTitle = `${pinnedLabel} · ada.admin@acme.test`;
  // D-20261126-017: under Auto the chip and the Effort row name a level only once the person clicked one
  const level = (params.get("level") ?? undefined) as EffortLevel | undefined;
  const chip = current === "pinned" ? pinnedLabel : chatBarChipLabel(current, current === "auto" ? level : resolutions[current].effort);
  // the composer's own verdict for a hand-picked model (useModelPickerHold.ts), its line in the page's words
  const pinHeld = current === "pinned" && pinHold ? heldReasonLine(modelPickerHoldKind({ autoOn: false, modeNow: null, autoStatus: { holds: [{ instanceId: "claude-team", kind: pinHold }] } as never, selection, pinnedInstance: instances[1] })) : undefined;
  const heldReason = current !== "pinned" && resolutions[current].held ? "This account cannot be used here. Connect an API key in Settings, or choose another model." : pinHeld;
  const proof = params.get("proof");
  return (
    <div className="flex min-h-screen flex-col bg-app p-4 text-ink sm:p-8">
      {proof && (
        <div data-gallery-thread="" className="mx-auto mb-6 flex w-full max-w-[760px] flex-col gap-3">
          <p className="w-fit max-w-[80%] self-end rounded-2xl bg-bubble-user px-3 py-2 text-[14px] text-ink">Can you look at this?</p>
          {proof === "before"
            ? <ErrorRow message={REFUSAL} onRetry={() => undefined} />
            : <p data-gallery-reply="" className="w-fit max-w-[80%] rounded-2xl bg-bubble-bot px-3 py-2 text-[14px] text-ink">Sure. Pick another model and I will.</p>}
        </div>
      )}
      <div className={cn("relative mt-auto flex w-full min-w-0 flex-col justify-end pt-[560px]", atLeft ? "mr-auto max-w-[600px]" : atRight ? "ml-auto max-w-[600px]" : "mx-auto max-w-[760px]")}>
        {/* over the chip, as in the app; place=left keeps it at the bar's left so the whole path has room at its right */}
        {menuOpen && <div data-model-menu="" data-gallery-menu="" style={{ width: MODE_MENU_WIDTH }} className={cn("absolute bottom-[82px] z-10 py-1 text-popover-ink", atLeft ? "left-0" : "right-[52px]", MENU_BOX)}>
          <ModelPanel
            sections={sections}
            onPick={() => undefined}
            favorites={{ keys: stars, onToggle: (candidate) => setStars((list) => (list.includes(candidate.key) ? list.filter((key) => key !== candidate.key) : [...list, candidate.key])) }}
            mark={(key) => (key === "anthropic" || key === "claude" ? <ClaudeMark size={14} /> : <ProviderMonogram label={key === "xai" ? "Grok" : key === "computer" ? "Local" : "OpenAI"} />)}
            autoOn={autoOn}
            effort={{ title: t("model.effort"), levels: ["low", "medium", "high", "xhigh", "max"], modelDefault: "high", value: level, onPick: () => undefined }}
            manage={{ onManage: () => undefined, turnedOff: 3, openProviders: () => undefined }}
            showSettings
            view={view}
            // light=1: the light model menu (M-20261216-012, lot L4b), its switch on
            modes={{ current: current === "pinned" ? null : current, resolutions, onPick: () => undefined, pinnedLabel, heldReason: current === "pinned" ? heldReason : undefined, light: params.get("light") === "1", ...(current === "pinned" ? { pinnedTitle } : {}) }}
          />
        </div>}
        <div data-tour="composer" data-composer-box="" className={COMPOSER_PILL}>
          <div className="flex items-end gap-1">
            <ComposerPlusMenu items={[
              { id: "attach", label: t("composer.plus.attach"), icon: ATTACH_ICON, onSelect: () => {} },
              { id: "teach", label: t("composer.plus.teach"), icon: <RecordMark />, onSelect: () => {} },
            ]} />
            <textarea rows={1} placeholder="Message Wren · Assistant" defaultValue={params.get("typed") ?? undefined} className="block min-h-6 w-full flex-1 resize-none bg-transparent chat-input-text px-1 py-1.5 placeholder:text-ink-secondary focus:outline-none" />
            {/* M-20261126-104: the chip inside the box, just before the voice button (ComposerActionBar.tsx) */}
            {/* folded away under 560 px of box, as in the app (COMPOSER_WIDE_ONLY) */}
            <span data-gallery-chip="" data-composer-model-chip="" className={COMPOSER_WIDE_ONLY}><Chip label={chip} held={heldReason} /></span>
            {/* the one voice button (ComposerVoiceButton.tsx): its face, its arrow, its menu */}
            <ComposerVoiceButton engine="xai"
              dictation={<ComposerMicButton onClick={() => undefined} engine="xai" shortcut="⌘D" />}
              conversation={<button type="button" data-composer-voice="" aria-label="Voice" className={SECONDARY_CIRCLE}><AudioLines size={16} aria-hidden="true" /></button>} />
          </div>
        </div>
        {/* the quiet row under the box (ComposerUnderRow.tsx): the meter at its end */}
        <div data-composer-under-row="" className="@container/composer relative z-[1] w-full">
          <div className="flex min-h-7 items-center gap-2 px-2 pt-1">
            <span className="ml-auto flex min-w-0 items-center">
              <ComposerMeterView
                initialOpen={meterOpen}
                pill={!standalone}
                context={reading}
                compacting={pending}
                usage={{
                  accounts: servingAccounts({ rows: [meterRow], engine: meterRow.instanceId ?? undefined }), favorite: { id: "claude", onToggle: () => undefined },
                }}
                contextActions={<CompactButton busy={false} pending={pending} onClick={() => undefined} />}
                usageActions={() => (
                  <>
                    <button type="button" role="menuitem" className={MENU_ROW}>{t("sendBlock.switchEngine")}</button>
                    <button type="button" role="menuitem" className={MENU_ROW}>{t("chat.notice.weekly.more")}</button>
                  </>
                )}
              />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const Shown = params.get("settings") === "modes" ? ModesGallery : Gallery;
createRoot(document.getElementById("root")!).render(<StrictMode><Shown /></StrictMode>);
