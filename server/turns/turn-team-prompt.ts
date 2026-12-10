// The team ("coordination") and skill-authoring ("learn") sections of a
// direct turn (server/turns/start-turn-computer-mount.ts).
//
// D-20261210-015: both sit in the stable half of the prompt. A teammate's
// turn one hop away (peerHop) used to get neither, so the stable half came
// and went with every teammate turn of a conversation: Claude Code was
// relaunched for the teammate's turn and again for the person's next one,
// and each relaunch re-wrote the whole conversation into the provider's
// cache (measured: 13 of 15 person turns after a teammate turn). A teammate
// turn now gets the words the person's turns of the conversation get. What
// it may do is unchanged: the server refuses a second hop and a skill write
// without this turn's own grant, whatever the prompt says.

export interface TeamPromptTurn {
  /** the agents server is mounted for this turn */
  agents: boolean;
  /** the bot is a Primary Bot (Chief of Staff) */
  chief: boolean;
  /** reachable teammates */
  peers: number;
  boundedCoordination: boolean;
  /** a teammate's turn one hop away */
  peerHop: boolean;
  /** a routine, webhook or other automation started the turn */
  automation: boolean;
  /** this turn may author skills */
  skillAuthoring: boolean;
  /** the conversation offers skill authoring (the person's turns may) */
  skillAuthoringOffered: boolean;
}

export interface TeamPromptText {
  chief: (canDelegate: boolean, bounded: boolean) => string;
  roster: (bounded: boolean) => string;
  learn: string;
}

export function turnTeamPrompts(turn: TeamPromptTurn, text: TeamPromptText): { coordination: string; learn: string } {
  // the person's turns of the conversation are bounded; a hop is only
  // unbounded because it is one
  const bounded = turn.boundedCoordination || (turn.peerHop && !turn.automation);
  const coordination = turn.chief
    ? text.chief(turn.agents, bounded)
    : turn.agents && turn.peers > 0 ? text.roster(bounded) : "";
  const learn = turn.skillAuthoring || (turn.peerHop && turn.skillAuthoringOffered) ? text.learn : "";
  return { coordination, learn };
}
