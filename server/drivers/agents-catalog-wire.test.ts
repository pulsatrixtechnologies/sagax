// What the agents proxy puts on the wire for `tools/list`, pinned byte for
// byte and measured.
//
// Two jobs:
//
// 1. GOLDEN. Every engine turns this JSON into its provider's function-call
//    format, and a schema that changes shape in passing has broken production
//    before (#544: a `oneOf` mangled by a provider's conversion). So the exact
//    serialized result is checked in for every mount profile the harness can
//    ask for, and a refactor of the proxy has to reproduce it to the byte.
//    The proxy is spawned the way a driver's mcpServers entry spawns it, from
//    source and from the esbuild bundle every packaged build ships, so "the
//    same bytes" is a statement about the real process, not about a helper.
//    The default listing is the full catalog. find_tool and use_tool are
//    listed only with SAGAX_CATALOG_BRIDGE=1 on a compact prompt (#1374).
//    These goldens pin the full catalog, which is what find_tool searches.
//
// 2. WIRE SIZE. The catalog is sent to the model on every turn. The often
//    quoted "~37 KB" was a count of indented source, not of this JSON. The
//    numbers printed here are the real ones, and the budget below fails CI
//    when a profile grows by more than 2%.
//
// Changing a tool on purpose: run this file once with
// UPDATE_AGENTS_CATALOG_GOLDENS=1, review the golden diff like any other wire
// change, and move BUDGET_BASELINE by hand. The baseline is deliberately not
// rewritten by the update run: growth should be a decision somebody typed.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitForExit } from "../testing/cleanup.ts";
import { availableTools, catalogProfileFromEnv, COMPACT_CORE_AGENT_TOOL_NAMES } from "./agents-catalog.ts";
import {
  AGENTS_CATALOG_BYTES_SOFT_CEILING,
  AGENTS_CATALOG_TOOL_COUNT_LIMIT,
  applyCatalogGroups,
  catalogMargin,
  formatCatalogMargin,
} from "./agents-catalog-budget.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROXY_SOURCE = join(HERE, "agents-proxy.ts");
const GOLDENS = join(HERE, "agents-catalog-goldens");
const UPDATE = process.env.UPDATE_AGENTS_CATALOG_GOLDENS === "1";

interface Profile {
  /** Which full golden every tool of this profile must be found in. */
  family: "direct" | "room" | "external";
  env: Record<string, string>;
}

const flag = (on: boolean) => (on ? "1" : "0");

/** Every combination server/index.ts agentsIntegration() can produce, plus the
 * standing external runtime (docs/self-hosting.md), which sets only its own
 * switch. The bot id is fixed for the spawn env only; start_thread never names
 * it in its schema (one tool list per role for the prompt cache). A name
 * without "+non-chief" is a Primary Bot's turn, which mounts the most. */
function profiles(): Record<string, Profile> {
  const all: Record<string, Profile> = {};
  for (const chief of [true, false]) {
    for (const room of [false, true]) {
      for (const ownThread of room ? [false, true] : [false]) {
        for (const skills of [false, true]) {
          for (const shared of [false, true]) {
            for (const voice of [false, true]) {
              const name = [room ? "room" : "direct", ownThread && "own-thread", skills && "skills", shared && "shared", voice && "voice", !chief && "non-chief"]
                .filter(Boolean).join("+");
              all[name] = {
                family: room ? "room" : "direct",
                env: {
                  SAGAX_ROOM_TURN: flag(room),
                  // the "room" family is a real room; a person's direct chat,
                  // which coordinates too, is pinned in agents-catalog-reachability.test.ts
                  SAGAX_GROUP_TURN: flag(room),
                  SAGAX_OWN_THREAD_CREATION: flag(ownThread),
                  SAGAX_SKILL_AUTHORING_ENABLED: flag(skills),
                  SAGAX_SHARED_COMPUTERS_ENABLED: flag(shared),
                  SAGAX_VOICE_NOTES: flag(voice),
                  SAGAX_CHIEF_OF_STAFF: flag(chief),
                },
              };
            }
          }
        }
      }
    }
  }
  all.external = { family: "external", env: { SAGAX_EXTERNAL_RUNTIME: "1" } };
  // The external switch wins over every other one; pin that it still does.
  all["external+everything"] = {
    family: "external",
    env: {
      SAGAX_EXTERNAL_RUNTIME: "1",
      SAGAX_ROOM_TURN: "1",
      SAGAX_OWN_THREAD_CREATION: "1",
      SAGAX_SKILL_AUTHORING_ENABLED: "1",
      SAGAX_SHARED_COMPUTERS_ENABLED: "1",
      SAGAX_VOICE_NOTES: "1",
      SAGAX_CHIEF_OF_STAFF: "1",
    },
  };
  return all;
}

const PROFILES = profiles();
/** Refused by the server to every bot that is not a Primary Bot. */
const CHIEF_ONLY_TOOLS = ["create_bot", "list_team_setup", "propose_team_setup", "propose_bot_deletion", "import_plugin_team", "archive_bot", "create_room", "manage_room", "retry_thread"];
/** Their for_bot_id, changing another bot, is a Primary Bot's alone. */
const CHIEF_TARGET_TOOLS = ["propose_profile", "propose_model"];
const CHIEF_PROFILE_TARGET = " A Primary Bot may pass for_bot_id (from list_bots) for a requested change to any bot of its person.";
/** The profile of each family that mounts the most: checked in whole, as
 * readable JSON. Every other profile is a by-name subset of one of these and
 * is pinned by tool names, byte count and sha256 in profiles.json. */
const FULL = { direct: "direct+skills+shared+voice", room: "room+own-thread+skills+shared+voice", external: "external" } as const;

/** Bytes measured when the budget was last set. A profile may not exceed this
 * by more than 2%, and may not undercut it by more than 2% either: a smaller
 * catalog is the goal, so lock the win in by lowering the number. */
// Chat widgets (show_widget and update_widget, agents-widget-tools.ts) add
// 2,612 B to every agents profile.
// The gap tools (answer_approval, nudge_person, manage_pairing, manage_settings)
// add about 2.4 KB to every non-external profile.
// request_login (the credential vault, 2026-10-16) adds 706 B to every
// non-external profile; the baselines were moved to the measured bytes then.
// Artifacts (save_artifact, update_artifact, list_artifacts, delete_artifact,
// agents-artifact-tools.ts, 2026-10-16) add about 3.3 KB to every
// non-external profile; the baselines were moved to the measured bytes.
// check_widget (the ```widget self-check, server/widgets/widget-check.ts, 2026-10-19)
// is added to every profile; the baselines were moved to the measured bytes.
// sagax_settings (every setting as an action, server/settings-actions.ts,
// 2026-10-19) adds 1744 B to every non-external profile, on purpose: one
// tool for every family instead of one per setting.
// Flexible routine timing adds 1,076 B to every non-external profile: the
// schedule schema is written out twice (propose_routine and
// propose_routine_action). The baselines moved by that amount.
// propose_routine's optional enabled field adds 300 B to every
// non-external profile, so a creator can start a routine live or paused.
// publish_remote_session (the Tailcat card) adds 983 B to every
// non-external profile. Chief profiles stayed inside 2%. The non-chief
// budgets were already close, so those baselines move to the measured bytes.
// resource_usage (the usage card, server/resource-usage/, 2026-10-21) is
// added to every non-external profile; the baselines moved to the measured bytes.
// +861 bytes (2026-10-22): remote_session_snapshot and remote_session_exec,
// loaded directly so "check this computer" is one call (Tailcat 8F2NZU).
// 2026-10-26: the remote-session tools leave the solo profiles (#1093), so
// the two closest non-chief baselines move down to the measured bytes.
// 2026-10-27: the routine triggers on a change (#1202) add 763 B each to
// propose_routine and propose_routine_action, and the tool changes merged
// since 0.8.3 add more to the non-chief profiles; the baselines out of 2%
// move to the measured bytes.
// 2026-10-27: sagax_approvals is offered to every owned bot (750 B, plus the
// list comma). The six direct non-chief profiles already near the ceiling
// move to the measured bytes.
// task_list adds 662 B to every non-external profile. Profiles already
// near the cap move to the measured bytes.
// 2026-10-28: make_video (every profile, external included) had reached the
// catalog without a golden update; the reachability fix (propose_page and
// place_phone_call in a person's direct chat, descriptions that name only
// tools the turn is shown, widgets and live HTML apps out of rooms, which
// refuse them) moves the profiles out of 2% to the measured bytes.
// 2026-10-28: routine folders add a `folder` field to the routine tools; the
// six direct non-chief profiles move to the measured bytes.
// 2026-10-28: run_with_engine (a part of the work on another engine the
// person may use, server/run-with-engine.ts) joins direct turns; the eight
// direct chief profiles move to the measured bytes.
// 2026-10-31: make_video now describes paid async generation, its scoped
// lifecycle and documented formats; baselines use the measured new wire.
// 2026-11-01 (#1703): deliberate raise to the measured wire. The old
// baselines sat inside 40 to 528 bytes of the +2% cap (room+non-chief was
// the tightest), which forced description cuts on every new tool. The soft
// ceiling is now AGENTS_CATALOG_BYTES_SOFT_CEILING (160_000, raised 2026-11-06); groups mode
// (SAGAX_CATALOG_GROUPS=1) is the growth path when a profile approaches it.
// 2026-11-05 (#2018): claude_artifact (claude.ai artifacts through the
// person's own Claude account) joins the catalog; baselines move to the
// measured wire.
// 2026-11-06 (#2439): run_on_startup joins the routine tools; the eight direct
// profiles move to the measured wire (about +280 bytes each).
// 2026-11-07 (#2669): import_plugin_team joins the Primary Bot's team tools,
// and the routine github trigger already on the base moved every profile;
// baselines move to the measured wire.
// 2026-11-07 (#2613): skills_find (best skills and plugins for a task across
// every catalog) joins direct and room turns; baselines move to the measured wire.
// 2026-11-08 (#2954): make_image (native image generation and editing, always
// loaded on every engine) joins direct and room turns; baselines move to the
// measured wire.
// 2026-11-08 (main-green-0868): catalog texts shortened (routine schemas, shared
// outcome notes) to restore the soft-ceiling margin; baselines move to the measured wire.
// 2026-11-13 (#4238): ask_choice takes tell (a fact for the person from a
// teammate's exchange); the room non-chief baselines, left without margin by
// the lots before it, move to the measured wire.
// 2026-11-17 (#4100): listening_read joins the direct catalog (deferred, never
// in a room). It adds 459 bytes. After the #4518 trim that stays inside the
// 2% margin, so the baselines stay on the measured wire.
// 2026-11-29 (#5656): coordinate_bots takes optional objective / output_format /
// sources / boundaries, folded into the teammate brief. Every room and external
// profile grows by 394 bytes, the direct catalog unchanged; baselines move with it
// (measured wire).
// 2026-12-18: progress_update (the durable progress registry, #5655) joins the
// catalog; the room profiles already at the cap move to the measured bytes.
// 2026-12-23 (#9743): list_org_members joins direct and room turns. The
// description stays short so the widest profile remains under the soft
// ceiling. direct and direct+voice, past the cap, move to the measured
// bytes, and so do the room non-chief profiles that share a room: two of
// them past the cap, and the six above them so a smaller profile's
// baseline never sits above a larger one's (#4923).
const BUDGET_BASELINE: Record<string, number> = {
  // #6339: three coding session tools, measured with the full tool wire.
  // #2909: ask_choice says its answers must answer the question and takes
  // per-answer details (+266 bytes of ask_choice, measured).
  // #2118: message_user and message_person join the direct catalog (measured wire).
  // native-notifications: notify on post_to_room/message_user/message_person/send_to_bot
  // and set_reply_notify (the bot chooses per message whether it alerts; measured wire).
  // #2700: event_subscriptions (the bot manages its own run-event subscriptions;
  // non-chief direct profiles re-measured).
  // 2026-11-10 #3347: connectors joins every direct and room catalog (+860
  // bytes of connectors; direct and room profiles re-measured).
  // 2026-11-10 #3348: call_connector joins every direct and room catalog
  // (direct and room profiles re-measured).
  // 2026-11-10 #3463: coordinate_bots and send_to_bot take the optional
  // work, step and plan of a hand-over (+1,172 bytes on every room profile,
  // raised on purpose to the measured wire; direct profiles defer both tools).

  // 2026-11-13 (#4242): ask_choice says a question in a repeating routine holds
  // nothing; #4252 then raised room+non-chief alone to its measured 86,598.
  // That raise is gone (#4923, liberty audit 2026-11-19 T4): #4518 trimmed the
  // text and set every profile to its wire, so room+non-chief sits again under
  // its pre-#4242 baseline (84,882) and one voice step under room+voice+non-chief.
  // 2026-11-16 (#4490): ask_choice takes a form (questions) and a checklist
  // (items, actions) and says a card is one question per control; raised on
  // purpose to the measured wire. Every profile grows by the same ask_choice
  // bytes (+3,150 direct and room, +1,040 room non-chief); the room non-chief
  // pair room+own-thread+skills+shared(+voice) moved +2,836 because its old
  // baseline already sat 1.8% under its wire (earlier lots), so all room
  // non-chief profiles move to the measured wire together.
  // 2026-11-17 (#4518): trimmed to bring the widest profile back under the
  // soft ceiling (examples the refusal gives, prose restating a schema,
  // shorter shared routine texts; each tool stays complete on its own);
  // every profile set to the measured wire so the saving cannot creep back.
  // 2026-11-27 (#5461): show_html and update_html document the capabilities
  // block and optional uses. Rooms omit both tools. Direct profiles, chief
  // and not, move to the measured wire (+2,620 chief, +2,614 non-chief).
  // 2026-11-28 (#5597 / OMB #5643+#5601): same_conversation and
  // webhook_payload_filter on propose_routine / propose_routine_action;
  // descriptions trimmed, soft ceiling 161_000, every profile to measured wire.
  // 2026-12-05 (#6374): the watch description names the source shape it ships
  // (+358 bytes on every profile that carries propose_routine, measured wire).
  // M-20261210-003: save_artifact, update_artifact, list_artifacts and
  // delete_artifact leave the list (still callable); propose_page takes a
  // source, an interval and a pause; list_pages and delete_page join. The
  // direct profiles go down to their measured wire; rooms stay in their 2%.
  // 2026-12-21: owner_confirms on propose_routine and propose_routine_action
  // (the card the owner answers by hand). The direct non-chief
  // profiles without shared, past their cap once main's rename_thread joined,
  // move to the measured wire.
  "direct": 107802,
  "direct+voice": 108766,
  // Refs #9790: rename_thread joins the direct catalog (measured wire).
  "direct+shared": 110314,
  "direct+shared+voice": 111278,
  "direct+skills": 109089,
  "direct+skills+voice": 110053,
  "direct+skills+shared": 111750,
  "direct+skills+shared+voice": 112714,
  "room": 102130,
  "room+voice": 103094,
  // project_folder on shared_computer (the folder that follows a bot between
  // computers). room+shared was past its cap once that text met the current
  // catalog. It and the wider room profiles that include shared move to the
  // measured wire, so a smaller baseline never sits above a larger one.
  "room+shared": 106118,
  "room+shared+voice": 107082,
  "room+skills": 103566,
  "room+skills+voice": 104530,
  "room+skills+shared": 107554,
  "room+skills+shared+voice": 108518,
  "room+own-thread": 103826,
  "room+own-thread+voice": 104790,
  "room+own-thread+shared": 107814,
  "room+own-thread+shared+voice": 108778,
  "room+own-thread+skills": 105262,
  "room+own-thread+skills+voice": 106226,
  "room+own-thread+skills+shared": 109250,
  "room+own-thread+skills+shared+voice": 110214,
  // #2048: choose_page_target joins the catalog (measured wire).
  // #5461: same show_html / update_html text as the chief direct profiles.
  "direct+non-chief": 96678,
  "direct+voice+non-chief": 97642,
  "direct+shared+non-chief": 99077,
  "direct+shared+voice+non-chief": 100041,
  "direct+skills+non-chief": 98114,
  "direct+skills+voice+non-chief": 99078,
  "direct+skills+shared+non-chief": 100513,
  "direct+skills+shared+voice+non-chief": 101477,
  // 2026-11-06 #2519 (#2204 port): assignment_status joins the room catalog (measured wire).
  "room+non-chief": 91323,
  "room+voice+non-chief": 92287,
  "room+shared+non-chief": 95104,
  "room+shared+voice+non-chief": 96068,
  "room+skills+non-chief": 92759,
  "room+skills+voice+non-chief": 93723,
  "room+skills+shared+non-chief": 96540,
  "room+skills+shared+voice+non-chief": 97504,
  "room+own-thread+non-chief": 93019,
  "room+own-thread+voice+non-chief": 93983,
  "room+own-thread+shared+non-chief": 96800,
  "room+own-thread+shared+voice+non-chief": 97764,
  "room+own-thread+skills+non-chief": 94455,
  "room+own-thread+skills+voice+non-chief": 95419,
  "room+own-thread+skills+shared+non-chief": 98236,
  "room+own-thread+skills+shared+voice+non-chief": 99200,
  // Annotations on check_delegation / wait_delegation (read-only policy).
  // External runtime does not mount send_meme (or the rest of the agents catalog).
  // 2026-11-06 #2519 (#2204 port): coordinate_bots and assignment_status on external (measured wire).
  "external": 8734,
  "external+everything": 8734,
};

const RPC_PREFIX = '{"jsonrpc":"2.0","id":1,"result":';

/** The exact `result` text of one tools/list answer from a freshly spawned
 * proxy. Sliced out of the raw stdout line, never re-serialized. */
async function toolsListWire(entry: string, env: Record<string, string>): Promise<string> {
  // A developer shell (or a Sagax turn running this suite) can carry
  // SAGAX_* switches of its own; the profile must be the only source.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("SAGAX_")));
  const child = spawn(process.execPath, [entry], {
    env: { ...inherited, SAGAX_HARNESS_URL: "http://127.0.0.1:9", SAGAX_BOT_ID: "bot-golden", SAGAX_THREAD_ID: "thread-golden", SAGAX_COMMS_TOKEN: "unused", SAGAX_TURN_DEPTH: "0", ...env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  try {
    const line = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf("\n");
        if (newline !== -1) resolve(buffer.slice(0, newline));
      });
      child.on("error", reject);
      child.on("exit", (code) => reject(new Error(`agents proxy exited (${code}) before answering tools/list`)));
      // stdin stays open until the answer is read: closing it makes the proxy
      // exit, and on Windows a pipe write still in flight is lost with it.
      child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    });
    expect(line.startsWith(RPC_PREFIX) && line.endsWith("}")).toBe(true);
    return line.slice(RPC_PREFIX.length, -1);
  } finally {
    await waitForExit(child, { signal: "SIGTERM" });
  }
}

async function wireForEveryProfile(entry: string): Promise<Record<string, string>> {
  const names = Object.keys(PROFILES);
  const wires = await Promise.all(names.map((name) => toolsListWire(entry, { ...PROFILES[name]!.env, SAGAX_CATALOG_BRIDGE: "0" })));
  return Object.fromEntries(names.map((name, index) => [name, wires[index]!]));
}

const bytes = (text: string) => Buffer.byteLength(text, "utf8");
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
type Tool = { name: string };
const toolsOf = (wire: string) => (JSON.parse(wire) as { tools: Tool[] }).tools;

const goldenPath = (family: keyof typeof FULL) => join(GOLDENS, `${family}-full.tools-list.json`);
const manifestPath = join(GOLDENS, "profiles.json");
// Goldens are stored pretty-printed so a wire change reads as a diff, and are
// compared after JSON.parse, so a CRLF checkout on Windows cannot fail them.
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

const manifestOf = (wires: Record<string, string>) =>
  Object.fromEntries(Object.entries(wires).map(([name, wire]) => [
    name,
    { bytes: bytes(wire), sha256: sha256(wire), tools: toolsOf(wire).map((tool) => tool.name) },
  ]));

let wires: Record<string, string> = {};

beforeAll(async () => {
  wires = await wireForEveryProfile(PROXY_SOURCE);
  if (UPDATE) {
    for (const family of Object.keys(FULL) as (keyof typeof FULL)[]) writeJson(goldenPath(family), JSON.parse(wires[FULL[family]]!));
    writeJson(manifestPath, manifestOf(wires));
  }
}, 120_000);

describe("agents proxy tools/list golden", () => {
  it("lists find_tool and use_tool only with SAGAX_CATALOG_BRIDGE=1 on a compact prompt (#1374)", async () => {
    const wire = await toolsListWire(PROXY_SOURCE, { SAGAX_CATALOG_BRIDGE: "1", SAGAX_COMPACT_TOOLS: "{}" });
    // #1367: the heart of a chat turn stays listed by name, before the bridge
    const names = toolsOf(wire).map((tool) => tool.name);
    expect(names.slice(-2)).toEqual(["find_tool", "use_tool"]);
    const listed = names.slice(0, -2);
    expect(listed).toEqual([...listed].sort());
    const plain = await toolsListWire(PROXY_SOURCE, { SAGAX_CATALOG_BRIDGE: "1" });
    expect(toolsOf(plain).map((tool) => tool.name)).not.toContain("use_tool");
  }, 30_000);

  // 2026-12-17 (the local-model speed report, line F): the order of the
  // compact list. The tools every compact core lists whole come first; the
  // ones tool-keep can leave out of a later session or pin back in come
  // after, so a session's verdict changes only the tail and the head the
  // gateway has cached stays byte for byte.
  it("lists the compact core first, so a session verdict changes only the tail", async () => {
    const compactWire = (compact: unknown) => toolsListWire(PROXY_SOURCE, { SAGAX_CATALOG_BRIDGE: "0", SAGAX_COMPACT_TOOLS: JSON.stringify(compact) });
    const wide = toolsOf(await compactWire({ core: "default", pinned: [] }));
    const used = toolsOf(await compactWire({ core: "used", pinned: ["propose_routine"] }));
    const always = new Set<string>([...COMPACT_CORE_AGENT_TOOL_NAMES, "shared_computer"]);
    // Both lists: every always-listed tool comes before every tool tool-keep
    // may move in or out.
    for (const [name, tools] of [["wide", wide], ["used", used]] as const) {
      const ranks = tools.map((tool) => (always.has(tool.name) ? 0 : 1));
      expect([...ranks].sort((a, b) => a - b), name).toEqual(ranks);
    }
    // The used core's block is the byte-identical head of the wide list, and
    // the pin rides after it: a bot's third conversation re-reads its tail only.
    const head = used.filter((tool) => always.has(tool.name));
    expect(wide.slice(0, head.length)).toEqual(head);
    expect(used[head.length]!.name).toBe("propose_routine");
  }, 60_000);

  it("round-trips through JSON.parse unchanged, so a parsed golden can stand for the bytes", () => {
    for (const wire of Object.values(wires)) expect(JSON.stringify(JSON.parse(wire))).toBe(wire);
  });

  it.each(Object.keys(FULL) as (keyof typeof FULL)[])("%s: the fullest profile is byte-identical to its golden", (family) => {
    const golden = readJson(goldenPath(family));
    const wire = wires[FULL[family]]!;
    // Structural first: a readable diff naming the tool and field that moved.
    expect(JSON.parse(wire)).toEqual(golden);
    // Then the bytes: key order and number formatting included.
    expect(wire).toBe(JSON.stringify(golden));
  });

  it("every profile matches its pinned tool names, byte count and sha256", () => {
    expect(manifestOf(wires)).toEqual(readJson(manifestPath));
  });

  it("every profile is a by-name subset of its family's full golden, tool bytes included", () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      const full = new Map(toolsOf(wires[FULL[profile.family]]!).map((tool) => [tool.name, JSON.stringify(tool)]));
      for (const tool of toolsOf(wires[name]!)) {
        // A non-Primary Bot's propose_profile and propose_model are pinned by
        // the next test.
        if (profile.env.SAGAX_CHIEF_OF_STAFF === "0" && CHIEF_TARGET_TOOLS.includes(tool.name)) continue;
        // A description names only tools its turn is shown (agents-catalog.ts
        // OFFERED_REFERENCES, pinned by agents-catalog-reachability.test.ts):
        // post_to_room without a voice, send_to_bot without own threads.
        if (profile.env.SAGAX_VOICE_NOTES === "0" && tool.name === "post_to_room") continue;
        if (profile.env.SAGAX_OWN_THREAD_CREATION === "0" && tool.name === "send_to_bot") continue;
        expect(JSON.stringify(tool), `${name}: ${tool.name}`).toBe(full.get(tool.name));
      }
    }
  });

  it("shows only a Primary Bot the Primary-Bot-only tools, and for_bot_id on another bot's profile or model", () => {
    // Every route behind these refuses a bot that is not a Primary Bot, so the rest
    // are not shown them; otherwise the two catalogs are the same to the byte.
    type SchemaTool = Tool & { description: string; inputSchema: { properties: Record<string, unknown> } };
    const nonChief = Object.keys(PROFILES).filter((name) => PROFILES[name]!.env.SAGAX_CHIEF_OF_STAFF === "0");
    expect(nonChief).toHaveLength(24);
    for (const name of nonChief) {
      const chiefTools = toolsOf(wires[name.replace("+non-chief", "")]!) as SchemaTool[];
      const tools = new Map((toolsOf(wires[name]!) as SchemaTool[]).map((tool) => [tool.name, tool]));
      expect(chiefTools.map((tool) => tool.name)).toEqual(expect.arrayContaining(CHIEF_ONLY_TOOLS));
      expect([...tools.keys()], name).toEqual(chiefTools.map((tool) => tool.name).filter((tool) => !CHIEF_ONLY_TOOLS.includes(tool)));
      for (const chiefTool of chiefTools.filter((tool) => tools.has(tool.name))) {
        let expected: SchemaTool = chiefTool;
        if (CHIEF_TARGET_TOOLS.includes(chiefTool.name)) {
          const { for_bot_id: forBotId, ...properties } = chiefTool.inputSchema.properties;
          expect(forBotId, `${name}: ${chiefTool.name}`).toBeDefined();
          expected = { ...chiefTool, description: chiefTool.description.replace(CHIEF_PROFILE_TARGET, ""), inputSchema: { ...chiefTool.inputSchema, properties } };
        }
        expect(JSON.stringify(tools.get(chiefTool.name)), `${name}: ${chiefTool.name}`).toBe(JSON.stringify(expected));
      }
      expect(chiefTools.find((tool) => tool.name === "propose_profile")!.description).toContain(CHIEF_PROFILE_TARGET);
      expect(JSON.stringify(CHIEF_TARGET_TOOLS.map((tool) => tools.get(tool)))).not.toContain("for_bot_id");
      // Any bot may ask to change a reachable section peer's routine.
      for (const routine of ["propose_routine", "propose_routine_action"]) {
        expect(tools.get(routine)!.inputSchema.properties, `${name}: ${routine}`).toHaveProperty("for_bot_id");
      }
    }
    // A standing external runtime is shown none of them, Primary Bot or not.
    expect(wires["external+everything"]).toBe(wires.external);
  });

  it("is what the catalog module computes in-process, so another front end mounts the same tools", () => {
    for (const [name, profile] of Object.entries(PROFILES)) {
      const tools = availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-golden", ...profile.env }));
      expect(JSON.stringify({ tools }), name).toBe(wires[name]);
    }
  });

  // Providers cache a prompt from its start, tools first: one bot's id in a schema makes every other bot rewrite the whole list.
  it("lists the same bytes for two bots of the same role", () => {
    for (const chief of [true, false]) {
      for (const coordinating of [false, true]) {
        const env = coordinating
          ? { SAGAX_ROOM_TURN: "1", SAGAX_OWN_THREAD_CREATION: "1", SAGAX_GROUP_TURN: "0" }
          : {};
        const lists = ["bot-one", "bot-two"].map((botId) =>
          JSON.stringify(availableTools({ ...catalogProfileFromEnv(env), chief, botId })));
        expect(lists[1]).toBe(lists[0]);
        expect(lists[0]).not.toContain("bot-one");
      }
    }
  });

  it("writes the routine fields out identically in both routine tools", () => {
    // One source constant, serialized in full twice: see the wire-size table
    // for what that costs, and the next test for why it is not a $ref.
    // #4518: each tool is complete on its own (a Claude turn may load one
    // alone), so the texts are kept short at the source rather than dropped.
    type RoutineTool = Tool & { inputSchema: { properties: Record<string, unknown> & { changes: { properties: Record<string, unknown> } } } };
    const tools = new Map(toolsOf(wires[FULL.direct]!).map((tool) => [tool.name, tool as RoutineTool]));
    const created = tools.get("propose_routine")!.inputSchema.properties;
    const changed = tools.get("propose_routine_action")!.inputSchema.properties.changes.properties;
    expect(Object.keys(changed).length).toBeGreaterThan(0);
    for (const field of Object.keys(changed)) expect(JSON.stringify(created[field]), field).toBe(JSON.stringify(changed[field]));
    expect(Object.keys(created).slice(0, Object.keys(changed).length)).toEqual(Object.keys(changed));
  });

  it("uses no JSON-Schema keyword a provider conversion is known to drop or mangle", () => {
    // #544. Reuse in the source is one constant referenced twice; on the wire
    // the schema stays written out in full, with no indirection or branches.
    for (const [name, wire] of Object.entries(wires)) {
      expect(wire.match(/"(\$ref|\$defs|definitions|oneOf|anyOf|allOf)":/g), name).toBeNull();
    }
  });
});

describe("agents proxy tools/list from the packaged bundle", () => {
  let directory = "";
  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("serves the same bytes with no source tree beside it", async () => {
    // Same esbuild options as scripts/bundle-server.mjs, which produces the
    // dist-server/ that the desktop app, the npm package and the container
    // image all copy whole. The proxy runs as its own process there, so every
    // module it imports has to be inlined into this one file.
    directory = realpathSync(mkdtempSync(join(tmpdir(), "omb-agents-proxy-bundle-")));
    await build({
      entryPoints: [PROXY_SOURCE],
      bundle: true,
      platform: "node",
      target: "node20",
      format: "esm",
      // the banner scripts/bundle-server.mjs adds: a CommonJS dependency
      // (yaml) requires node built-ins at load time
      banner: { js: 'import { createRequire as __ombCreateRequire } from "node:module"; const require = __ombCreateRequire(import.meta.url);' },
      outbase: join(HERE, ".."),
      outdir: directory,
      logLevel: "silent",
    });
    const bundled = join(directory, "drivers", "agents-proxy.js");
    expect(existsSync(bundled)).toBe(true);
    expect(readFileSync(bundled, "utf8")).not.toMatch(/from\s+["']\.{1,2}\//);
    expect(await wireForEveryProfile(bundled)).toEqual(wires);
  }, 120_000);
});

describe("agents proxy tools/list wire size", () => {
  it("prints per-tool and total UTF-8 bytes", () => {
    const shown = Object.values(FULL);
    const perTool = new Map<string, Record<string, number>>();
    for (const name of shown) {
      for (const tool of toolsOf(wires[name]!)) {
        perTool.set(tool.name, { ...perTool.get(tool.name), [name]: bytes(JSON.stringify(tool)) });
      }
    }
    const largest = (sizes: Record<string, number>) => Math.max(...Object.values(sizes));
    const rows = [...perTool.entries()].sort((a, b) => largest(b[1]) - largest(a[1]));
    const lines = [
      "agents proxy tools/list, UTF-8 bytes of the serialized result",
      "",
      "total per profile:",
      ...Object.entries(wires).map(([name, wire]) => `  ${String(bytes(wire)).padStart(6)}  ${String(toolsOf(wire).length).padStart(2)} tools  ${name}`),
      "",
      `per tool (${shown.join(" | ")}); every other profile is a by-name subset with identical tool bytes:`,
      ...rows.map(([tool, sizes]) => `  ${shown.map((name) => String(sizes[name] ?? "-").padStart(6)).join(" ")}  ${tool}`),
    ];
    console.log(lines.join("\n"));
    expect(rows.length).toBeGreaterThan(0);
  });

  // #4923 (liberty audit 2026-11-19 T4): one baseline raised alone to its
  // measured wire (#4252, room+non-chief to 86,598 while room+voice+non-chief
  // stayed at 85,846) hides growth from the 2% check. A profile with one more
  // switch (but non-chief, which takes tools away) lists a superset of tools,
  // so its baseline is never below the profile without it.
  it("no baseline sits above the baseline of the same profile with one more switch", () => {
    const names = Object.keys(BUDGET_BASELINE);
    const parts = (name: string) => new Set(name.split("+"));
    const out: string[] = [];
    for (const small of names) for (const big of names) {
      const a = parts(small);
      const b = parts(big);
      if (b.size !== a.size + 1 || ![...a].every((part) => b.has(part)) || small.startsWith("external")) continue;
      // non-chief takes tools away: it is the one switch that never adds
      if (!a.has("non-chief") && b.has("non-chief")) continue;
      if (BUDGET_BASELINE[small]! > BUDGET_BASELINE[big]!) out.push(`${small} (${BUDGET_BASELINE[small]}) > ${big} (${BUDGET_BASELINE[big]})`);
    }
    expect(out).toEqual([]);
  });

  it.each(Object.keys(PROFILES))("%s stays within 2% of its budget baseline", (name) => {
    const baseline = BUDGET_BASELINE[name];
    expect(baseline, `${name} has no BUDGET_BASELINE entry`).toBeTypeOf("number");
    const actual = bytes(wires[name]!);
    expect(actual, `${name} grew past its budget (${baseline} + 2%). Trim the catalog, or raise BUDGET_BASELINE on purpose.`)
      .toBeLessThanOrEqual(Math.floor(baseline! * 1.02));
    expect(actual, `${name} shrank by more than 2%. Lower BUDGET_BASELINE to ${actual} so the saving cannot creep back.`)
      .toBeGreaterThanOrEqual(Math.ceil(baseline! * 0.98));
  });

  it("stays under the measured soft ceiling and tool count limit, and prints margin per profile (#1703)", () => {
    const lines = [
      "agents catalog budget margins (#1703)",
      `soft_ceiling_bytes=${AGENTS_CATALOG_BYTES_SOFT_CEILING}`,
      `tool_count_limit=${AGENTS_CATALOG_TOOL_COUNT_LIMIT}`,
      "",
    ];
    for (const [name, wire] of Object.entries(wires)) {
      const toolCount = toolsOf(wire).length;
      const actual = bytes(wire);
      const margin = catalogMargin({
        profile: name,
        bytes: actual,
        tools: toolCount,
        baseline: BUDGET_BASELINE[name]!,
      });
      expect(actual, `${name} past soft ceiling ${AGENTS_CATALOG_BYTES_SOFT_CEILING}`).toBeLessThanOrEqual(AGENTS_CATALOG_BYTES_SOFT_CEILING);
      expect(toolCount, `${name} past tool limit ${AGENTS_CATALOG_TOOL_COUNT_LIMIT}`).toBeLessThanOrEqual(AGENTS_CATALOG_TOOL_COUNT_LIMIT);
      expect(margin.headroomToSoftCeiling, name).toBeGreaterThan(0);
      expect(margin.headroomToToolLimit, name).toBeGreaterThanOrEqual(0);
      const full = availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "bot-golden", ...PROFILES[name]!.env }));
      const grouped = applyCatalogGroups(full, { SAGAX_CATALOG_GROUPS: "1" });
      const groupBytes = bytes(JSON.stringify({ tools: grouped }));
      lines.push(formatCatalogMargin(margin));
      lines.push(`  groups_mode_bytes=${groupBytes} saved=${actual - groupBytes}`);
    }
    console.log(lines.join("\n"));
    expect(lines.length).toBeGreaterThan(5);
  });
});
