// M-20261211-008: whom a bot's question is addressed to. A bot that ends its
// turn on "<Bot>, can you …?" asks that bot, not the person: the server routes
// it to that bot (server/turns/teammate-request.ts) and the app never presents
// it as the person's question. Pure: shared by the server and the app.

/** The question opens by addressing `name`: "Name, …", "Name: …", "Name : …",
 * "**Name**, …" or "@Name …". A name inside the sentence is not an address. */
export function addressedTo(question: string, name: string | undefined): boolean {
  const wanted = name?.trim().toLocaleLowerCase();
  if (!wanted) return false;
  const text = question.trim().replace(/^[*_`]+/, "");
  const at = text.startsWith("@");
  const rest = at ? text.slice(1) : text;
  if (rest.slice(0, wanted.length).toLocaleLowerCase() !== wanted) return false;
  const after = rest.slice(wanted.length);
  // "@Name" is an address with any separator; a bare name needs its comma or colon
  return at ? !/^[\p{L}\p{N}_-]/u.test(after) : /^[*_`]*\s*[,:]/.test(after);
}
