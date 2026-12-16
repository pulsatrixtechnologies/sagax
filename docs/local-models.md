# Local models

Run your bots on a model served by your own computer. Sagax talks to any
local server that speaks the OpenAI API format (`/v1/models` and
`/v1/chat/completions`); your prompts and answers then stay on your machine.

Back to the [README](../README.md#can-sagax-run-on-a-local-model). Speed figures
measured on one machine: [benchmarks](benchmarks.md).

## Step by step

1. **Start a local model server** on the computer where Sagax runs. The
   examples use [Splash](https://github.com/incoai/splash), an open-source
   engine by Inco AI for Apple silicon Macs (M3 or newer, macOS 26.4 or
   later). Splash's own example:

   ```sh
   brew install incoai/tap/splash
   splash serve --model unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M
   ```

   The first run downloads the model. The server is ready when it prints
   `Ready`, on `http://127.0.0.1:8000/v1`.
2. **Add it to Sagax.** Settings > Account > Add a provider > **Another
   server**. Give it a name (`Splash`), its address
   (`http://127.0.0.1:8000/v1`) and no key; a key is only for a server that
   asks for one.
3. **Pick the model.** The server is a provider of its own in the chat bar's
   model menu, under the name you gave it, with the models its `/v1/models`
   list returns. Choose one for a bot or for one conversation.

Some servers need no step 2: on their usual address (table below), Sagax
finds them by itself and lists their models under **Local** in the model menu.

## Servers

| Server | Start it | Usual address | Found by itself |
|---|---|---|---|
| [Splash](https://github.com/incoai/splash) | `splash serve --model <owner/repo:variant>` | `http://127.0.0.1:8000/v1` | add it (step 2) |
| [Ollama](https://ollama.com) | `ollama serve`, then `ollama pull <model>` | `http://127.0.0.1:11434/v1` | yes |
| [LM Studio](https://lmstudio.ai) | Developer tab, Start server | `http://127.0.0.1:1234/v1` | yes |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | `llama-server -m <model.gguf> --port 9337` | `http://127.0.0.1:9337/v1` | yes, on port 9337 |
| [EXO](https://github.com/exo-explore/exo) | its own start command | `http://127.0.0.1:52415/v1` | yes |
| Unsloth Studio | its own start command | `http://127.0.0.1:8888/v1` | yes |

Any other OpenAI-format server (vLLM, SGLang, oMLX, MLX-LM, TabbyAPI and
others) works by its address, at step 2. A server on another machine of your
network too: give its address instead of `127.0.0.1`.

## Which engines run a local model

- pi, Codex, Grok CLI, Kimi, Qwen, Droid, Hermes and OpenCode take an
  OpenAI-format address and run any local model.
- Claude Code runs a local model when the server also answers the Anthropic
  Messages API (`/v1/messages`), as Splash, Ollama, LM Studio and
  llama-server do.
- The model menu leaves out a local model the bot's engine cannot run.

## On an organization server

The organization server cannot reach `127.0.0.1` on your computer, so your
desktop app does it: Settings > Account > Add a provider > **This
computer**. The desktop checks the usual local addresses, and you add any
other one under **Loopback servers** (`http://127.0.0.1` or
`http://localhost`, a path ending in `/v1`). A key you add there is kept
encrypted on this computer only, never sent to the server and never given to
the model.

- Your own bots may use these models while the desktop app is connected; the
  server never calls those addresses itself.
- Other people of the organization cannot use them until you turn on **Let
  other people in the organization use them**, and only you can change these
  switches.
- The same link carries pictures and speech when the local server offers
  them (`/images/generations`, `/audio/speech`, `/audio/transcriptions`).
- A server can also announce a **decision model**: a model listed in
  `/v1/models` with `systemone` in its `capabilities`, answered on
  `POST /v1/systemone` with the request and the answer of Jev's API. Sagax
  then offers it as the source of its fast decisions, on a solo installation
  for this computer's servers and those of a computer shared with the owner
  (`docs/decision-model.md`). A model that announces only `systemone` is not
  listed as a chat model. The same link
  carries `/systemone`.
- Two computers of yours that publish the same server share one identity,
  which is the usual case with two computers: one answers for the other
  without a gesture, never a computer of someone else. The identity is
  derived from the person and the server's id in their settings; for a
  server offered by default that id carries its default port number.

## When it does not answer

The chat says which case it is, in plain words:

- **Not answering**: the computer is offline or asleep, or its model server
  is stopped. Start the server and keep Sagax open on that computer.
- **Refused**: the server's API key is missing or wrong.
- **Not loaded**: load the model in the server, or pick another one.
- **Busy**: the server is working on another request; try again in a moment.
- **Too long**: the conversation no longer fits the model's context. Start a
  new topic.

More: [custom engines](custom-engines.md) (an OpenAI-format endpoint as an
engine of its own, in the settings file) and `docs/code/engines.md` (how the
model menu lists local models).
