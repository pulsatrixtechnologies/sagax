# The approval card of a request that came by email, and a rule's setting for outside requests

The real app (`#10459`, `#10460`): the built UI served by a throwaway server with a played engine, headless Chrome,
invented bot and words. Taken by `scripts/capture/email-always-allow.ts`, which fails on a label that is cut or out of
the window. Each at 390 and 1440 px, light (`daylight`) and dark (`midnight`), French and English.

- `card-<lang>-<skin>-<width>.png`: the card in the person's conversation, with its three ways to allow: once, always
  this request, always this tool by email.
- `rules-<lang>-<skin>-<width>.png`: Settings > Permissions > Never ask. Two rules kept in the app: on one the person
  turned on "Also for requests by email or text", the other is as every rule starts, off.
