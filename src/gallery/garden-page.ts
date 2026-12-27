/** Synthetic workshop page used by the pin gallery, in both the card and the reader. */
export function gardenPage(dark: boolean, fr: boolean) {
  const rows = fr ? [
    ["9 h", "Semis en équipe", "Prépare les bacs et répartis les graines. Pause de 10 h 15 à 10 h 30."],
    ["10 h 30", "Arrosage", "Remplis les arrosoirs et vérifie chaque rang."],
    ["11 h 30", "Rangement", "Rapporte les outils au cabanon."],
  ] : [
    ["9:00", "Plant seeds together", "Prepare the trays and share the seeds. Break from 10:15 to 10:30."],
    ["10:30", "Watering", "Fill the watering cans and check each row."],
    ["11:30", "Cleanup", "Return the tools to the shed."],
  ];
  return `<!doctype html><html lang="${fr ? "fr" : "en"}"><meta charset="utf-8"><style>
    body{background:${dark ? "#18181a" : "#fff"};color:${dark ? "#fafafa" : "#18181a"};font:16px/1.5 system-ui;margin:0 auto;max-width:720px;padding:clamp(30px,8vw,92px) 22px}
    strong{font-size:13px;color:${dark ? "#72dec9" : "#117468"}}
    h1{font-size:clamp(24px,5vw,36px);letter-spacing:-.045em;line-height:1.16;margin:14px 0}
    hr{height:8px;border:0;border-radius:8px;margin:22px 0;background:linear-gradient(90deg,#29ad96 49%,transparent 49% 50%,#eda54c 50% 82%,transparent 82% 83%,#9282dc 83%)}
    section{display:grid;grid-template-columns:76px 1fr;gap:8px;border-top:1px solid #8884;padding:18px 0}
    </style><body><strong>${fr ? "ATELIER DU SAMEDI" : "SATURDAY WORKSHOP"}</strong>
    <h1>${fr ? "Une matinée au jardin" : "A morning in the garden"}</h1>
    ${fr ? "De 9 h à midi au jardin des Lucioles. Apporte tes gants et une bouteille d’eau." : "9 am to noon at Firefly Garden. Bring gloves and a water bottle."}
    <hr>${rows.map(([time, title, body]) => `<section><b>${time}</b><div><b>${title}</b><br>${body}</div></section>`).join("")}</body></html>`;
}
