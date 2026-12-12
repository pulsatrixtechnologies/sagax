import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { activeLocale, loadLocale, setLocale } from "@/lib/i18n";
import { VoiceModeSettingsPanel, type VoiceModeSettingsPanelProps } from "./VoiceModeSettingsPanel";

const VOICES = [
  { id: "altair", label: "Altair", description: "Bright tone" },
  { id: "ara", label: "Ara", description: "Warm, clear" },
  { id: "atlas", label: "Atlas", description: "Steady voice" },
];

function props(overrides: Partial<VoiceModeSettingsPanelProps> = {}): VoiceModeSettingsPanelProps {
  return {
    settings: { voice: "ara", speed: 1, language: "auto" },
    voices: VOICES,
    open: null,
    onOpen: vi.fn(),
    onChange: vi.fn(),
    onPreview: vi.fn(),
    ...overrides,
  };
}

const html = (p: VoiceModeSettingsPanelProps) => renderToStaticMarkup(createElement(VoiceModeSettingsPanel, p));

/** Every element of the tree the panel returns, its function children expanded (they hold no hooks). */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  const out: ReactElement<Record<string, unknown>>[] = [];
  const walk = (value: ReactNode) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isValidElement(value)) return;
    const element = value as ReactElement<Record<string, unknown>>;
    // A memo() wrapper stands for the component it wraps: expand both.
    const type = (element.type as { type?: unknown }).type ?? element.type;
    if (typeof type === "function") return walk((type as (p: unknown) => ReactNode)(element.props));
    out.push(element);
    walk(element.props.children as ReactNode);
  };
  walk(node);
  return out;
}

describe("VoiceModeSettingsPanel", () => {
  it("shows Speed slider, voice cards and Language with the current choices", () => {
    const markup = html(props());
    expect(markup).toContain(">Speed<");
    expect(markup).toContain('data-voice-speed-slider=""');
    expect(markup).toContain(">1.0x<");
    expect(markup).toContain('data-voice-list="voice"');
    expect(markup).toContain(">Ara<");
    expect(markup).toContain(">Warm and clear<");
    expect(markup).toContain(">Language<");
    expect(markup).toContain(">Auto-detect<");
  });

  // The old "Not set" card is the provider's default voice, marked. An empty
  // saved voice still selects that card. Picking it stores the voice id.
  it("marks the provider default and lists every voice; the chosen one is selected", () => {
    const markup = html(props());
    expect(markup).toContain('role="listbox"');
    expect(markup).not.toContain(">Not set<");
    expect(markup).not.toContain('data-voice-card=""');
    expect(markup).toContain('data-voice-default=""');
    expect(markup).toContain(">Default<");
    // The mark sits on the default card alone, not on the one in use.
    expect(markup.match(/data-voice-default=""/g)).toHaveLength(1);
    expect(markup).toMatch(/data-voice-card="ara"[^>]*>[\s\S]*?data-voice-default=""/);
    for (const voice of VOICES) {
      expect(markup).toContain(`data-voice-card="${voice.id}"`);
      expect(markup).toContain(`data-preview="${voice.id}"`);
    }
    expect(markup).toMatch(/aria-selected="true"[^>]*data-value="ara"|data-value="ara"[^>]*aria-selected="true"/);
    const empty = html(props({ settings: { voice: "", speed: 1, language: "auto" } }));
    expect(empty).toMatch(/aria-selected="true"[^>]*data-value="ara"|data-value="ara"[^>]*aria-selected="true"/);
  });

  it("picking the marked default stores that voice", () => {
    const p = props({ settings: { voice: "atlas", speed: 1, language: "auto" } });
    const tree = elements(VoiceModeSettingsPanel(p));
    const ara = tree.find((el) => el.props["data-voice-card"] === "ara");
    const pick = elements(ara).find((el) => el.type === "button" && !("data-preview" in el.props));
    (pick!.props.onClick as () => void)();
    expect(p.onChange).toHaveBeenCalledWith({ voice: "ara" });
    expect(p.onOpen).toHaveBeenCalledWith(null);
  });

  it("hides Speed when the provider announces none", () => {
    expect(html(props({ speeds: null }))).not.toContain("data-voice-speed-slider");
    expect(html(props({ speeds: [] }))).not.toContain("data-voice-speed-slider");
  });

  it("hides Language when the provider announces none", () => {
    expect(html(props({ languages: null }))).not.toContain("data-voice-language-row");
    expect(html(props({ languages: [] }))).not.toContain("data-voice-language-row");
  });

  it("offers the languages of the reference design in the open list", () => {
    const languages = html(props({ open: "language" }));
    for (const label of ["Auto-detect", "English", "Arabic (Egypt)", "Arabic (Saudi Arabia)", "Arabic (UAE)", "Bengali", "Catalan", "Chinese (Simplified)", "Danish", "Dutch", "Finnish", "French"]) {
      expect(languages).toContain(`>${label}<`);
    }
  });

  it("picks a voice from a card and previews without picking", () => {
    const p = props();
    // The preview buttons sit inside the cards; the voice grid holds the cards.
    const tree = elements(VoiceModeSettingsPanel(p));
    const atlasCard = tree.find((el) => el.props["data-voice-card"] === "atlas");
    const pick = elements(atlasCard).find((el) => el.type === "button" && !("data-preview" in el.props));
    (pick!.props.onClick as () => void)();
    expect(p.onChange).toHaveBeenCalledWith({ voice: "atlas" });
    expect(p.onOpen).toHaveBeenCalledWith(null);
    const play = tree.find((el) => el.props["data-preview"] === "altair");
    (play!.props.onClick as () => void)();
    expect(p.onPreview).toHaveBeenCalledWith("altair");
    expect(p.onChange).toHaveBeenCalledTimes(1);
  });

  it("sets speed from the slider one stop at a time, and language from the list", () => {
    const speed = props();
    const markup = html(speed);
    for (const stop of [0.75, 1, 1.25, 1.5, 1.75, 2]) expect(markup).toContain(`data-voice-speed-stop="${stop}"`);
    const slider = elements(VoiceModeSettingsPanel(speed)).find((el) => el.props["data-voice-speed-slider"] === "");
    expect(slider!.props.role).toBe("slider");
    expect(slider!.props["aria-valuetext"]).toBe("1.0x");
    const fire = (key: string) => (slider!.props.onKeyDown as (event: { key: string; preventDefault(): void; currentTarget: object }) => void)({
      key, preventDefault() {}, currentTarget: {},
    });
    fire("ArrowRight");
    expect(speed.onChange).toHaveBeenCalledWith({ speed: 1.25 });
    fire("ArrowLeft");
    expect(speed.onChange).toHaveBeenCalledWith({ speed: 0.75 });
    const language = props({ open: "language" });
    const french = elements(elements(VoiceModeSettingsPanel(language)).find((el) => el.props["data-value"] === "fr")).find((el) => el.type === "button");
    (french!.props.onClick as () => void)();
    expect(language.onChange).toHaveBeenCalledWith({ language: "fr" });
  });

  it("opens the language list from its row", () => {
    const p = props();
    const row = elements(VoiceModeSettingsPanel(p)).find((el) => el.props["data-voice-list"] === "language");
    (row!.props.onClick as () => void)();
    expect(p.onOpen).toHaveBeenCalledWith("language");
  });

  it("says when the voices cannot load", () => {
    expect(html(props({ voices: null, voicesError: "xAI rejected the key" }))).toContain("xAI rejected the key");
    expect(html(props({ voices: null }))).toContain("Loading voices");
  });

  it("keeps an ElevenLabs description and marks the first voice as its default", () => {
    const markup = html(props({
      settings: { voice: "rachel", speed: 1, language: "auto", tts: "elevenlabs" },
      speeds: [0.7, 1, 1.2],
      voices: [{ id: "ara", label: "Ara", description: "Warm studio read" }, { id: "rachel", label: "Rachel", description: "Calm narration" }],
    }));
    expect(markup).toContain("Warm studio read");
    expect(markup).not.toContain("Warm and clear");
    expect(markup).toContain('data-voice-speed-stop="0.7"');
    expect(markup).not.toContain('data-voice-speed-stop="1.75"');
    expect(markup).toContain('data-voice-default=""');
    expect(markup).toMatch(/data-voice-card="ara"[\s\S]*data-voice-default/);
  });

  it("shows an OpenAI trait and selects the default voice when none is saved", () => {
    const markup = html(props({
      settings: { voice: "", speed: 1, language: "auto", tts: "openai" },
      voices: [{ id: "marin", label: "Marin" }, { id: "cedar", label: "Cedar" }],
    }));
    expect(markup).toContain(">Clear and warm<");
    expect(markup).toContain(">Calm and grounded<");
    expect(markup).not.toContain(">Not set<");
    expect(markup).toMatch(/aria-selected="true"[^>]*data-value="marin"|data-value="marin"[^>]*aria-selected="true"/);
  });

  function pressVoiceKey(p: VoiceModeSettingsPanelProps, id: string, key: string) {
    const list = elements(VoiceModeSettingsPanel(p)).find((el) => el.props["data-voice-list"] === "voice" && el.props["aria-label"] === "Voice");
    const event = {
      key, preventDefault() {},
      target: { closest: () => ({ getAttribute: () => id }) },
      currentTarget: { querySelector: () => null },
    };
    (list!.props.onKeyDown as (e: typeof event) => void)(event);
  }

  it("moves the voice grid by one card with the arrow keys", () => {
    const p = props();
    // The old expectation counted Ara twice. In the rendered order Altair,
    // Ara, Atlas, the card to the right of Ara is Atlas.
    pressVoiceKey(p, "ara", "ArrowRight");
    expect(p.onChange).toHaveBeenCalledWith({ voice: "atlas" });
  });

  it("moves one card right or one row down from a default in first position", () => {
    const p = props({ voices: [VOICES[1]!, { id: "eve", label: "Eve" }, { id: "leo", label: "Leo" }] });
    pressVoiceKey(p, "ara", "ArrowRight");
    expect(p.onChange).toHaveBeenLastCalledWith({ voice: "eve" });
    pressVoiceKey(p, "ara", "ArrowDown");
    expect(p.onChange).toHaveBeenLastCalledWith({ voice: "leo" });
  });

  it("resets a saved local voice when the catalog names no default", () => {
    const p = props({
      settings: { voice: "willow", speed: 1, language: "auto", tts: "chatterbox" },
      voices: [{ id: "willow", label: "Willow" }, { id: "default", label: "River" }],
    });
    const tree = elements(VoiceModeSettingsPanel(p));
    const cards = tree.filter((el) => "data-voice-card" in el.props);
    expect(cards.map((el) => el.props["data-voice-card"])).toEqual(["", "willow", "default"]);
    const pick = elements(cards[0]).find((el) => el.type === "button" && !("data-preview" in el.props));
    (pick!.props.onClick as () => void)();
    expect(p.onChange).toHaveBeenCalledWith({ voice: "" });
    pressVoiceKey(p, "willow", "ArrowLeft");
    expect(p.onChange).toHaveBeenNthCalledWith(2, { voice: "" });
    const reset = html({ ...p, settings: { ...p.settings, voice: "" } });
    expect(reset).toContain('aria-selected="true" data-value="" data-voice-card=""');
    expect(reset.match(/>Default</g)).toHaveLength(1);
  });

  it("uses the named local default without adding an empty alternative", () => {
    const markup = html(props({
      settings: { voice: "", speed: 1, language: "auto", tts: "chatterbox" },
      voices: [{ id: "sky", label: "Sky" }, { id: "river", label: "River", isDefault: true }],
    }));
    expect(markup).not.toContain('data-voice-card=""');
    expect(markup).toContain('aria-selected="true" data-value="river"');
    expect(markup.match(/data-voice-default=""/g)).toHaveLength(1);
  });

  it("localizes both the supplied and the added empty card in French", async () => {
    const previous = activeLocale();
    try {
      await loadLocale("fr-CA");
      for (const voices of [[{ id: "", label: "Default" }], [{ id: "sky", label: "Sky" }]]) {
        const markup = html(props({ settings: { voice: "", speed: 1, language: "auto", tts: "chatterbox" }, voices }));
        expect(markup.match(/data-voice-card=""/g)).toHaveLength(1);
        expect(markup).toContain(">Par défaut<");
        expect(markup).not.toContain("Default");
      }
    } finally {
      setLocale(previous);
    }
  });

  // A local speech server that publishes no voice lists one unnamed card: the
  // server's default. It stays listed and picking it stores the empty voice.
  it("keeps the unnamed default card of a local speech server and stores the empty voice", () => {
    const markup = html(props({
      settings: { voice: "", speed: 1, language: "auto", tts: "chatterbox" },
      voices: [{ id: "", label: "Default" }],
    }));
    expect(markup).toContain('data-voice-card=""');
    expect(markup).toContain(">Default<");
    // The one card needs no "Default" mark beside its name.
    expect(markup).not.toContain('data-voice-default=""');
    // Nothing saved yet: that card is the chosen one.
    expect(markup).toMatch(/data-voice-card=""[^>]*aria-selected="true"|aria-selected="true"[^>]*data-voice-card=""/);
    // A saved voice from another provider is not this one: no card selected.
    const kept = props({ settings: { voice: "kept", speed: 1, language: "auto", tts: "chatterbox" }, voices: [{ id: "", label: "Default" }] });
    expect(html(kept)).toContain('aria-selected="false" data-value="" data-voice-card=""');
    const card = elements(VoiceModeSettingsPanel(kept)).find((el) => el.props["data-voice-card"] === "");
    const pick = elements(card).find((el) => el.type === "button" && !("data-preview" in el.props));
    (pick!.props.onClick as () => void)();
    expect(kept.onChange).toHaveBeenCalledWith({ voice: "" });
  });
});

describe("the live call's settings in the panel", () => {
  const call = { input: "auto" as const, onlyMyVoice: true, earcons: true, thinkingCue: true, pause: "normal" as const, advancedOpen: true, streamingVoice: true, fasterEndOfTurn: true, fullDuplex: true };

  it("offers hands-free or push to talk, Only my voice with its enrollment, and call sounds", () => {
    const markup = html(props({ call, enrollment: { state: "none" }, onCallChange: vi.fn(), onEnroll: vi.fn(), onForget: vi.fn() }));
    expect(markup).toContain("data-voice-call-settings");
    expect(markup).toContain('data-voice-input="auto"');
    expect(markup).toContain('data-voice-input="push"');
    expect(markup).toContain("Only my voice");
    expect(markup).toContain("Record my voice");
    expect(markup).toContain("Call sounds");
    expect(markup).toMatch(/data-voice-toggle="only-my-voice"[\s\S]*?role="switch" aria-checked="false"/);
    expect(markup).toContain('data-voice-enrollment="none"');
  });

  it("turning Only my voice on without an enrollment starts one; enrolled shows Forget my voice", () => {
    const onEnroll = vi.fn();
    const onCallChange = vi.fn();
    const tree = elements(VoiceModeSettingsPanel(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll, onForget: vi.fn() })));
    const row = tree.find((el) => el.props["data-voice-toggle"] === "only-my-voice")!;
    const toggle = elements(row).find((el) => el.props.role === "switch")!;
    (toggle.props.onClick as () => void)();
    expect(onEnroll).toHaveBeenCalledTimes(1);
    expect(onCallChange).not.toHaveBeenCalled();
    const enrolled = html(props({ call, enrollment: { state: "enrolled" }, onCallChange, onEnroll, onForget: vi.fn() }));
    expect(enrolled).toContain("Forget my voice");
    expect(enrolled).toContain("Record again");
  });

  it("offers the pause that ends a turn: short, normal or patient", () => {
    const onCallChange = vi.fn();
    const markup = html(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() }));
    for (const pause of ["short", "normal", "patient"]) expect(markup).toContain(`data-voice-pause="${pause}"`);
    expect(markup).toContain("End of turn");
    expect(markup).toMatch(/aria-checked="true"[^>]*data-voice-pause="normal"/);
    const tree = elements(VoiceModeSettingsPanel(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() })));
    (tree.find((el) => el.props["data-voice-pause"] === "patient")!.props.onClick as () => void)();
    expect(onCallChange).toHaveBeenCalledWith({ pause: "patient" });
  });

  it("does not offer Streaming voice, Faster end of turn, or Full-duplex conversation", () => {
    const markup = html(props({ call, enrollment: { state: "none" }, onCallChange: vi.fn(), onEnroll: vi.fn(), onForget: vi.fn() }));
    expect(markup).not.toContain("Streaming voice");
    expect(markup).not.toContain("Faster end of turn");
    expect(markup).not.toContain("Full-duplex conversation");
    for (const data of ["streaming-voice", "faster-end-of-turn", "full-duplex"]) {
      expect(markup).not.toContain(`data-voice-toggle="${data}"`);
    }
  });

  it("shows the enrollment's progress while recording", () => {
    const markup = html(props({ call, enrollment: { state: "recording", share: 0.42 }, onCallChange: vi.fn(), onEnroll: vi.fn(), onForget: vi.fn() }));
    expect(markup).toContain("42%");
    expect(markup).not.toContain("data-voice-enroll=");
  });

  it("Speed, voices and Language stay in view; every other row is in Advanced, closed by default", () => {
    const closed = { ...call, advancedOpen: false };
    const markup = html(props({ call: closed, enrollment: { state: "none" }, onCallChange: vi.fn(), onEnroll: vi.fn(), onForget: vi.fn() }));
    expect(markup).toContain('data-voice-advanced="closed"');
    expect(markup).toMatch(/aria-expanded="false"[^>]*data-voice-advanced-toggle[^>]*>.*Advanced/);
    const body = /<div[^>]*data-voice-advanced-body[^>]*>/.exec(markup)![0];
    expect(body).toContain("grid-rows-[0fr]");
    expect(body).toContain('inert=""');
    expect(body).toContain('aria-hidden="true"');
    const [speed, voice, language, advanced] = ['data-voice-speed-slider', 'data-voice-list="voice"', "data-voice-language-row", "data-voice-advanced-toggle"].map((a) => markup.indexOf(a));
    expect(speed).toBeLessThan(voice);
    expect(voice).toBeLessThan(language);
    expect(language).toBeLessThan(advanced);
    const inside = markup.slice(markup.indexOf("data-voice-advanced-body"));
    for (const row of ['data-voice-input="auto"', 'data-voice-input="push"', 'data-voice-pause="patient"', "End of turn", 'data-voice-toggle="only-my-voice"', "data-voice-enroll", 'data-voice-toggle="earcons"', 'data-voice-toggle="thinking-cue"']) {
      expect(inside, row).toContain(row);
      expect(markup.indexOf(row), row).toBeGreaterThan(advanced);
    }
  });

  it("opens Advanced and remembers it with the call's settings; open, its rows are reachable", () => {
    const onCallChange = vi.fn();
    const tree = elements(VoiceModeSettingsPanel(props({ call: { ...call, advancedOpen: false }, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() })));
    (tree.find((el) => "data-voice-advanced-toggle" in el.props)!.props.onClick as () => void)();
    expect(onCallChange).toHaveBeenCalledWith({ advancedOpen: true });
    const open = html(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() }));
    const body = /<div[^>]*data-voice-advanced-body[^>]*>/.exec(open)![0];
    expect(body).toContain("grid-rows-[1fr]");
    expect(body).not.toContain("inert");
  });
});
