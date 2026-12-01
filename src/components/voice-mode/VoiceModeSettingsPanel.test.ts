import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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
    if (typeof element.type === "function") return walk((element.type as (p: unknown) => ReactNode)(element.props));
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
    expect(markup).toContain(">Warm, clear<");
    expect(markup).toContain(">Language<");
    expect(markup).toContain(">Auto-detect<");
  });

  it("lists Not set and every voice as a card; the chosen one is selected", () => {
    const markup = html(props());
    expect(markup).toContain('role="listbox"');
    expect(markup).toContain(">Not set<");
    expect(markup).toContain('data-voice-card=""');
    for (const voice of VOICES) {
      expect(markup).toContain(`data-voice-card="${voice.id}"`);
      expect(markup).toContain(`data-preview="${voice.id}"`);
    }
    expect(markup).toMatch(/aria-selected="true"[^>]*data-value="ara"|data-value="ara"[^>]*aria-selected="true"/);
  });

  it("picks Not set and clears the voice", () => {
    const p = props();
    const tree = elements(VoiceModeSettingsPanel(p));
    const unset = tree.find((el) => el.props["data-voice-card"] === "");
    const pick = elements(unset).find((el) => el.type === "button");
    (pick!.props.onClick as () => void)();
    expect(p.onChange).toHaveBeenCalledWith({ voice: "" });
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
    const tree = elements(VoiceModeSettingsPanel(p));
    const atlasCard = tree.find((el) => el.props["data-value"] === "atlas");
    const pick = elements(atlasCard).find((el) => el.type === "button" && !("data-preview" in el.props));
    (pick!.props.onClick as () => void)();
    expect(p.onChange).toHaveBeenCalledWith({ voice: "atlas" });
    expect(p.onOpen).toHaveBeenCalledWith(null);
    const play = tree.find((el) => el.props["data-preview"] === "altair");
    (play!.props.onClick as () => void)();
    expect(p.onPreview).toHaveBeenCalledWith("altair");
    expect(p.onChange).toHaveBeenCalledTimes(1);
  });

  it("sets speed from the slider and language from the list", () => {
    const speed = props();
    const slider = elements(VoiceModeSettingsPanel(speed)).find((el) => el.props["data-voice-speed-slider"] === "");
    (slider!.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "1.5" } });
    expect(speed.onChange).toHaveBeenCalledWith({ speed: 1.5 });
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

  it("offers Streaming voice and Faster end of turn under Advanced, both on by default", () => {
    const onCallChange = vi.fn();
    const markup = html(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() }));
    expect(markup).toContain("Streaming voice");
    expect(markup).toContain("Faster end of turn");
    expect(markup).toMatch(/data-voice-advanced-body[\s\S]*data-voice-toggle="streaming-voice"/);
    expect(markup).toMatch(/data-voice-toggle="streaming-voice"[\s\S]*?role="switch" aria-checked="true"/);
    expect(markup).toMatch(/data-voice-toggle="faster-end-of-turn"[\s\S]*?role="switch" aria-checked="true"/);
    const tree = elements(VoiceModeSettingsPanel(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() })));
    for (const data of ["streaming-voice", "faster-end-of-turn"]) {
      const row = tree.find((el) => el.props["data-voice-toggle"] === data)!;
      (elements(row).find((el) => el.props.role === "switch")!.props.onClick as () => void)();
    }
    expect(onCallChange.mock.calls).toEqual([[{ streamingVoice: false }], [{ fasterEndOfTurn: false }]]);
  });

  it("offers Full-duplex conversation under Advanced, on by default, with a kill-switch", () => {
    const onCallChange = vi.fn();
    const markup = html(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() }));
    expect(markup).toContain("Full-duplex conversation");
    expect(markup).toMatch(/data-voice-toggle="full-duplex"[\s\S]*?role="switch" aria-checked="true"/);
    const tree = elements(VoiceModeSettingsPanel(props({ call, enrollment: { state: "none" }, onCallChange, onEnroll: vi.fn(), onForget: vi.fn() })));
    const row = tree.find((el) => el.props["data-voice-toggle"] === "full-duplex")!;
    (elements(row).find((el) => el.props.role === "switch")!.props.onClick as () => void)();
    expect(onCallChange).toHaveBeenCalledWith({ fullDuplex: false });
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
