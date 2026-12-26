# Settled approval card: mask words (#10714)

`scripts/capture/approval-card-states.mjs --only secret-done`, 390 and 1440 px,
light and dark, French and English, everything folded open.

- `before-*`: the quoted command under "Always allowed" and the saved rule's
  description still showed the stored English «redacted 33 chars» in a French app.
- `after-*`: both read «33 caractères masqués» through `localizedMasked`; the
  raw arguments block keeps the stored form.