/** Lines said on the call while the bot could not answer yet: only the
 * newest is answered, the earlier ones are its context. One line passes
 * through unchanged. */
export function voiceQueuePrompt(prompts: readonly string[]): string {
  if (prompts.length <= 1) return prompts[0] ?? "";
  const earlier = prompts.slice(0, -1).map((prompt) => `- ${JSON.stringify(prompt.replace(/\s+/g, " ").trim())}`);
  return [
    "[Before you could answer, they also said this on the call. It is context for what follows, already superseded by it: do not answer it line by line.]",
    ...earlier,
    "",
    prompts.at(-1)!,
  ].join("\n");
}
