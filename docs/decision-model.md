# Decision model

Sagax can use a fast decision model to pick things for your bots. It
answers in a few hundred milliseconds for a fraction of a cent. It never does
the work: the chosen bot still runs its own turn on its own engine. The first
supported model is TypeSafe's [Jev](https://typesafe.ai).

Everything is in **Settings → Decision model**: one master switch, the Jev key
with **Save** and **Test**, and one switch per job it can do.

## What it decides today

**Who answers in rooms.** A room whose responder is set to **Auto (Jev)** asks
Jev who should answer each message that @mentions nobody. The question offers
the room's active bots, each described by name, title and description, plus
"several members". The state it reads is the room's name, its people, the last
room lines (the same window room turns use, clipped in size) and the new
message.

- If one bot comes back with a probability of at least 0.6, only that bot
  answers.
- If "several members" comes back at 0.6 or above, every member answers.
- Anything less sure goes to the room's fallback: the lead it had before it
  became Auto, or else its first member. That is what a lead-mode room does
  today.

@mentions, `@everyone`, team goals and the other responder modes never ask
Jev. The message is appended and the send returns straight away; the answer
is awaited only when the room's turn starts, within 1.5 seconds.

A reply whose speaker Jev picked shows a small line under it: *Picked by
Jev · 94%*.

New rooms start on Auto while the decider and its room job are on. Existing
rooms keep their mode. With Jev off, an Auto room shows a one-line hint and
answers like lead mode.

**What kind of request a bot on Auto received.** This job is **off by
default**. It stays off after an update, even when the decision model was
already on, and saving a key does not switch it on: nothing new is sent
until you switch on **Sort Auto mode's requests** yourself.

A bot whose model is **Auto** reads each request to choose the model that
fits it. With **Sort Auto mode's requests** on, the decision model says what
kind of request it is, in place of Auto's keyword list. The question offers seven kinds: vision,
long reading, coding, reasoning, automation, quick, general. The state it
reads is the request's words (attachment tags taken out, at most 8,000
characters) and the bot's title. Nothing else: no history, no file, no
instructions.

- An answer that comes back in time is followed as it is. There is no
  probability threshold.
- Anything else (see "It fails open") leaves the keywords in charge, exactly
  as before this job existed. The keyword list is still there.

Two kinds are facts, not a reading of the words, and are never asked: an
attached image is vision, and a very long text or large files are large
context. A model you picked yourself, a mode you chose (Fast, Expert, Heavy),
a message the bot's photo model answers, a continuation that keeps its model,
a spoken line on a live call and the preview of the next turn ask nothing
either. A big or risky request that Auto hands to Heavy asks nothing: its
kind would not be used.

The answer is awaited before the turn's model is picked, within 1.5 seconds,
for a person's own message, for work a bot hands to another bot, for a
routine run, and for a room member's goal or handed-out work. When the
decision model read the kind, the activity line that explains Auto's choice
ends with: *The decision model read what kind of request this is.*

Once it is on, each request to a bot on Auto sends its words (at most 8,000
characters) and the bot's title to the decision model, and the turn's start
can wait up to 1.5 seconds for the answer.

Cloud Pro's included decisions cover room routing only for now: this job runs
with a Jev key of your own. With the included decisions only, its switch is
not shown; it comes back, with the choice you made, as soon as a key of your
own is saved.

The switch is under Details in the Fast decisions card, on the desktop and
the web (Settings → Account → Advanced) and on the iPad (Settings → Decision
model).

Browser clicks, tool selection and where work runs are listed as "Coming
soon" and have no switch yet.

## A local decision model as the source

Jev is the source of the decisions unless you pick another one. When a local
model server announces a decision model, **Details** gains a **Source** row:
its menu offers **Jev** and each announced model by its announced name (for
example `clef-flash`), with the name of the server that announces it. With
none announced the row is not there and the card is as before.

- **What counts as announced.** A local model server lists the model in
  `/v1/models` with `systemone` in its `capabilities`, and answers
  `POST <api>/systemone` with the request and the answer of Jev's API
  (`docs/local-models.md`). Sagax sends the same request it sends Jev, naming
  the announced model, and checks the answer with the same validator.
- **Which servers count.** The decision model is a setting of the whole
  installation, so the sources are the installation's own: the model servers
  declared on it, and on a solo installation the local model servers of this
  computer and of any computer another person shares with the owner. On an
  organization server only the organization's own model
  servers count, and only once the administrator gives the organization's
  means to its members, as for its images and voice. A member's computer or a
  member's own model server is never a source for the whole organization.
- **One row per server.** A server that Sagax reaches by two ways (its own
  probe and a paired computer's link) is one row. Two servers that announce
  the same model name are two rows, each under its server's name, and the one
  you pick is the only one asked.
- **Two computers of yours.** Two computers of one person that publish the
  same server share one identity. That is the usual case with two computers:
  they are one row, and one answers for the other without a gesture. A
  computer of someone else never does. The identity is derived from the
  person and the server's id in their settings; for a server offered by
  default that id carries its default port number.
- **Not a chat model.** A model that announces only `systemone` is a decision
  model: it is not in the list of chat models.
- **No key.** A local source needs no key of yours: the key field, **Clear**
  and the typesafe.ai link give way to a **Test** beside the menu, which makes
  the same tiny call against that model. A server that takes a key gets the
  one saved with that server.
- **Nothing switches by itself.** A local model that appears is offered, never
  chosen for you. Picking a source changes no switch: the master switch and
  each job stay as they are, and **Sort Auto mode's requests** stays off until
  you switch it on, whatever the source.
- **When the chosen model is gone.** If its server no longer announces it
  (even when another server announces a model of the same name), does not
  answer within the budget or sends an answer that does not check out, nothing
  else is asked: the usual rule decides, and Jev is never asked in its place.
  The card's state line says the model is no longer announced, and the menu
  keeps it by name so you can wait for it or go back to **Jev**.

The budget is the same 1.5 seconds, and the log names `local` as the provider.

## It fails open

The decision model never blocks or delays a turn beyond its short budget.
With no key, the switch off, the job off, a timeout, a network error, an HTTP
error (401, 429, 529, 5xx), or an answer that does not check out (a choice
that was not offered, a probability that is not a number), the room does
exactly what it would have done without it. Every answer is validated before
it is used.

The same holds for Auto mode's requests: on any of these, the keywords decide
what kind of request it is, exactly as they did before.

## What is logged

Each call that reaches the model adds one row to
`~/.sagax/decider-log/YYYY-MM.ndjson` (mode 0600). This is separate
from the approvals log in `decisions/`.

```json
{"at":"…","seam":"roomRouting","provider":"jev","ok":true,"choice":"<bot id>","pTop":0.94,"margin":0.9,"latencyMs":341,"inputTokens":712,"stateHash":"3f1c…"}
```

A request sorted for Auto logs the same row with its own seam, and the kind
as its choice:

```json
{"at":"…","seam":"taskClass","provider":"jev","ok":true,"choice":"coding","pTop":0.88,"margin":0.7,"latencyMs":296,"inputTokens":143,"stateHash":"9a02…"}
```

A row never holds the message text, the request's words, the bot's title, the
bots' descriptions or the key; a
16-character hash of the state is enough to spot repeats. Failed calls record
the reason (`timeout`, `overloaded`, …) and the HTTP status. Month files are
kept for the approvals log's retention window (180 days by default).
The log stays on this machine: workspace backups leave it out.

## Where the key lives

- **Desktop app:** in the operating system's encrypted store
  (`credentials.bin`), like the other workspace keys. The server receives it
  as `SAGAX_JEV_API_KEY` at start-up; `config.json` keeps only an empty
  placeholder.
- **Server or browser use:** in the server's own `config.json` (mode 0600),
  under `decider.key`. `SAGAX_JEV_API_KEY` overrides it.

The key is write-only: `GET /api/config` reports only whether one is saved
and which switches are on. Engines never inherit it, and diagnostics exports
mask it. Saving a key makes one tiny test call; a key Jev rejects is not
saved. The **Test** button makes the same call on demand. A room decision
costs about $0.00003; the test call costs less.

## Turning it off

Switch off **Use Jev for fast decisions**, or clear the key. To keep Jev on but stop room routing, switch off **Who answers in
rooms**. To stop one room asking, set its responder to a lead, **Everyone
responds** or **Only when mentioned**. To keep Jev on but let the keywords
sort Auto mode's requests again, switch off **Sort Auto mode's requests**. To
stop one bot asking, pick a model for it instead of Auto.

## Configuration reference

```json
"decider": {
  "enabled": true,
  "provider": "jev",
  "source": { "id": "server:office", "model": "clef-flash" },
  "key": "",
  "baseUrl": "https://api.typesafe.ai",
  "jobs": { "roomRouting": true, "taskClass": false }
}
```

`provider` is `jev` (the default), `local` or `off`. `source` is read only
with `provider: "local"`: the provider of the provider list that announces
the model, and the model's announced name. For a computer's server it also
holds `endpoint`, that server's identity in Sagax, because every computer's
server has the same provider, `computer`. That identity is derived from the
person and the server's id in their settings, so two computers of one person
that publish the same server share it. `source` holds no address to call:
the address and the key come from the announced server each time a decision
is made. For a server offered by default, the id the identity is derived
from carries that server's default port number.

`roomRouting` left out of `jobs` is on. `taskClass` left out is off: it is on
only when stored as `true`. `baseUrl` points at a Jev-compatible server instead of TypeSafe's. It has no
Settings UI. It must be https, or http to this machine only. Requests go to
`{baseUrl}/v1/systemone` with model `jev-latest`.

## Measuring it

`server/decider/room-routing.eval.test.ts` replays 53 labelled room messages
(`server/decider/fixtures/room-routing.json`) against the live model. It is
skipped unless `SAGAX_JEV_LIVE_EVAL=1` is set with a key, and costs about
$0.002 per run.
