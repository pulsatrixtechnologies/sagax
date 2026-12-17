# Server lookup line

The connect form asks the desktop what the typed address means, and shows the
answer on the one line under the address field (mockup A, D-20261215-025):
nothing while the field is empty, a turning wheel while the desktop answers, a
check with the found server's name and release, a danger line when nobody
answers, and a danger line with the refusal when the address itself is wrong.
The fields, the help text and the Connect button do not move for any of it.

`src/components/ServerLookupLine.tsx` draws the line and
`src/lib/server-address-lookup.ts` holds its state; the captures below are the
real card of `src/gallery/server-lookup-line.tsx`, in French, in the dark and
the light skin, with a stubbed desktop, so no server is contacted and no
window opens.

## Repeatable capture

```sh
node scripts/capture/server-lookup-line.mjs
```

The script starts the gallery headlessly on a loopback port, types an address
for each state, past the debounce, and shoots the card. `--lang` picks the
interface language; `--out` and `--port` override the folder and the port.

## The card, one state per pair

| Searching | Found |
| --- | --- |
| ![Searching in the dark skin](../screenshots/server-lookup-line/searching-dark.png) | ![Found in the dark skin](../screenshots/server-lookup-line/found-dark.png) |
| ![Searching in the light skin](../screenshots/server-lookup-line/searching-light.png) | ![Found in the light skin](../screenshots/server-lookup-line/found-light.png) |

| Not found | Address to correct |
| --- | --- |
| ![Not found in the dark skin](../screenshots/server-lookup-line/notFound-dark.png) | ![Refused address in the dark skin](../screenshots/server-lookup-line/invalid-dark.png) |
| ![Not found in the light skin](../screenshots/server-lookup-line/notFound-light.png) | ![Refused address in the light skin](../screenshots/server-lookup-line/invalid-light.png) |

## The mockups the line was chosen from

The card as it stands, and the same card with an address typed:

| As it stands | With an address typed |
| --- | --- |
| ![Current card, dark skin](../screenshots/server-lookup-line/mockup/mockup-current-dark.png) | ![Current card with an address, dark skin](../screenshots/server-lookup-line/mockup/mockup-current-typed-dark.png) |
| ![Current card, light skin](../screenshots/server-lookup-line/mockup/mockup-current-light.png) | ![Current card with an address, light skin](../screenshots/server-lookup-line/mockup/mockup-current-typed-light.png) |

Mockup A, the one D-20261215-025 chose, in its four states:

| Loading | Success |
| --- | --- |
| ![Mockup A loading, dark skin](../screenshots/server-lookup-line/mockup/mockup-a-loading-dark.png) | ![Mockup A success, dark skin](../screenshots/server-lookup-line/mockup/mockup-a-success-dark.png) |
| ![Mockup A loading, light skin](../screenshots/server-lookup-line/mockup/mockup-a-loading-light.png) | ![Mockup A success, light skin](../screenshots/server-lookup-line/mockup/mockup-a-success-light.png) |

| Error | Invalid address |
| --- | --- |
| ![Mockup A error, dark skin](../screenshots/server-lookup-line/mockup/mockup-a-error-dark.png) | ![Mockup A invalid address, dark skin](../screenshots/server-lookup-line/mockup/mockup-a-invalid-dark.png) |
| ![Mockup A error, light skin](../screenshots/server-lookup-line/mockup/mockup-a-error-light.png) | ![Mockup A invalid address, light skin](../screenshots/server-lookup-line/mockup/mockup-a-invalid-light.png) |

## Checks

```sh
pnpm exec vitest run src/components/ServerLookupLine.test.ts \
  src/lib/server-address-lookup.test.ts src/components/ConnectServerWizard.test.ts
```

`src/components/ServerLookupLine.test.ts` covers the four states, the refusal
codes the locale packs carry against a code they do not, and the found name
traveling as a placeholder so every language keeps its own order. Because the
stubbed desktop answers, the captures qualify the card and its line, not a live
server's answer or a native desktop window.