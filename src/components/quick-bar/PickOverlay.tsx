import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AudioLines, Mic, MicOff, Phone } from "lucide-react";
import { activeLocale, loadLocale, t } from "@/lib/i18n";
import { mascotHex } from "@/lib/mascot";
import { phaseLabel } from "@/lib/voice-mode/call-labels";
import { BotAvatar } from "../Avatar";
import { applyFloatingTheme } from "../floating-bots/theme";
import { GUIDE_CYCLE_MS, NAME_HOLD_MS, barWidth, guideLines, pointState, roleKey, tagPlace } from "./pointOverlay";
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
  const [turn, setTurn] = useState(0);
  const [width, setWidth] = useState<number>();
  const barRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const { bots, selected, locale, theme, voice } = view;
  const bot = bots.find(choice => choice.id === selected) ?? bots[0]!;
  const color = mascotHex(bot.color);
  const state = pointState(view);
  const lines = guideLines(state);
  const frame = view.picking?.frame;
  const picked = view.picking?.picked ?? [];
  const call = voice?.call;
  useLayoutEffect(() => {
    applyFloatingTheme(theme);
    if (activeLocale() !== locale) void loadLocale(locale).then(() => refresh(n => n + 1));
  }, [locale, theme]);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) input({ kind: "close" });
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
  const guide = key && t(key, { key: key === "quickBar.pick.more" ? "⌘" : t("desktopViewer.keyEscape") });
  const tag = frame && state !== "listening" && state !== "sending" ? tagPlace(frame) : null;
  const hovering = frame && !picked.some(done => same(done, frame)) && state !== "sending";
  const sent = state === "sending";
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
      {pointer && <div data-point-cursor className="point-cursor" style={{ left: pointer.x, top: pointer.y }}>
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
        <span className="point-name" data-out={named ? undefined : ""}>{bot.name}</span>
      </div>}
      <div ref={barRef} data-point-bar data-state={state} role="status" className="point-bar" style={width ? { width } : undefined}>
        <div className="point-row">
          <span className="point-avatar" data-live={call && !sent ? "" : undefined}>
            <BotAvatar bot={bot} size={30} state="idle" animated={false} />
          </span>
          {state === "listening" && call ? <>
            <span className="point-wave" aria-hidden>{WAVE.map(([height, delay], index) =>
              <i key={index} style={{ height, animationDelay: `-${delay}ms` }} />)}</span>
            <span ref={fitRef} className="point-call-label">{phaseLabel(call.phase, call.muted)}
              <span ref={measureRef} className="point-measure" aria-hidden>{phaseLabel(call.phase, call.muted)}</span></span>
            <button type="button" className="point-btn" aria-label={t(call.muted ? "voiceMode.unmute" : "voiceMode.mute")}
              onClick={() => input({ kind: "call", botId: bot.id, action: call.muted ? "unmute" : "mute" })}>
              {call.muted ? <MicOff size={19} /> : <Mic size={19} />}
            </button>
            <button type="button" className="point-btn point-end" aria-label={t("voiceMode.end")}
              onClick={() => input({ kind: "call", botId: bot.id, action: "end" })}><Phone size={18} className="rotate-[135deg]" /></button>
          </> : <>
            <span ref={fitRef} className="point-line">
              {sent ? <span data-line>{t("quickBar.pick.asking", { name: bot.name })}</span> : <span data-line key={`${state}-${turn}`}>{guide}</span>}
              <span ref={measureRef} className="point-measure" aria-hidden>{sent ? t("quickBar.pick.asking", { name: bot.name }) : guide}</span>
            </span>
            {voice?.engine && !call && <button type="button" className="point-btn" aria-label={t("composer.dictation.start")}
              onClick={() => {
                // Dictation needs the bar's field: the bar comes back with the picks and the words go there.
                input({ kind: "dictate", botId: bot.id, action: "start" });
                input({ kind: "close" });
              }}><Mic size={19} /></button>}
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
