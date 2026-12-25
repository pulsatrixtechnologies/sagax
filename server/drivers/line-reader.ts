// Splits a driver process's stdout into protocol lines without rescanning what
// arrived before. Appending each chunk to one string and searching all of it for
// a line end costs time quadratic in the line's length, because V8 flattens an
// appended string for every search: one long tool result froze the server. Only
// the new chunk is searched; the unfinished tail is kept in pieces and joined
// once, when its line ends.
export class LineReader {
  private pieces: string[] = [];

  /** The part of a line that arrived so far, for a process that takes over. */
  partial(): string { return this.pieces.join(""); }

  /** Takes over another reader's unfinished line. */
  adopt(text: string): void { if (text) this.pieces.push(text); }

  /** The whole lines of `chunk`, in order, stopping when `running` says no. A
   * line the caller abandons mid-way, or one whose handler threw, is dropped and
   * the lines after it are kept for the next chunk, as the buffer this replaces
   * kept them. */
  *lines(chunk: string, running: () => boolean = () => true): Generator<string> {
    let start = 0;
    let end: number;
    try {
      while (running() && (end = chunk.indexOf("\n", start)) !== -1) {
        const line = this.pieces.length ? this.pieces.join("") + chunk.slice(start, end) : chunk.slice(start, end);
        this.pieces = [];
        start = end + 1;
        if (!line.trim()) continue;
        yield line;
      }
    } finally {
      // No line ended in this chunk: the pieces before it are still this line's.
      this.pieces = start < chunk.length ? [...this.pieces, chunk.slice(start)] : [];
    }
  }
}