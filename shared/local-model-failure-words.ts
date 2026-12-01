// English lines a turn stores when the model it was given is served on the
// person's own network (a server on their computer or their LAN): its computer
// asleep, its key wrong, its model unloaded, its queue full, its context full.
// The server writes these exact words (server/drivers/engine-errors.ts, used by
// both the RPC driver and the HTTP one); the app and text-only readers
// recognise them back into catalog keys (src/lib/engine-error-text.ts,
// server/people/person-words.ts) so a French-speaking person reads French. One
// pack (src/locales), no second translation table:
// shared/local-model-failure-words.test.ts checks every line against en.json.

/** What a local model server can get wrong, and what a person can fix there. */
export type LocalModelFailureKind = "down" | "key" | "not_loaded" | "busy" | "context";

/** The catalog key that says each kind in the reader's language. */
export const LOCAL_MODEL_FAILURE_KEYS: Record<LocalModelFailureKind, string> = {
  down: "chat.error.localModelDown",
  key: "chat.error.localModelKey",
  not_loaded: "chat.error.localModelNotLoaded",
  busy: "chat.error.localModelBusy",
  context: "chat.error.localModelContext",
};

/** The words the server stores for each kind. A local model has no usage limit
 * and no sign-in of its own: none of these names a limit or a login, so the
 * composer's limit line and the sign-in card stay out of the way. */
export const LOCAL_MODEL_FAILURE_EN: Record<LocalModelFailureKind, string> = {
  down: "The local model is not answering: the computer that serves it is offline or asleep, or its model server is stopped. Check that Sagax is open on that computer and the model server runs, then try again.",
  key: "The local model server refused the request: its API key is missing or wrong. Check the key set for that server, then try again.",
  not_loaded: "The local model server does not have this model loaded. Load it there, or pick another model, then try again.",
  busy: "The local model server is busy with another request. Try again in a moment.",
  context: "This conversation is too long for the local model's context. Start a new conversation or compact this one, then try again.",
};

/** The server's own words behind the sentence, kept so support can read what
 * came back; the driver wrote them after this line, never before. */
const SAID_PREFIX = ' (the local server said: "';
const SAID_SUFFIX = '")';
/** The catalog key that says that wrapper in the reader's language. */
export const LOCAL_MODEL_SAID_KEY = "chat.error.localModelSaid";

/** The stored line for one kind, with the server's own reason when the driver has one. */
export function localModelFailureWords(kind: LocalModelFailureKind, said?: string): string {
  return said ? `${LOCAL_MODEL_FAILURE_EN[kind]}${SAID_PREFIX}${said}${SAID_SUFFIX}` : LOCAL_MODEL_FAILURE_EN[kind];
}

export type LocalModelFailureKnown = { key: string; said?: string };

/** Which local-model failure `text` is, in any language's words of it, or null
 * for any other cause. The server's own reason, when the line carries one,
 * comes back as `said`: its words are nobody's to translate. */
export function localModelFailureSentenceKey(text: string): LocalModelFailureKnown | null {
  const words = text.trim();
  if (!words) return null;
  for (const kind of Object.keys(LOCAL_MODEL_FAILURE_EN) as LocalModelFailureKind[]) {
    const sentence = LOCAL_MODEL_FAILURE_EN[kind];
    if (words === sentence) return { key: LOCAL_MODEL_FAILURE_KEYS[kind] };
    if (words.startsWith(`${sentence}${SAID_PREFIX}`) && words.endsWith(SAID_SUFFIX)) {
      const said = words.slice(sentence.length + SAID_PREFIX.length, words.length - SAID_SUFFIX.length).trim();
      if (said) return { key: LOCAL_MODEL_FAILURE_KEYS[kind], said };
    }
  }
  return null;
}

/** Say a recognised local-model failure with `say` (the app's `t`, or the
 * server's `personWord`): the sentence in the reader's language, then the
 * server's own reason in a sentence of its own. */
export function localModelFailureIn(known: LocalModelFailureKnown, say: (key: string, vars?: Record<string, string>) => string): string {
  const sentence = say(known.key);
  return known.said ? `${sentence} ${say(LOCAL_MODEL_SAID_KEY, { said: known.said })}` : sentence;
}
