// Keep mention recognition identical in the renderer and server routing.
// Deliberately allow only opening punctuation/Markdown markers here: `/@bot`
// remains a URL path, while `(@bot)`, `【@bot】`, and `**@bot**` are tags.
const OPENING_MENTION_BOUNDARY = /[(*_~[{<'"\u2018\u201c\u3008\u300a\u300c\u300e\u3010\uff08]/u;

/** Return whether an at-sign starts a standalone mention at this offset. */
export function isMentionBoundary(text: string, at: number): boolean {
  if (at === 0) return true;
  const before = text[at - 1];
  return /\s/u.test(before) || OPENING_MENTION_BOUNDARY.test(before);
}

/** A matched name must not be the prefix of a longer Unicode word. */
export function isMentionNameContinuation(value: string | undefined): boolean {
  return value !== undefined && /^[\p{L}\p{N}\p{M}_]/u.test(value);
}

/** The tags that address every member of a room, lowercased: @everyone, and
 * @all as its equivalent (Refs #5722). A tag matches only as a whole word
 * (the boundary and continuation rules above), so an address such as
 * a@all.com is not one. Read it only through everyoneTagAt below. */
const EVERYONE_TAGS = ["everyone", "all"] as const;

/** The end offset of the @everyone / @all tag starting at `at`, or undefined
 * when no tag starts there (an unknown word, a longer word it is a prefix of,
 * or an at-sign that does not open a mention, such as an email local part). */
export function everyoneTagAt(text: string, at: number): number | undefined {
  if (!isMentionBoundary(text, at)) return undefined;
  for (const tag of EVERYONE_TAGS) {
    if (text.slice(at + 1, at + 1 + tag.length).toLowerCase() !== tag) continue;
    if (isMentionNameContinuation(text.slice(at + 1 + tag.length))) continue;
    return at + 1 + tag.length;
  }
  return undefined;
}

/** `named` (the bots a message tags by name, in that order) followed by the
 * members a department tag addresses (Refs #5722). A department is a team,
 * a bot's sidebar section: `@Sales` reaches every visible member of the
 * writer's own team named Sales, matched like a bot name (any case, whole
 * words, longest first). A team is one person's (#2045: its sectionId is
 * owner-scoped), so `writerOwns` says which members are the writer's and
 * another person's team of the same name is never reached. A member whose
 * own name matches at the same offset keeps that tag, so naming a bot never
 * widens to its department. */
export function withDepartmentMembers<T extends { name: string; section?: string; hidden?: boolean }>(
  text: string,
  members: readonly T[],
  named: readonly T[],
  writerOwns: (member: T) => boolean,
): T[] {
  const visible = members.filter((member) => !member.hidden);
  const own = visible.filter((member) => writerOwns(member));
  const departmentOf = (member: T) => member.section?.trim().toLowerCase() ?? "";
  const departments = [...new Set(own.map(departmentOf).filter(Boolean))].sort((a, b) => b.length - a.length);
  const names = visible.map((member) => member.name.trim().toLowerCase()).filter(Boolean);
  const lower = text.toLowerCase();
  const tagAt = (rest: string, tag: string) => rest.startsWith(tag) && !isMentionNameContinuation(rest.slice(tag.length));
  const tagged = new Set<string>();
  for (let at = lower.indexOf("@"); departments.length && at !== -1; at = lower.indexOf("@", at + 1)) {
    if (!isMentionBoundary(text, at)) continue;
    const rest = lower.slice(at + 1);
    const department = departments.find((tag) => tagAt(rest, tag));
    if (department && !names.some((name) => name.length >= department.length && tagAt(rest, name))) tagged.add(department);
  }
  return [...named, ...own.filter((member) => tagged.has(departmentOf(member)) && !named.includes(member))];
}
