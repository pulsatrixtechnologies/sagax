/** One index line. An empty description still keeps the skill id and path
 * reachable (#1748): `- name: Read "…/SKILL.md".` */
export function skillIndexLine(name: string, description: string, file: string): string {
  return description
    ? `- ${name}: ${description} Read ${JSON.stringify(file)}.`
    : `- ${name}: Read ${JSON.stringify(file)}.`;
}

/** Shorten a description to at most `maxChars` characters, with an ellipsis
 * when cut. `maxChars === 0` clears it so the index can keep every skill id. */
export function truncateSkillIndexDescription(description: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (description.length <= maxChars) return description;
  if (maxChars === 1) return "…";
  const cut = description.slice(0, maxChars - 1);
  const space = cut.lastIndexOf(" ");
  const floor = Math.min(24, Math.floor((maxChars - 1) * 0.6));
  const base = space >= floor ? cut.slice(0, space) : cut;
  return `${base}…`;
}

/** Spend only space already available to the omission notice on lookup names. */
export function skillLookupNotice(skills: readonly { name: string }[], included: number, reason: string, available: number): string {
  const count = skills.length - included;
  const prefix = `${count} enabled skill${count === 1 ? "" : "s"} omitted from this prompt index (${reason}).`;
  const fallback = `${prefix} Use skills_list if available; otherwise ask the owner to check Bot Settings > Skills.`;
  const limit = Math.max(available, Buffer.byteLength(fallback));
  let notice = `${prefix} Use skills_list: `;
  for (let i = included; i < skills.length; i++) {
    const next = notice + (i === included ? "" : ", ") + skills[i]!.name;
    if (Buffer.byteLength(next) > limit) return i === included ? fallback : notice;
    notice = next;
  }
  return notice;
}
