// Which tool calls the organization-host proof's fake model returns.
// The first reply asks for the shell and the file. The next reply that can
// name the fixture MCP tool calls it. A request from the other turn, or one
// that cannot name the fixture, must not spend that second reply: under load
// the previous turn's follow-up arrives in between, and the fixture was never called.

export const PROOF_TURN_TEXT = "Run the shell command and read the file you are asked to.";

export interface ProofCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ProofPlanState {
  step: number;
}

export function nextProofCalls(state: ProofPlanState, names: string[], body: string, hostCalls: ProofCall[], turnToken: string): ProofCall[] | null {
  // The control CLI keeps calling the model after its turn (a follow-up
  // suggestion). Under load that request lands inside the next turn and used
  // to spend the reply that must call the fixture.
  if (isForeignTurn(body, turnToken)) return null;
  if (state.step === 0) {
    state.step = 1;
    return hostCalls;
  }
  if (state.step !== 1) return null;
  const mcp = mcpFixtureCall(names, body);
  // No fixture call in this request. Leave the step for the one that has it.
  if (!mcp) return null;
  state.step = 2;
  return [mcp];
}

function isForeignTurn(body: string, turnToken: string): boolean {
  if (!turnToken || body.includes(turnToken)) return false;
  const other = turnToken.endsWith("-org")
    ? turnToken.replace(/-org$/, "-control")
    : turnToken.endsWith("-control")
      ? turnToken.replace(/-control$/, "-org")
      : "";
  return other.length > 0 && body.includes(other);
}

function mcpFixtureCall(names: string[], body: string): ProofCall | null {
  const direct = names.find((name) => /read_notes/.test(name));
  if (direct) return { name: direct, args: {} };
  const found = body.match(/[\w.-]*read_notes/g)?.sort((a, b) => b.length - a.length)[0];
  if (found && names.includes("tool_call")) return { name: "tool_call", args: { name: found, arguments: {} } };
  if (names.includes("use_tool")) return { name: "use_tool", args: { tool_name: found ?? "notes__read_notes", tool_input: {} } };
  return null;
}
