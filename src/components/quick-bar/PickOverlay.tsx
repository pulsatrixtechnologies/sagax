import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AudioLines, Mic, MicOff, Phone } from "lucide-react";
import { activeLocale, loadLocale, t } from "@/lib/i18n";
import { mascotHex } from "@/lib/mascot";
import { phaseLabel } from "@/lib/voice-mode/call-labels";
import { BotAvatar } from "../Avatar";
import { applyFloatingTheme } from "../floating-bots/theme";
import { GUIDE_CYCLE_MS, GUIDE_LINE_MS, NAME_HOLD_MS, SEND_FADE_MS, SEND_FLIGHT_MS, SEND_WAIT_MS, barWidth, flightTo, guideLines,
  pointState, roleKey, sendSeen, tagPlace, type SendSeen } from "./pointOverlay";
import type { PickFrame, QuickView } from "./protocol";
import "./point-overlay.css";

type Bridge = NonNullable<Window["quickPanel"]>;

const box = (frame: PickFrame) => ({ left: frame.x, top: frame.y, width: frame.width, height: frame.height });
const same = (a: PickFrame, b: PickFrame) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
// The wave's bars: each one's height and its phase in the 900 ms swing, so they never move together.
const WAVE = [[6, 0], [12, 220], [20, 90], [14, 310], [22, 140], [10, 400], [16, 60], [8, 260], [5, 180]] as const;

/** Covers the screen while the person picks in another app. The main process reads what is under the
 * pointer and says where its outline goes; a press here only says "take it" (and whether the add key is
 * held), never where. The bar in the corner guides, and its voice controls reach the bar's page. */
export function PickOverlay({ view, input }: { view: QuickView; input: Bridge["input"] }) {
  const [, refresh] = useState(0);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [held, setHeld] = useState(false);
  const [named, setNamed] = useState(true);
  // The name pill shows only if it came in while the name was held: a late first pointer never flashes it.
  const nameSeen = useRef(false);
  const [turn, setTurn] = useState(0);
  const [width, setWidth] = useState<number>();
  const roster = useRef({ ids: [] as string[], selected: "" });
  const barRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const { bots, selected, locale, theme, voice } = view;
  const bot = bots.find(choice => choice.id === selected) ?? bots[0]!;
  const color = mascotHex(bot.color);
  roster.current = { ids: bots.map(choice => choice.id), selected: bot.id };
  // Only a send made from this layer looks like one: an answer already running when it opened does not.
  const seen = useRef<SendSeen | undefined>(undefined);
  const before = seen.current;
  seen.current = sendSeen(before, view);
  // A send keeps its look at least 1500 ms, so "Asking {bot}" is read even when the answer starts at once.
  const now = pointState(view, seen.current.mine);
  const [sendHeld, setSendHeld] = useState(false);
  const sendTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (now !== "sending") return;
    setSendHeld(true);
    window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => setSendHeld(false), SEND_WAIT_MS);
  }, [now]);
  useEffect(() => () => window.clearTimeout(sendTimer.current), []);
  const state = sendHeld && now !== "listening" ? "sending" : now;
  const lines = guideLines(state, bots.length > 1);
  const frame = view.picking?.frame;
  const picked = view.picking?.picked ?? [];
  const call = voice?.call;
  const dictation = voice?.dictation;
  const dictating = Boolean(dictation && dictation.phase !== "idle");
  // Once the mic's words are in, the bar comes back with them in its field and the picks as chips.
  const phase = dictation?.phase ?? "idle";
  const lastPhase = useRef(phase);
  const words = useRef("");
  words.current = dictation?.text ?? "";
  useEffect(() => {
    const before = lastPhase.current;
    lastPhase.current = phase;
    if (before !== "idle" && phase === "idle" && words.current.trim()) input({ kind: "close" });
  }, [phase, input]);
  useLayoutEffect(() => {
    applyFloatingTheme(theme);
    if (activeLocale() !== locale) void loadLocale(locale).then(() => refresh(n => n + 1));
  }, [locale, theme]);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) input({ kind: "close" });
      // Tab turns to the next bot (Shift+Tab the one before) through the bar's own switch, and the layer stays.
      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        const ring = roster.current;
        const at = ring.ids.indexOf(ring.selected);
        if (ring.ids.length > 1) input({ kind: "choose", botId: ring.ids[(at + (event.shiftKey ? ring.ids.length - 1 : 1)) % ring.ids.length]! });
      }
      setHeld(event.metaKey);
    };
    const up = (event: KeyboardEvent) => setHeld(event.metaKey);
    const blur = () => setHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [input]);
  // The bot's name shows by the pointer when the layer opens, then leaves.
  useEffect(() => {
    const timer = window.setTimeout(() => setNamed(false), NAME_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  // One guide line at a time, turning every 3.5 s, from the first again when the state changes.
  useEffect(() => {
    setTurn(0);
    if (lines.length < 2) return;
    const timer = window.setInterval(() => setTurn(n => n + 1), GUIDE_CYCLE_MS);
    return () => window.clearInterval(timer);
  }, [state, lines.length]);
  // The bar fits what it says: its fixed parts plus the line's own width, in the reference's 24 px steps,
  // set as a width so the change slides (fitWidth 220 ms) instead of jumping.
  useLayoutEffect(() => {
    const bar = barRef.current, fit = fitRef.current, measure = measureRef.current;
    if (!bar || !fit || !measure) return;
    const pad = Number.parseFloat(getComputedStyle(fit).paddingLeft) || 0;
    setWidth(barWidth(bar.offsetWidth - fit.clientWidth + pad + measure.offsetWidth));
  });
  const key = lines.length ? lines[turn % lines.length]! : undefined;
  const keyName = key === "quickBar.pick.more" ? "⌘" : key === "quickBar.pick.switch" ? t("desktopViewer.keyTab") : t("desktopViewer.keyEscape");
  const guide = key && t(key, { key: keyName });
  // With several picks, an outline already picked carries no tag: it would cover the other frames (mockup A state 4).
  const onPicked = Boolean(frame && picked.some(done => same(done, frame)));
  const tag = frame && state !== "listening" && state !== "sending" && !(onPicked && picked.length > 1) ? tagPlace(frame) : null;
  const hovering = frame && !picked.some(done => same(done, frame)) && state !== "sending";
  const sent = state === "sending";
  const listening = call ? phaseLabel(call.phase, call.muted)
    : t(dictation?.phase === "processing" ? "composer.dictation.processing" : "voiceMode.listening");
  // On send the picks fly into the bar: the outlines picked just before (the page drops them as it sends).
  const pickedNow = useRef(picked);
  const lastPicked = useRef<PickFrame[]>([]);
  pickedNow.current = picked;
  // Tab drops the other bot's picks: their frames go with them, so the next send flies none.
  if (before && before.bot !== view.selected) lastPicked.current = [];
  if (!sent && picked.length) lastPicked.current = picked;
  const [flights, setFlights] = useState<{ frame: PickFrame; to: ReturnType<typeof flightTo> }[]>([]);
  useLayoutEffect(() => {
    if (!sent) return setFlights([]);
    const from = pickedNow.current.length ? pickedNow.current : lastPicked.current;
    const bar = barRef.current?.getBoundingClientRect();
    lastPicked.current = [];
    if (!from.length || !bar) return;
    setFlights(from.map(frame => ({ frame, to: flightTo(frame, bar) })));
    const timer = window.setTimeout(() => setFlights([]), SEND_FLIGHT_MS + SEND_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [sent]);
  const at = pointer ?? view.picking?.pointer ?? null;
  if (at && named) nameSeen.current = true;
  // The line that leaves goes up 8 px and blurs while the next one comes in (700 ms each way).
  const lineKey = sent ? "sending" : `${state}-${turn}`;
  const lineText = sent ? t("quickBar.pick.asking", { name: bot.name }) : guide ?? "";
  const lastLine = useRef<{ key: string; text: string } | null>(null);
  const [leaving, setLeaving] = useState<{ key: string; text: string } | null>(null);
  useLayoutEffect(() => {
    const previous = lastLine.current;
    lastLine.current = { key: lineKey, text: lineText };
    if (!previous || previous.key === lineKey || !previous.text) return;
    setLeaving(previous);
    const timer = window.setTimeout(() => setLeaving(null), GUIDE_LINE_MS);
    return () => window.clearTimeout(timer);
  }, [lineKey, lineText]);
  return (
    <div data-pick-overlay data-state={state} className="fixed inset-0 overflow-hidden font-sans text-ink select-none"
      style={{ "--bot": color } as React.CSSProperties}
      onMouseMove={event => setPointer({ x: event.clientX, y: event.clientY })}
      onMouseLeave={() => setPointer(null)}
      onMouseDown={event => {
        if (event.button !== 0 || (event.target as Element).closest("[data-point-bar]")) return;
        input(event.metaKey ? { kind: "pickAt", more: true } : { kind: "pickAt" });
      }}>
      {picked.map(done => <div key={`${done.x},${done.y},${done.width},${done.height}`} data-pick-picked data-sent={sent || undefined}
        className="point-frame point-picked" style={box(done)}>
        <svg className="point-sweep" aria-hidden><rect pathLength={1} /></svg>
      </div>)}
      {flights.map(({ frame: from, to }) => <div key={`fly-${from.x},${from.y},${from.width},${from.height}`} data-pick-flight
        className="point-frame point-picked point-flight"
        style={{ ...box(from), "--fx": `${to.x}px`, "--fy": `${to.y}px`, "--sx": to.sx, "--sy": to.sy } as React.CSSProperties} />)}
      {hovering && <div data-pick-outline className="point-frame point-hover" style={box(frame)} />}
      {tag && <div data-pick-tag key={`${frame!.x},${frame!.y}`} className="point-tag" style={{ left: tag.left, top: tag.top }}>
        {view.picking?.app && <>
          {/* The app's own icon, read with its name; its initial only when the system gives none. */}
          {view.picking.icon ? <img className="point-tag-icon" src={`data:image/png;base64,${view.picking.icon}`} alt="" draggable={false} />
            : <span className="point-tag-icon" aria-hidden>{view.picking.app.slice(0, 1).toUpperCase()}</span>}
          <span className="point-tag-app">{view.picking.app}</span>
        </>}
        <span className="point-tag-label">{view.picking?.title
          ? t("quickBar.pick.tag", { kind: t(roleKey(view.picking.role)), title: view.picking.title })
          : t(roleKey(view.picking?.role))}</span>
      </div>}
      {at && <div data-point-cursor className="point-cursor" style={{ left: at.x, top: at.y }}>
        <svg className="point-arrow" width="34" height="34" viewBox="-4 -4 30 30" aria-hidden>
          <g strokeLinejoin="round" style={{ filter: "drop-shadow(0 1px 1.5px rgba(0, 0, 0, .35))" }}>
            <path d="M0 0 5 19 8 8 19 5Z" fill="#fff" stroke="#fff" strokeWidth={4.2} />
            <path d="M0 0 5 19 8 8 19 5Z" fill={color} stroke={color} strokeWidth={1.6} />
            {held && <g data-point-more>
              <circle cx="18" cy="18" r="6" fill={color} stroke="#fff" strokeWidth={1.4} />
              <path d="M18 15v6M15 18h6" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" />
            </g>}
          </g>
        </svg>
        {nameSeen.current && <span className="point-name" data-out={named ? undefined : ""}>{bot.name}</span>}
      </div>}
      <div ref={barRef} data-point-bar data-state={state} role="status" className="point-bar" style={width ? { width } : undefined}>
        <div className="point-row">
          <span className="point-avatar" data-live={call && !sent ? "" : undefined}>
            <BotAvatar bot={bot} size={30} state="idle" animated={false} />
          </span>
          {state === "listening" && (call || dictating) ? <>
            <span className="point-wave" aria-hidden>{WAVE.map(([height, delay], index) =>
              <i key={index} style={{ height, animationDelay: `-${delay}ms` }} />)}</span>
            <span ref={fitRef} className="point-call-label">{listening}
              <span ref={measureRef} className="point-measure" aria-hidden>{listening}</span></span>
            {call ? <>
              <button type="button" className="point-btn" aria-label={t(call.muted ? "voiceMode.unmute" : "voiceMode.mute")}
                onClick={() => input({ kind: "call", botId: bot.id, action: call.muted ? "unmute" : "mute" })}>
                {call.muted ? <MicOff size={19} /> : <Mic size={19} />}
              </button>
              <button type="button" className="point-btn point-end" aria-label={t("voiceMode.end")}
                onClick={() => input({ kind: "call", botId: bot.id, action: "end" })}><Phone size={18} className="rotate-[135deg]" /></button>
            </> : <button type="button" className="point-btn point-voice" aria-label={t("composer.dictation.stop")}
              onClick={() => input({ kind: "dictate", botId: bot.id, action: "stop" })}><Mic size={19} /></button>}
          </> : <>
            <span ref={fitRef} className="point-line">
              {leaving && leaving.key !== lineKey && <span data-line-out key={`out-${leaving.key}`} aria-hidden>{leaving.text}</span>}
              <span data-line key={lineKey}>{lineText}</span>
              <span ref={measureRef} className="point-measure" aria-hidden>{lineText}</span>
            </span>
            {voice?.engine && !call && <button type="button" className="point-btn" aria-label={t("composer.dictation.start")}
              // The mic dictates with the layer and its outlines kept; the words go to the bar's field.
              onClick={() => input({ kind: "dictate", botId: bot.id, action: "start" })}><Mic size={19} /></button>}
            {voice?.offer && !call && <button type="button" className="point-btn point-voice" aria-label={t("voiceMode.start", { name: bot.name })}
              onClick={() => input({ kind: "call", botId: bot.id, action: "start" })}><AudioLines size={19} /></button>}
            {call && <button type="button" className="point-btn point-end" aria-label={t("voiceMode.end")}
              onClick={() => input({ kind: "call", botId: bot.id, action: "end" })}><Phone size={18} className="rotate-[135deg]" /></button>}
          </>}
        </div>
      </div>
    </div>
  );
}
