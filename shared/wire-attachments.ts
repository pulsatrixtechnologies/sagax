export type WireAttachment =
  | {
      kind: "image";
      path: string;
      mime: string;
      name?: string;
      /** Path the bot attached from; a reply link can resolve the copy by it. */
      source?: string;
      /** #2121: reaction meme / GIF metadata (attribution required by the provider). */
      meme?: {
        provider: "giphy" | "tenor" | "imgflip" | "upload";
        attribution: string;
        caption?: string;
        sourceId?: string;
      };
    }
  | { kind: "file"; path: string; mime: string; name: string; source?: string }
  | { kind: "audio"; path: string; mime: string; durationMs?: number };
