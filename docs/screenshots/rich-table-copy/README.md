# Rich table copy

The CSV and Markdown copy buttons on a message table now write an HTML table
(`text/html`) beside the plain text form (`text/plain`), so a rich
destination receives real rows and columns while a plain text field still gets
readable CSV or Markdown. The change is clipboard-only: the table renders the
same before and after.

Captures are headless (Playwright, Chrome channel) shots of the chat-tables
gallery in the dark and light skins:

- `before/before-dark.png`, `before/before-light.png`: the table on the base
  branch.
- `after/after-dark.png`, `after/after-light.png`: the same table with the
  change. The images are pixel-identical, which is the point: the copy keeps
  the screen untouched.