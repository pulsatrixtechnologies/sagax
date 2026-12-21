import { detectCallLanguage } from "./call-language-detection.ts";

interface InterpreterTurn {
  origin: "microphone" | "synthesis";
  text: string;
  correctedSource?: string;
  interrupted?: boolean;
}

type InterpreterRoute =
  | { status: "ready"; source: string; target: string }
  | { status: "ignored" | "needs-correction"; target?: never };

/** Resolve each utterance independently of the ordinary call's language lock. */
export function routeInterpreterTurn(
  pair: readonly [string, string],
  turn: InterpreterTurn,
): InterpreterRoute {
  if (turn.origin === "synthesis" || turn.interrupted) return { status: "ignored" };

  // Detection can return a default region. Keep the region selected by the pair.
  const detected = turn.correctedSource ?? detectCallLanguage(turn.text);
  const [first, second] = pair;
  const matches = (language: string) => turn.correctedSource !== undefined
    ? language === detected
    : language.split("-")[0] === detected?.split("-")[0];
  const fromFirst = matches(first);
  if (fromFirst === matches(second)) return { status: "needs-correction" };
  return fromFirst
    ? { status: "ready", source: first, target: second }
    : { status: "ready", source: second, target: first };
}
