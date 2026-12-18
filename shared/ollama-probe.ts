import type { AnnouncedModels } from "./local-model-engines.ts";

/** What the existing computer model probes say about Ollama (D-20261215-026,
 * LOT A), for the provider list (shared/provider-catalog.ts). No second probe:
 * the desktop's publications and a solo server's own probes, as they are. Kept
 * in its own file so shared/desktop-local-models.ts stays import-free and the
 * cycle guard sees no cycle through shared/local-model-engines.ts. */
export interface OllamaProbe {
  /** The computer's endpoint ids whose address is Ollama's. The `host::model`
   * rows whose host part is one of these belong to the Ollama entry. */
  hostIds: readonly string[];
  /** True when a probe got an answer from one of them (its models listed).
   * False: an Ollama address is known and did not answer. */
  responded: boolean;
  /** What the endpoint's models announce besides chat, as the same probe
   * read it (local-model-catalog.ts readyMedia). Absent: nothing announced. */
  uses?: AnnouncedModels;
}