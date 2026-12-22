# The reply's own Markdown download (#9849)

Headless captures (real Chrome, gallery `src/gallery/message-actions.html`,
`?state=hover&skin=pulsatrix`, dark, 760 x 620 at DPR 2): the bot reply's
"…" menu with its view section open, in English and in French. The only
change between the two states is the new entry.

`reply-menu-en-before.png` and `reply-menu-fr-before.png`: on the current
release the menu ends at "Show raw markdown" then "Report a bug".

`reply-menu-en-after.png` and `reply-menu-fr-after.png`: with the change,
"Download as .md" ("Télécharger en .md") sits between them and saves this
one reply as a Markdown file, its code blocks as they are written and
nothing from another exchange. Every other entry, in every layout, is
unchanged.

Taken with `node scripts/capture/reply-markdown-menu.mjs --out <dir> --port <port> --mode before|after`.

Cited captures in this folder (`docs/screenshots/reply-markdown-menu`):

- `reply-menu-en-before.png`
- `reply-menu-en-after.png`
- `reply-menu-fr-before.png`
- `reply-menu-fr-after.png`