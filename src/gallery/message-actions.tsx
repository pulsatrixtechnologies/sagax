/** Isolated gallery for Playwright screenshots of the actions beside a chat
 * message (MessageBar, MessageHoverActions). Not shipped in the app.
 * ?skin=<id>&lang=<code>&state=rest|hover&side=bot|user: `hover` keeps the
 * row of `side` in view; open its popups with a real click.
 * ?scene=read-aloud runs the real player with silent fixture audio. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Pencil, Pin, RefreshCw } from "lucide-react";
import { pcmWav } from "../../shared/pcm-wav";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { SpeakButton, SpeakPlayer, SpeakText, type SpeakProps } from "../components/SpeakButton";
import { MessageBar, MessageMenuItem } from "../components/MessageBar";
import { HOVER_ICON } from "../components/MessageHoverActions";
import { MessageMenuEntries, useOneToOneAnswerMenu } from "../components/message-menu";
import { activeLocale, loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
document.documentElement.lang = activeLocale();
const french = activeLocale().startsWith("fr");
const readAloud = params.get("scene") === "read-aloud";
const question = french ? "Résume-moi la réparation de l’imprimante." : "Can you summarize the printer repair?";
const lines = french
  ? ["Le billet pour l’imprimante est réglé.", "Nimbus a réinstallé le pilote sur les trois postes et lancé une page de test.", "Ada ferme le billet demain matin si tout fonctionne."]
  : ["The printer ticket is resolved.", "Nimbus reinstalled the driver on all three computers and printed a test page.", "Ada will close the ticket tomorrow if everything works."];
const speech: SpeakProps = { botId: "bot-nova", messageId: "gallery-reply", text: lines.join(" "), tts: { configured: true, ready: true, provider: "elevenlabs", voice: "nimbus" }, localVoice: false };
if (readAloud) installSpeechFixture();

function installSpeechFixture() {
  const fetchPage = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (String(input).startsWith("/api/bots/bot-nova/voice/status?")) {
      return Promise.resolve(Response.json({ provider: "xai", available: true, readAloud: true }));
    }
    if (input === "/api/bots/bot-nova/voice/prepare") return Promise.resolve(Response.json({ ready: true, readAloud: true, utterances: lines }));
    if (input === "/api/bots/bot-nova/voice/speak") {
      const rate = 8000;
      const { text } = JSON.parse(String(init?.body)) as { text: string };
      const audio = pcmWav(new Int16Array(Math.round(text.length * rate / 9)), rate);
      const alignment = Array.from({ length: text.length }, (_, index) => index / 9);
      return Promise.resolve(new Response(audio, {
        headers: { "content-type": "audio/wav", "x-speech-alignment": JSON.stringify(alignment), "x-read-aloud-binding": "gallery" },
      }));
    }
    return fetchPage(input, init);
  };
}
const state = params.get("state") ?? "hover";
const side = params.get("side") === "user" ? "user" : "bot";

const LINE = "Nova finished the count for the north counter. The oat flour is low, the honey is fine, and the Saturday loaves are booked. ";

function Row({ user }: { user: boolean }) {
  const readable = readAloud && !user;
  const text = readAloud ? (user ? question : speech.text) : user ? "Camille, can you check the Saturday bake?" : LINE.repeat(8);
  // The read-aloud scene's menu drives the same reader as its speaker button.
  const answerMenu = useOneToOneAnswerMenu(readable ? {
    text,
    botId: speech.botId,
    messageId: speech.messageId,
    tts: speech.tts,
    localVoice: speech.localVoice,
    canSpeak: true,
    viewRaw: false,
    onToggleRaw: () => {},
    menu: { id: speech.messageId, text },
  } : {
    text: user ? "" : text,
    messageId: "m_nova_1",
    botId: "bot-nova",
    voiceId: "demo",
    tts: undefined,
    localVoice: true,
    canSpeak: !user,
    viewRaw: false,
    onToggleRaw: () => {},
    menu: { id: "m_nova_1", text },
  });
  const bar = (
    <MessageBar
      side={user ? "user" : "bot"}
      time={french ? "14 h 23" : "2:23 PM"}
      beneath={readable}
      beforeMore={readable && <SpeakButton {...speech} />}
      copy={text}
      onReply={() => {}}
      requestId="m_nova_1"
      react={{ mine: [], onPick: () => {} }}
      visible={state !== "rest" && (user ? side === "user" : side === "bot")}
      view={user ? undefined : <MessageMenuEntries items={answerMenu} />}
    >
      {user ? (
        <>
          <MessageMenuItem label={t("chat.editMessage")} icon={<Pencil {...HOVER_ICON} />} onSelect={() => {}} />
          <MessageMenuItem label={t("chat.pinMessage")} icon={<Pin {...HOVER_ICON} />} onSelect={() => {}} />
        </>
      ) : (
        <>
          <MessageMenuItem label={t("chat.regenerate")} icon={<RefreshCw {...HOVER_ICON} />} onSelect={() => {}} />
          <MessageMenuItem label={t("chat.pinMessage")} icon={<Pin {...HOVER_ICON} />} onSelect={() => {}} />
        </>
      )}
    </MessageBar>
  );
  return (
    <div className="group flex w-full flex-col" data-row={user ? "user" : "bot"} data-read-aloud-row={readable ? "" : undefined}>
      <div className={user ? "flex w-full items-center justify-end gap-1.5" : readable ? "flex w-full flex-col items-start" : "flex w-full items-center justify-start gap-1.5"}>
        {user && bar}
        <div data-chat-bubble className={user ? "w-fit max-w-[420px] rounded-[18px] bg-bubble-user px-3 py-[7px] text-[13px] leading-5 text-ink" : readable ? "w-fit min-w-0 max-w-full rounded-[18px] bg-bubble-bot px-3 py-[7px] text-[15px] leading-[22px] text-ink" : "w-fit max-h-24 max-w-[420px] overflow-hidden rounded-[18px] bg-card px-3 py-[7px] text-[13px] leading-5 text-ink"}>
          {readable ? <SpeakText controls={speech}><ChatMarkdown text={text} /></SpeakText> : text}
        </div>
        {!user && bar}
        {readable && <SpeakPlayer messageId={speech.messageId} />}
      </div>
    </div>
  );
}

function Gallery() {
  // the screenshot script hovers and clicks like a person would
  return (
    <div className="min-h-dvh bg-app p-6">
      {/* The second row sits below an open menu so a capture of the first is not covered. */}
      <div className={readAloud ? "mx-auto flex w-full max-w-[640px] flex-col gap-5" : "mx-auto flex w-[640px] flex-col gap-[900px]"}>
        {readAloud ? <><Row user /><Row user={false} /></> : <><Row user={false} /><Row user /></>}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Gallery /></StrictMode>);
