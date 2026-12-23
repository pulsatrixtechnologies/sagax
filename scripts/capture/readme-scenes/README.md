# README scenes

From the repository root, with the project dependencies installed, Chrome
and FontTools with WOFF2 support (`pip install 'fonttools[woff]'`) on PATH, run

```sh
bash scripts/capture/readme-scenes/generate.sh
pnpm check:readme
```

Keep ports 5233 and 5236 available. The verification server starts looking
for a port at 8960. Each theme uses a fresh demo fixture in headless Chrome.
The script copies the twelve animated SVGs to `docs/readme/` after both runs.
The static iPhone captures are separate.

Compare the app and SVG pairs in `proof/` under the printed temporary directory
before committing. The point overlay uses the gallery's mock mail window.
The animations crossfade measured states and use still portraits of the bots.
