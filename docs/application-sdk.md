# Application SDK

An application outside Sagax can act for a person, within the limits that
person chose: one of their teams (the space) and the actions. The person can
end it at any time. The client is `shared/sagax-sdk.ts`; it needs only `fetch`.
It is not published as a package.

## Authorize an application

As the signed-in person:

```http
POST /api/me/applications
{ "name": "Nimbus", "space": "Support", "actions": ["agents.read", "agents.send"] }
```

The answer is `{ "token", "session" }`. The token is shown this one time: only
its hash is stored. No administrator is needed.

| Action | What it opens |
|---|---|
| `agents.read` | the agents of the space, their profile, and the person's conversations with them (never a confidential one) |
| `agents.send` | send a prompt to an agent of the space and wait for its answer |

Without `agents.read`, an application writes only in conversations it opens,
and waits only on prompts it sent (with their `handle`).

## Use it

```ts
import { createSagaxClient } from "./sagax-sdk.ts";

const sagax = createSagaxClient({ url: "https://sagax.example.com", token });
const [agent] = await sagax.listAgents();
const sent = await sagax.sendPrompt(agent.id, "Summarize the queue", { mode: "async" });
const turn = await sagax.awaitTurn(agent.id, { handle: sent.handle });
```

Each method is one agent tool ([agent-api.md](agent-api.md)) with that tool's
arguments and answer, over `POST /api/app/agents/{tool}`. Tools offered:
`list_agents`, `get_agent`, `read_latest_page`, `read_transcript_page`,
`send_prompt`, `await_turn`.

What an application sends is its own word, not the person's. The agent is told
which application wrote, the conversation shows its name, and each action the
message asks for (a file, a command, a routine, a setting, a message to
someone, the answer to a card) is a card the person answers in the app,
whatever the agent's approval level. A saved secret is not used in such a turn.
Always allow on such a card is kept for that application and that exact request.
One exception, which the person chooses rule by rule: a rule of theirs with
"Also for requests by email, by text or from an authorized application" turned
on answers the same request from an application with no card, as it does in
their own turn. It is off on every rule until they turn it on, and a Refuse or
Ask first rule still comes first.
`await_turn` says `waiting_for_approval` while a card is open. An agent whose
engine cannot ask before each action refuses the prompt (`not_sent`).

## Limits and refusals

A refusal throws a `SagaxError` with `status` and `code`.

| Code | Status | Why |
|---|---|---|
| `unknown_agent` | 404 | the agent is in another space, is not the person's, or does not exist |
| `application_scope` | 403 | the action was not given, or the route is not one for applications |
| `session_revoked`, `session_expired`, `session_unknown` | 401 | the person ended it, it expired, or the credential is wrong |

- The space is checked on every call. An agent that joins the team is in
  reach, one that leaves it is not. On an organization server the space
  follows the team when it is renamed; on a personal server a renamed team is
  another space, and the application is authorized again.
- The credential ends like a paired device's: 30 days without use, 180 days
  at most, or with its person's account.

## End it

The application is listed with the person's sessions (`GET /api/me/sessions`,
its `application` field names the space and the actions), and
`DELETE /api/me/sessions/{id}` ends it at once. In the app it has its own
row in Settings > Permissions > Devices, with its team and actions, and Sign
out in the row's menu ends it. A server administrator also sees it, worded the
same way, in the iPad's pairing card and in `sagax sessions`; neither counts
it as a paired device.
