# Provider uses (#5947, part of #5742)

Settings > Providers in French, headless Chrome, with a demo computer that
announces a chat model (Demo Flash), an image model (Demo Image) and a voice
model (Demo Voice): gallery `src/gallery/settings-pages.html` with
`providers=1&computer=media`, `scripts/capture/settings-pages.mjs --lang fr
--sections providers`.

- `providers-computer-before-{dark,light}.png`: main, the line says the models only.
- `providers-computer-after-{dark,light}.png`: the line also says what the
  computer offers, « Images · Voix · Écoute ».
