# Sagax overview

How Sagax works, where it runs, which engines and models it uses, how to run
it on a local model, what stays on your computer, and answers to common
questions. For a first look, start with the [README](../README.md); for every
screen, the [feature tour](features.md).

- [How it works](#how-it-works)
- [Platforms](#platforms)
- [Engines and models](#engines-and-models)
- [Local models](#local-models)
- [Privacy and security](#privacy-and-security)
- [FAQ](#faq)

## How it works

Sagax is a chat client and a server; the desktop app runs both on your
computer. When you write to a bot, the server starts a turn on that bot's
engine, shows what the engine does, and holds any action that needs you until
you answer its card.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="media/how-it-works-light.svg">
    <img src="media/how-it-works.svg" alt="You write a message to the Sagax server, or a routine starts a turn on a schedule or an event; the server gives the turn to the agent engine, a vendor agent or a model, which uses its tools (commands, files, web, connectors) where the bot works: a cloud computer hosted on Azure, a remote computer added through Sagax Remote Access, or this computer, any computer where Sagax is installed. An action above the approval level goes to an approval card that you answer with Deny, Always allow or Allow once, and the server sends you the working line and the reply." width="820">
  </picture>
</p>

<sub>Animated drawing, not a measurement: the dots show the order of the steps, not their timing.</sub>

1. **A bot is a folder and an engine.** The folder holds the bot's
   personality, rules, skills and memory. The engine is the vendor's own
   agent, signed in with your account, or a model endpoint.
2. **A message starts a turn.** The server sends your message to the engine
   with the bot's instructions and tools, and streams the working line and
   the reply into the bot's one conversation.
3. **Tools do the work.** The engine runs commands and edits files where the
   bot works (a cloud computer on Azure, a remote computer added through
   Sagax Remote Access, or a computer where Sagax is installed), browses the
   web out of your sight, and calls the connectors you gave it.
4. **Approvals hold what matters.** Each bot has an approval level. An action
   above it becomes a card; Always allow saves a rule you can revoke in
   Settings. In an organization, the organization's Refuse and Ask first
   rules apply too.
5. **Routines start turns without you.** A schedule or an event starts a
   turn, and the result arrives in the bot's conversation.
6. **Your data stays where the server runs.** For solo use that is
   `~/.sagax` on your computer, encrypted at rest.

How each part of the code works is in [code/](code/).

## Platforms

The same bots and the same single conversation per bot are on every device.

| Platform | What it is | How to get it |
|---|---|---|
| macOS, Apple silicon and Intel | Desktop app with its own server | [Latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest), signed and notarized |
| Windows, x64 and arm64 | Desktop app with its own server | [Latest release](https://github.com/pulsatrixtechnologies/sagax/releases/latest), installer or portable zip |
| Web browser | The same app, served by a Sagax server; it can be added to a phone's home screen | [Phone web app](phone-web-app.md) |
| iPhone and iPad | Native app, paired with your computer or your server | TestFlight beta, on invitation: write to hello@pulsatrix.ca |
| Apple Watch | Part of the iPhone app: talk to a bot and answer its cards | With the iPhone app |
| In the car | Siri, calls and CarPlay, within Apple's CarPlay rules | [Sagax in the car](ios-carplay.md) |
| Ubuntu 24.04, x86_64 | Desktop app, in beta | [Ubuntu desktop](linux-desktop.md) |
| Android | Mobile app to read and answer from the phone | Built from source: [android/](../android/) |
| Server | For a server that stays on, or that several devices and people share | [One-line install with Docker](install.md), or from source |

Sagax is available in ten languages: English, French, German, Spanish,
Portuguese (Brazil), Japanese, Chinese (Simplified and Traditional), Hindi and
Ukrainian.

## Engines and models

Sagax works with the agent engines of the main AI vendors, with any
OpenAI-compatible endpoint and with models served on your own computer. You
bring your own account: a subscription, an API key or a local model.

| Kind | Examples | What you need |
|---|---|---|
| Agent engines | Claude Code, Codex, Grok, Gemini, Cursor, OpenCode | The subscription or account you already have; the engine signs in from the app |
| Any ACP agent | A command line agent that speaks the Agent Client Protocol | Its command, in [the engine settings](custom-engines.md) |
| API endpoints | Any server in the OpenAI API format | Its address, and a key if it asks for one |
| Local models | Splash, Ollama, LM Studio, llama.cpp | A local model server; see [local models](#local-models) |
| Voice | xAI, OpenAI and ElevenLabs voices, or a speech server on your own computer | The account or key of the voice provider you choose |

- A provider's model list comes live from your own account, so a new model
  needs no update of the app.
- One bot has one main model, and Auto still picks per task: a short
  question runs on a fast model, code and long reads keep the main one.
- When an account reaches its usage limit, the turn continues at once on a
  backup engine or account.
- Settings > Account shows the accounts your bots use, what is connected
  and what needs setup.

Details: [engines](custom-engines.md), [composer modes](model-modes.md),
[local models](local-models.md).

## Local models

Your bots can run on a model served by your own computer, through any local
server that speaks the OpenAI API format. Prompts and answers then stay on
your machine.

1. **Start a local model server.** For example
   [Splash](https://github.com/incoai/splash), an open-source engine by Inco
   AI for Apple silicon Macs (M3 or newer):

   ```sh
   brew install incoai/tap/splash
   splash serve --model unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M
   ```

   It is ready when it prints `Ready`, on `http://127.0.0.1:8000/v1`.
2. **Add it to Sagax.** Settings > Account > Add a provider > Another
   server: name `Splash`, address `http://127.0.0.1:8000/v1`, no key.
3. **Pick the model** in the chat bar's model menu, for a bot or for one
   conversation.

| Server | Usual address | Setup |
|---|---|---|
| [Splash](https://github.com/incoai/splash) | `http://127.0.0.1:8000/v1` | Add it (step 2) |
| [Ollama](https://ollama.com) | `http://127.0.0.1:11434/v1` | Found by itself |
| [LM Studio](https://lmstudio.ai) | `http://127.0.0.1:1234/v1` | Found by itself |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server` | `http://127.0.0.1:9337/v1` | Found by itself on port 9337 |

Any other OpenAI-format server works by its address. Which engines run a local
model, the organization server case and what an error means:
[local-models.md](local-models.md).

### How fast is a local model?

On the one machine measured, a local model wrote a 400-word answer about as
fast as a cloud model. These are example results on that machine: a 14-inch
MacBook Pro with an Apple M3 Max (40-core GPU) and 128 GB of unified memory,
serving models with Splash, next to a cloud model through the same client.
Read them as orders of magnitude.

| One agent, an answer of about 400 words | Writing speed | First token | Full answer |
|---|---:|---:|---:|
| Claude Opus 5.5, in the cloud | about 105 tok/s | 1.2 to 1.6 s | 12.7 s |
| Qwen 3.6 35B, local | about 105 tok/s | 2.5 s | **10.1 s** |
| Qwen Flash Next, local | about 50 tok/s | 5.4 s | 23.2 s |

- **Sixteen agents at once** on Qwen 3.6 35B: 48.6 tok/s each (median), 141
  tok/s in all, sixteen four-turn tasks done in 181 s, no error.
- **Pictures and voice**: a 1024x1024 picture in 66 to 83 s; the first sound
  of a spoken answer in 0.72 s.
- **Limits**: one GPU is shared, so each agent slows down past two or three
  at once; no quality comparison with a cloud model was run.

Method, every table, and how to run the same measurements on your machine:
[benchmarks.md](benchmarks.md).

## Privacy and security

For solo use, everything: bots, conversations, memory, files and keys stay in
`~/.sagax` on your computer, and Sagax sends no telemetry. A turn sends your
message to the AI provider you chose for that bot; with a local model, it
does not leave your machine.

- **No telemetry.** Sagax sends no analytics. A build check fails when a
  bundle names a blocked host.
- **Encrypted at rest.** Conversations, bot memory, attachments and event
  logs are sealed with a key per person; erasing a person makes their data
  unreadable, and search still works.
  ([content encryption](content-encryption.md))
- **Keys stay out of the model.** The app only learns whether a key is set,
  never its value. A vault key can be sent by Sagax itself, bound to its
  sites, without the model seeing it.
- **Sensitive fields masked.** Passwords, codes and card numbers are masked
  in everything the model sees, screenshots and page reads included.
- **You approve, nobody else.** Only a bot's owner can approve its actions,
  and nobody reads another person's private or confidential thread. The
  action log shows every allowed, asked, denied or failed action.
- **Sign-in in your browser,** where passkeys and password managers work.

In an organization, bots never run on the server itself: they work in the
speaker's isolated server environment or on the speaker's own computer
through the desktop app. What stays in your own environment is yours to set,
with no administrator in the way.

Report a vulnerability as described in [SECURITY.md](../SECURITY.md).

## FAQ

### Is Sagax free?

Sagax is source available, and free for personal use and for a nonprofit, a
school or a public body for its own use; commercial use needs a customer or
reseller agreement with Pulsatrix (terms in [LICENSING.md](../LICENSING.md)).
A turn runs on
your own AI subscription, your own API key, your organization's key or a
local model.

### Do I need an account to use Sagax?

No. For solo use the desktop app needs no Sagax account: it runs its own
server on your computer and keeps everything in `~/.sagax`. You sign in only
to the AI engine you choose, or to your organization's server if you join
one.

### Which AI models can a Sagax bot use?

A bot can use the models of Claude Code, Codex, Grok, Gemini, Cursor and
OpenCode, of any agent that speaks the Agent Client Protocol, of any
OpenAI-compatible endpoint, and of a local model server such as Ollama, LM
Studio, llama.cpp or Splash. The model list of a provider comes live from
your own account.

### Can Sagax work without sending my data to a cloud model?

Yes. With a local model server, prompts and answers stay on your machine,
and Sagax itself sends no telemetry. With a cloud engine, a turn's content
goes to that engine's provider, under your own account with it.

### What can a bot do without asking me?

Only what its approval level allows. An action above that level waits on a
card with Deny, Always allow and Allow once; Always allow saves a rule that
you can list and revoke in Settings. A trusted bot can be given full access.

### Can several people share the same bots?

Yes, with an organization server. A bot can be shared with people and
teams, each person's turns run with that person's own access and account,
and nobody reads another person's private or confidential thread. A solo app
that joins an organization later can bring chosen bots along, with their
conversations and memory.

### Does Sagax run on Linux?

The server runs on Linux with Docker or from source. A desktop app for Ubuntu
24.04 (x86_64) is in beta; see [Ubuntu desktop](linux-desktop.md).

### Is there a mobile app?

Yes. The iPhone and iPad app is a TestFlight beta on invitation, with an
Apple Watch app and support for the car. The web app can be added to a
phone's home screen, and an Android Mobile app is built from source in
[android/](../android/).

### How is Sagax different from a chat window on one AI model?

A Sagax bot is an agent with tools, not only a model that answers: it has a
computer, a memory, routines and connectors, it keeps working while you do
something else, and it asks before an action that matters. You can run many
bots, on different engines, and put them in a group.

### Where do I follow what is coming?

In [ROADMAP.md](../ROADMAP.md) for what is being built and planned, and in
the [release notes](releases/) for what shipped. The app shows a release's
notes before and after an update.
