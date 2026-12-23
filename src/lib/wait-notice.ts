import type { WaitNoticeWords } from "../../shared/wait-request";
import { tFromServerVars } from "@/lib/i18n";

/** #9918: a wait's end notice (wait_until) in the reader's language, drawn
 * from the key and the values the server stored with it, the way the sidebar
 * previews and the conversation both read it. The stored English words are the
 * fallback when this build does not know the key (an older client meeting a
 * newer server), so the line always reads. */
export function waitNoticeSentence(words: WaitNoticeWords | undefined, fallback: string): string {
  return tFromServerVars(words?.key, words?.vars, fallback) ?? fallback;
}