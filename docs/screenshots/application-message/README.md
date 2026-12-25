# An application's message in the chat

An application the person authorized writes in the person's own conversation
with a bot. Before, with threads off, its message was not drawn and the bot's
answer stood alone. After, the "Asked by" line names the application; a click
opens what it asked. The bot's answer stays a reply.

Headless captures of `src/gallery/ask-line.html?side=application`, in the dark
(`&skin=pulsatrix`) and light (`&skin=pulsatrix-light`) skins, in English:

| | Before (`&before=1`) | After |
|---|---|---|
| 1440, light | `before-1440-light.png` | `after-1440-light.png` |
| 1440, dark | `before-1440-dark.png` | `after-1440-dark.png` |
| 390, light | `before-390-light.png` | `after-390-light.png` |
| 390, dark | `before-390-dark.png` | `after-390-dark.png` |

`after-fr-390-light.png` is French at 390. `open-1440-light.png` and
`open-390-light.png` show the request once the name is clicked.
