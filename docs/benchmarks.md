# Benchmarks: local models on one machine

Example results, not a guarantee: how fast models served on one laptop answer,
next to a cloud model, measured by the maintainer of this project between
November 23 and December 3, 2026. They show what a bot on a
[local model](local-models.md) can expect on similar hardware. Sagax's own
time around a turn is not part of these figures.

Back to the [README](../README.md#how-fast-is-a-local-model).

## The machine and the method

- **Machine**: 14-inch MacBook Pro, Apple M3 Max (16-core CPU, 40-core GPU),
  128 GB of unified memory, macOS 27, High Power mode. Nothing here was
  measured on another machine.
- **Model server**: [Splash](https://github.com/incoai/splash) 1.7.2 to
  1.7.4, OpenAI and Anthropic API formats, on the same machine.
- **Method**: the
  [inference-optimisation-skill](https://github.com/sybil-solutions/inference-optimisation-skill)
  harness (MIT): ceilings computed first, one change at a time, a control run
  between changes, medians reported.
- **How sure**: other work ran on the machine during the runs, and two
  identical control runs differed by up to 25 %. Read the numbers as orders
  of magnitude.
- **Words**: a token is a piece of a word (100 tokens are about 75 words);
  tok/s is tokens per second; "first token" is the wait before the first
  word.

## Against a cloud model

Same client (Claude Code), same six prompts asking for about 400 words, first
one at a time, then four at once.

| | 1 agent: writing speed | 1 agent: first token | 1 agent: full answer | 4 agents: speed each | 4 agents: full answer |
|---|---:|---:|---:|---:|---:|
| Claude Opus 5.5, in the cloud (2 runs) | 102.5 to 107.6 tok/s | 1.2 to 1.6 s | 12.7 to 12.8 s | 105 to 111 tok/s | 12.6 s |
| Qwen 3.6 35B, local | **104.9 tok/s** | 2.5 s | **10.1 s** | 43 tok/s | 20.1 s |
| Qwen Flash Next, local | 50.2 tok/s | 5.4 s | 23.2 s | 22.7 tok/s | 36.1 s |

- For one agent, the local Qwen 3.6 35B writes as fast as the cloud model and
  gives shorter answers, so it finishes first.
- With more than two or three agents at once, each local agent gets slower:
  they share one GPU, while the cloud gives each agent its own servers.
- Qwen Flash Next reads about 5.4 GB of memory per token, which caps it near
  60 to 70 tok/s on this machine whatever the settings.

## Sixteen agents at once

Sixteen agents, four turns each, as in real work: a shared system prompt of
12,000 tokens, tool outputs of 800 tokens and 2 to 6 s of tool time between
turns, on Qwen 3.6 35B.

| | Result |
|---|---:|
| Writing speed of each agent, median | 48.6 tok/s (nine in ten above 32.7) |
| Answers written at 30 tok/s or more | 95 % |
| All agents together | 141 tok/s |
| Wait before the first token, median | 34 s |
| Time for all sixteen | 181 s |
| Errors | 0 |

## Each model on its own

| | Writes, 1 agent | Writes, 8 agents at once | Reads a prompt |
|---|---:|---:|---:|
| Qwen 3.6 35B | 150 to 220 tok/s | about 40 tok/s each | 1,000 to 1,800 tok/s |
| Inkling V2 Mini | 78 to 95 tok/s | not measured | 650 to 850 tok/s |
| Qwen Flash Next | 60 to 90 tok/s | not measured | 470 to 620 tok/s |

- Every model accepts a window of 262,144 tokens. Three codes hidden in a
  text of about 86,000 tokens were all found by Qwen 3.6 35B and Qwen Flash
  Next; at about 197,000 tokens, by Qwen 3.6 35B in one run (1,281 s to read).
  A 500,000-token window stretched with YaRN failed.
- A small correctness check (8 Python tasks with hidden tests, 4 reasoning
  questions) passed in full on all three models. It is a smoke test, not a
  quality score; no quality comparison with a cloud model was run.
- In a real Claude Code session that fixes three bugs in a small Python
  project, Inkling V2 Mini and Qwen 3.6 35B both succeeded 3 times out of 3.

## Pictures and voice

| | Result |
|---|---:|
| A 1024x1024 picture (Qwen-Image 2.1, 4 steps) | 66 to 83 s, median 78.6 s |
| Memory at the peak for a picture | about 10 to 11 GB |
| Voice: first sound of a spoken sentence (Qwen3-TTS) | 0.72 s |
| Voice: 7.4 s of speech made in | 6.3 s, faster than real time |

## Limits

- **One GPU is shared.** More agents at once means each one is slower, and
  text models slow down while a picture is being made.
- **A model that was asleep takes a few seconds to answer**: about 8 s for
  Qwen 3.6 35B, 9 s for Inkling V2 Mini, 80 s for Qwen Flash Next.
- **Heat.** A laptop slows itself down when hot.
- **One machine.** Other chips, memory sizes and servers give other numbers.

## Run the measurements yourself

The harness works with any OpenAI-format server (Splash, vLLM, SGLang,
llama.cpp, MLX-LM, LM Studio, Ollama). It uses the Python standard library
only.

```sh
git clone https://github.com/sybil-solutions/inference-optimisation-skill
cd inference-optimisation-skill/skills/inference-optimisation/scripts
mkdir -p configs
cat > configs/my-server.json <<'EOF'
{
  "name": "my-server",
  "base_url": "http://127.0.0.1:8000",
  "model": "<the served model name>",
  "concurrency": 4,
  "prefill_lengths": [4096, 32768],
  "temperature": 0.6
}
EOF
python3 bench.py run configs/my-server.json --reps 6   # startup, first token, decode for 1 and N agents, prefill
python3 bench.py run configs/my-server.json --long 86000   # hidden codes in a long text
python3 bench.py show                                  # the ledger of every run
```

To compare with a cloud model through the same client, run the same prompts
with `claude -p --output-format stream-json` and time the first token and the
end of each answer, once one at a time and once four at once. Run the
measurements when nothing else uses the machine, and repeat a control run
between changes.
