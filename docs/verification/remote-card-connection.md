# Remote session card: the Connexion row

The card's facts gain a Connexion row: a green dot and « Direct, 12 ms » when
the tunnel path is direct, an amber dot and « Relayé, 40 ms » when the pong
came through a DERP relay, or « Non mesurée » with a Mesurer button. The
measurement is one bounded `tailcat ping` (a few seconds, never continuous):
it runs once when live control opens and once per press of the button
(`POST /api/bots/:bot/remote-sessions/:id/latency`). The path and the round
trip stay on the row; the relay's name and the peer's address never cross.

The captures come from the isolated gallery (`remote-chat-cards.html`, the
real card and tokens), headless, light and dark, French:

```sh
node scripts/capture/remote-card-connection.mjs
```

![Direct, 12 ms, light skin](../screenshots/remote-card-connection/connection-direct-light.png)
![Relayed, 40 ms, light skin](../screenshots/remote-card-connection/connection-relay-light.png)
![Not measured with the measure button, light skin](../screenshots/remote-card-connection/connection-unmeasured-light.png)
![Direct, 12 ms, dark skin](../screenshots/remote-card-connection/connection-direct-dark.png)
![Relayed, 40 ms, dark skin](../screenshots/remote-card-connection/connection-relay-dark.png)
![Not measured with the measure button, dark skin](../screenshots/remote-card-connection/connection-unmeasured-dark.png)

Server side: `server/remote-support/remote-session-latency.ts` parses the
pong lines and answers the two bounded pings (reachable, latency) in the
tunnel's queue; the row, the route and the tests follow it.