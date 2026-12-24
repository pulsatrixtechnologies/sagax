# Secret card on a phone paired before secure entry

Invented data only: a bot named Nova, a bot named Rivet, and a portal code.
The typed value is masked. These frames are the screen record of that card.

Cited captures in this folder (`docs/screenshots/ios-secret-card-older-pairing`):

## Named secret, iPhone

- `iphone-named-secret-before-light.png` and `iphone-named-secret-before-dark.png`: the phone was paired without the key, so the card says to pair again.
- `iphone-named-secret-entry-light.png` and `iphone-named-secret-entry-dark.png`: the same pairing, once the phone can complete it. The field is open and nothing else is asked.
- `iphone-named-secret-typed-light.png`: a value is typed and masked. Save is enabled.
- `iphone-named-secret-saved-light.png` and `iphone-named-secret-saved-dark.png`: saved on the computer. The value is not in the conversation.

## Named secret, iPad

The iPad frames show the conversation.

- `ipad-named-secret-before-light.png` and `ipad-named-secret-before-dark.png`
- `ipad-named-secret-entry-light.png` and `ipad-named-secret-entry-dark.png`
- `ipad-named-secret-typed-light.png`
- `ipad-named-secret-saved-light.png` and `ipad-named-secret-saved-dark.png`

## Provider key

- `iphone-provider-key-entry-light.png`
- `iphone-provider-key-saved-light.png` and `iphone-provider-key-saved-dark.png`

## Phone paired with a server

- `iphone-server-entry-light.png` and `iphone-server-entry-dark.png`: the card can be filled. The value goes to the server.
- `iphone-server-saved-light.png` and `iphone-server-saved-dark.png`: saved on the server.

## Two cases that still need a step

- `iphone-computer-not-ready-light.png` and `iphone-computer-not-ready-dark.png`: the computer has no key to offer. The card says to update Sagax on the computer.
- `iphone-needs-another-step-light.png` and `iphone-needs-another-step-dark.png`: the route in use cannot vouch for the key. The card says to connect once over Tailscale, or to scan a new code.

## Not in these frames

A server card that names no target asks to update the server, in English, French and Portuguese. That sentence was added after this screen record. `SecureEntryTests` covers an empty target and a missing target. No separate raw server log was kept with these frames.
