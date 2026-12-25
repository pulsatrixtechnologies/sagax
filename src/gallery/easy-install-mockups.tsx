import { createRoot } from "react-dom/client";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowRight, Check, CircleCheck, Clock, CalendarClock, History, TriangleAlert,
  Search, CircleX, Hourglass, Download, ShieldCheck, Printer, Copy, Wrench,
} from "lucide-react";
import { PrimaryButton, inputClass } from "../components/onboarding/beats/shared";
import { PulsatrixOwlMark } from "../components/PulsatrixOwlMark";
import { applySkin } from "../lib/skins";
import { flows, scenes, states, type Scene } from "./easy-install-scenes";
import "../styles.css";
import "./easy-install-mockups.css";

const icons = {
  ready: CircleCheck, wait: Clock, busy: Hourglass, check: TriangleAlert,
  done: CircleCheck, expired: Clock, later: CalendarClock, planned: CalendarClock,
  update: Download, back: History, found: Search, failed: CircleX,
};
const invite = "https://example.invalid/rose";
const sample = "0000  0000  0000";

function Fields({ id, en }: { id: string; en: boolean }) {
  if (id === "name" || id === "sheet") return <label>
    {id === "name" ? (en ? "First name" : "Prénom") : "Code"}
    <input className={inputClass} defaultValue={id === "name" ? "Lou" : sample} />
  </label>;
  if (["sagax", "perspicax", "backup", "location"].includes(id)) {
    const choices = id === "sagax" ? ["Luma", "Plume"] : id === "perspicax" ? ["Prairie", "Jardin"]
      : [en ? "My other computer" : "Mon autre ordinateur", "Pulsatrix (Canada)"];
    return <div className="choices">{choices.map((choice, i) =>
      <label key={choice}><input type="radio" name="choice" defaultChecked={!i} />{choice}</label>)}</div>;
  }
  if (id === "share") return <div className="link">
    <QRCodeSVG value={invite} size={140} marginSize={4} title={invite} />{invite}
  </div>;
  if (id === "print") return <div className="paper">
    {en ? "My other computer" : "Mon autre ordinateur"}<strong>{sample}</strong>
  </div>;
  if (["healthy", "attention", "details"].includes(id)) return <dl>
    <div><dt>{en ? "Last backup" : "Dernière copie réussie"}</dt>
      <dd>{id === "attention" ? (en ? "Monday at 1 AM" : "Lundi à 1 h") : (en ? "Today at 1 AM" : "Aujourd’hui à 1 h")}</dd></div>
    <div><dt>{en ? "Next update" : "Prochaine mise à jour"}</dt><dd>{en ? "Tonight at 2 AM" : "Cette nuit à 2 h"}</dd></div>
  </dl>;
  if (["prepare", "updating", "copy"].includes(id)) return <div className="meter">
    <progress aria-labelledby="prompt" value={65} max={100} />65 %
  </div>;
  return null;
}

function Guide({ steps, step }: { steps: readonly string[]; step: number }) {
  return <aside>Étape {step} sur {steps.length}
    <ol>{steps.map((label, i) => <li key={label} aria-current={step === i + 1 ? "step" : undefined}>
      <span>{step > i + 1 ? <Check size={21} /> : i + 1}</span>{label}
    </li>)}</ol>
  </aside>;
}

function Study({ scene, variant, en }: { scene: Scene; variant: string; en: boolean }) {
  const [id, flow, step, state, title, english, action, englishAction, help, detail, englishDetail] = scene;
  const [frName, enName, steps] = flows[flow - 1];
  const Icon = icons[state];
  const Action = id === "print" ? Printer : id === "share" ? Copy : action === "Réparer" ? Wrench : ArrowRight;
  return <main className="study" data-variant={variant} data-scene={id}>
    <header><PulsatrixOwlMark width={38} height={34} />Pulsatrix <span>{en ? enName : frName}</span></header>
    <article>
      {variant === "C" && <Guide steps={steps} step={step} />}
      <section>
        <div className="status"><Icon size={28} />{states[state][en ? 1 : 0]}</div>
        <h1 id="prompt">{en ? english : title}</h1>
        {detail && <p>{en ? englishDetail : detail}</p>}
        <Fields id={id} en={en} />
        {variant === "B" && <div className="hint"><ShieldCheck size={26} />{help}</div>}
        <PrimaryButton><span>{en ? englishAction : action}</span><Action size={24} /></PrimaryButton>
      </section>
    </article>
  </main>;
}

const root = createRoot(document.getElementById("root")!);
function render() {
  const query = new URLSearchParams(location.hash.slice(1));
  const scene = scenes.find(([id]) => id === query.get("scene")) ?? scenes[0];
  const en = query.get("lang") === "en";
  const variant = en ? "A" : query.get("variant") ?? "A";
  document.documentElement.lang = en ? "en" : "fr-CA";
  applySkin(query.get("theme") === "dark" ? "pulsatrix" : "daylight");
  root.render(<Study key={location.hash} scene={scene} variant={variant} en={en} />);
}
document.documentElement.dataset.scenes = scenes.map(([id]) => id).join(",");
window.addEventListener("hashchange", render);
render();
