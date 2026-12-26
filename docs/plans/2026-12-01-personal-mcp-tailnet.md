# A person's MCP servers on their own tailnet

**Status.** The [address rules](../../server/people/personal-mcp-path.ts)
cover personal tailnets and local connections. See [#6062](https://github.com/pulsatrixtechnologies/sagax/pull/6062),
[#6081](https://github.com/pulsatrixtechnologies/sagax/pull/6081) and
[#6095](https://github.com/pulsatrixtechnologies/sagax/pull/6095).
The gaps below describe the starting point.

Date: 2026-12-01. One PR per lot. Every lot stands on its own and keeps one
rule: the private network of a person serves that person's turns only.

Goal: a person connects their own Tailscale network, and their bots reach an
MCP server that lives inside it, at a tailnet address over `http://`, without
anything of theirs published on the Internet and without another person ever
seeing that network.

## What exists

- Personal MCP servers (Settings > My connections, `add_mcp_server`, the
  internal integrations route): one sealed file per person,
  `server/people/person-connections.ts`. A remote server mounts as
  `{ type, url, headers }`; a command runs in that person's server environment
  through `sagax-stdio` (`server/sandbox/sandbox-stdio-mcp.ts`), never on the host.
- The address rule today, in that same file: `urlError` accepts `https://`
  only (plus `http://` under the lab flag `SAGAX_PERSONAL_MCP_ALLOW_PRIVATE=1`),
  and `personalMcpHostRefusal` requires a public address
  (`isPublicDomainAddress`, `server/custom-domain.ts`). Checked at add
  (`server/index-leaves/addPersonalMcpServer.ts`), re-checked at every mount
  through `personalHostRefusalCached` (a Map keyed by url only, no person), and
  re-checked for redirects in `server/public-fetch.ts`.
- The mount decision itself is `personalMcpPrecheck` in
  `server/turns/turn-mounts.ts` (`{ mount: "remote", headers }`), shared by the
  turn (`mountPersonalMcp`) and the capabilities resolver, so the list and the
  turn cannot drift.
- The engine connects from the Sagax host. That is why a private address is
  refused today: it would reach the host's own neighbours.
- The person's tailnet already joins, per person and never on the host:
  `server/bots/bot-tailscale.ts` (an auth key or an OAuth client, sealed in
  `principals/<pid>/bot-tailscale.enc`, never read back),
  `server/bots/bot-tailscale-sandbox.ts` (userspace `tailscaled` inside that
  person's sandbox, with its outbound HTTP proxy at `localhost:1054` and its
  SOCKS5 at `localhost:1055`, both inside the sandbox) and
  `server/bots/bot-tailscale-control.ts` (ephemeral tagged keys, `tag:sagax`).
  Public state: `shared/bot-tailscale.ts` (phases, a device with its tailnet
  addresses). UI: Connections > Tailscale (`src/components/CompanionSection.tsx`).
- Nothing on the host uses those sandbox proxies yet: the tailnet today serves
  the person's own shell and commands inside their environment, not their MCP
  connections.
- Host to sandbox channels already exist and carry a per-person turn token:
  sandboxd signed HTTP, `exec`, and the duplex `stdioStream` and `tty` streams
  (`server/sandbox/user-sandbox-client.ts`).

## What is missing

1. One URL and host rule for the personal paths, answered **per person**: today
   the answer is the same for everyone on the server, and it knows only
   "public https".
2. A cheap reading of "this person's tailnet is connected now", taken from that
   person's own store, never from another's and never from a server-wide node,
   and never older than its bound: the store says what their own page last saw,
   not what the node is doing this minute.
3. A route for a call that starts on the host and ends inside that person's
   network: the host has no node on their tailnet, and their sandbox's proxy is
   not reachable from the host as it stands.
4. The same for their stdio commands that need the tailnet.
5. Status, once, in the existing My connections surface.

## The rule (one place, every lot)

| Destination | Scheme | Allowed when |
|---|---|---|
| public address (`isPublicDomainAddress`) | `https://` | today's rule, unchanged |
| tailnet: `100.64.0.0/10`, `fd7a:115c:a1e0::/48`, a `*.ts.net` name | `http://` or `https://` | save: this person's tailnet is connected, and this install can run their node (server environments). mount: that, **and** this launch has a path into that network (lot 2) |
| any other private, loopback, link-local or reserved address | either | only under the lab flag |
| a public address over `http://` | `http://` | refused: only the tailnet path already travels encrypted |

Two answers, one function: whether the person may **save** that address, and
whether a turn may **mount** it right now. The second is re-read per person,
with a short cache, and its cache key carries the person.

`connected` is never the sealed store alone. A stored join says the node was on
the network when it was written, and a node that died, left or had its key
expire since then keeps reading as connected. So the store answer is trusted
only while it is fresh: a last sighting older than a bounded age is answered as
not connected, and what renews it is a live sighting, never the calendar. Two
things produce one: the person's own Tailscale page, which asks their sandbox,
and a call that came back through their node on the route. Past the bound,
their tailnet servers stay unmounted until one of those has seen the node again;
nothing mounts on a promise the store made an hour ago.

## Lots

- **Lot 1, the rule.** `server/people/personal-mcp-path.ts` (pure, next to the
  store it guards): the tailnet ranges and names, and the path a saved address
  takes (public, tailnet, other), with no DNS. The app reads that path back from
  the listing of My connections, so the rule lives once, on the server. `personalMcpHostRefusal` and `urlError` take that person's tailnet
  answer; add, update and mount pass it; the mount cache key carries the person;
  `personalTailnetConnected` reads that principal's own tailnet store and
  nothing else. A tailnet address for a person with no connected tailnet, or on
  an install with no server environments, is refused with the reason. Tests:
  the rule table, the per-person gate, and that a second person with no tailnet
  cannot mount the first one's address.
  This lot does **not** open the mount: a tailnet address may be saved, and a
  turn keeps it out with its own reason until lot 2's path exists, because the
  engine connects from this host and would be handed an address nobody can dial
  (the failure the plan names above). Nothing is refused in silence, and nothing
  new is published. A plugin's own MCP server keeps today's rule until lot 3,
  which brings the plugin and command paths onto the same answer.
  The two PRs merge **together**: the rule alone would leave a saved address
  that never mounts, and the route alone has no rule to mount by. Lot 2 removes
  the refusal lot 1 puts in, and its PR says so on its face.
- **Lot 2, the route.** A per-person endpoint on the host (loopback only, its
  own secret path) that dials the saved tailnet address from inside that
  person's sandbox, through their userspace proxy, over the existing sandboxd
  stream. The mounted url points at that endpoint; the stored url stays the
  real one. Streamable HTTP and SSE both ride it. No ingress, no public host,
  no shared node. This lot turns the mount on (the rule's `dialable` answer) and
  turns a answered call into a live sighting of their node. Tests: a round trip
  against a fake in-sandbox dialer, the isolation of two people's endpoints, and
  a stale store that reads as not connected until a sighting renews it.
- **Lot 3, commands and the plugin path.** A tailnet stdio command gets that
  person's proxy environment in their own environment, and a plugin's own MCP
  server comes onto the same per-person answer. My connections already names the
  path a server takes (lot 1); no new banner.
- **Lot 4 (delivered, `docs/code/capabilities.md`), the other two personal paths** (`http://` locally, and an enrolled
  remote-access host) join the same rule and the same chooser, since the rule
  above is the shared piece they were asked to keep.

## Never true

- Never one tailnet node for the whole server; never one person's network
  mounted for another.
- Nothing published: no ingress, no public address, no shared secret.
- No secret in an answer, a log or a tool argument; a tailnet credential reads
  as "configured", like every other secret here.
- Tests use example names only (`host.example`, `workstation.example.ts.net`),
  never a real host, a real tailnet name or a real port.
