export interface TranscriptPosition {
  key: string;
  start: number;
  end: number | null;
  following: boolean;
  top: number;
}

interface PositionHandle {
  capture(): TranscriptPosition;
  restore(position: TranscriptPosition): boolean;
}

const handles = new WeakMap<Element, PositionHandle>();

export function registerTranscriptPosition(element: Element, handle: PositionHandle): () => void {
  handles.set(element, handle);
  return () => { handles.delete(element); };
}

export function captureTranscriptPosition(element: Element | null): TranscriptPosition | undefined {
  return element ? handles.get(element)?.capture() : undefined;
}

export function restoreTranscriptPosition(element: Element | null, position: TranscriptPosition): boolean {
  return element ? handles.get(element)?.restore(position) ?? false : false;
}
