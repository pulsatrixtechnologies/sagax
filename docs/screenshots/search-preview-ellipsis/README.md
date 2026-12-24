# Search preview: leading ellipsis (#10060)

The Grok Bot layout cuts a message preview before the matched word. Chromium draws that leading ellipsis flush with the first visible letter. WebKit (desktop Safari and the iPhone web view, same engine) drew it a gap away from the letter, or flush against it.

Headless captures of the preview row, light and dark, at 390 and 1440. `before-*` is the browser ellipsis. `after-*` paints the mark only while the start side overflows. A short start stays whole. The preview text is the message, so the wording does not change between French and English.

- `before-webkit-light-390.png`, `after-webkit-light-390.png`: the gap, then the mark sitting on the letter.
- `before-chrome-light-390.png`, `after-chrome-light-390.png`: Chromium stays flush.
- The same four names with `dark` and with `1440`.
