// DEBUG only: `-mascotGallery heavy` (and `heavy-thoughts`, `heavy-character`). A Heavy
// run's row (#5091, the desktop's scripts/capture/heavy-team.mjs and
// src/gallery/heavy-team.tsx; #5487 / M-20261127-178): every expert is the
// conversation's bot duplicated (same character, shape, skin, colours or
// picture as the header), never a colour per expert or an owl of its own. The
// bot's mascot dividing in place into the experts while they propose (Auto's
// one line above), the pile of its avatars while they critique and while the
// leader writes, then the row after ("Thought for 26s", the leader decided)
// and a run whose seat refused (M-20261123-040). `heavy` is a brown cat shape,
// `heavy-character` a Shiba, whose round divides and whose pile is the Shiba
// again (D-20261126-037). The real HeavyTeamRowView, in the skin of
// `-paritySkin` (pulsatrix for dark, pulsatrix-light for light). Synthetic words only.
//
// Every case is the desktop gallery's own (src/gallery/heavy-team.tsx: the same
// seats, words, times and bot, `shape=cat&color=brown&mascotSkin=glossy` or
// `character=shiba&color=orange`), so a capture of the phone sits beside the
// desktop's capture of the same state (D-20261129-061). `-heavyCase <propose,
// critique, merged, done, refused>` shows that one case alone (the desktop's
// `case=`), `-heavyFail <n>` fails that expert mid-run (`fail=`), `-heavyRefusal
// 1` puts the refused seat's sentence on it (`refusal=1`), `-heavyAuto risky`
// (`auto=`), and `-heavyFixedClock 1` stops a live run's clock at 14s however
// long the capture takes, as the desktop gallery's fixed `Date.now` does.
// `-heavyMaterial glass` and `-heavyMaterial fluffy` set the bot's finish.
// `-heavyDivisionTime <seconds>` holds a frame from the team's arrival.
import SwiftUI
#if DEBUG
import CompanionCore

struct HeavyTeamGallery: View {
    @Environment(\.themePalette) var themePalette
    /// `-mascotGallery heavy-thoughts`: the Thoughts sheet of the decided run.
    var thoughts = false
    /// `-mascotGallery heavy-character`: the bot is a character (a Shiba), not a shape.
    var character = false
    private let now = Date().timeIntervalSince1970 * 1000
    private var chat: Chat { .bot(Self.bot(busy: false, character: character)) }

    var body: some View {
        if thoughts {
            HeavyThoughtsSheet(line: line("done"), chat: chat)
                .preferredColorScheme(themePalette.isDark ? .dark : .light)
        } else {
            rows
        }
    }

    private var rows: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                ForEach(Array(cases.enumerated()), id: \.offset) { offset, item in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(verbatim: item.title).font(.caption).foregroundStyle(Theme.textTertiary)
                        HeavyTeamRowView(line: item.line, chat: .bot(Self.bot(busy: item.busy, character: character)), runId: "gallery-\(offset)")
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 64)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.bg.ignoresSafeArea())
        .preferredColorScheme(themePalette.isDark ? .dark : .light)
        .accessibilityIdentifier("heavy-gallery")
    }

    private var cases: [(title: String, line: HeavyTeamLine, busy: Bool)] {
        let all: [(id: String, title: String)] = [
            ("propose", "Propose · the bot divides into its experts · Auto chose Heavy"),
            ("critique", "Critique · the pile of its avatars, the one speaking at work"),
            ("merged", "Agreement · the leader writes the plan"),
            ("done", "After · the leader decided"),
            ("refused", "After · a seat refused, its expert went on"),
        ]
        let only = Self.argument("-heavyCase")
        return all.filter { only == nil || $0.id == only }.map { item in
            // the default page keeps Auto's line on the proposals, as it always showed it
            let auto = Self.argument("-heavyAuto") ?? (only == nil && item.id == "propose" ? "risky" : nil)
            let title = auto == nil ? item.title.replacingOccurrences(of: " · Auto chose Heavy", with: "") : item.title
            return (title, line(item.id, auto: auto), Self.running(item.id))
        }
    }

    /// The desktop gallery's running cases: their turn still works.
    private static func running(_ which: String) -> Bool { ["propose", "critique", "merged"].contains(which) }

    private static func argument(_ name: String) -> String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: name), index + 1 < arguments.count else { return nil }
        return arguments[index + 1]
    }

    private static let seats: [(persona: String, engine: String, model: String)] = [
        ("Skeptic", "ada@example.com", "Claude Opus 5.5"),
        ("Security", "ada.admin@acme.test", "Claude Opus 5.5"),
        ("Cost", "OpenAI", "GPT-6 Astra"),
        ("User's advocate", "ada@example.com", "Claude Fable 5.2"),
    ]
    private static let proposals = [
        "Migrate in two waves, the office first, the data centre a week later, each with a tested rollback.",
        "Export the rule base and the NAT table before anything; keep the old unit powered for 30 days.",
        "Reuse the current licence term; a second unit for the lab is not worth it this quarter.",
        "Tell the staff the Sunday window a week ahead and keep the VPN profile names unchanged.",
    ]
    private static let critiques = [
        "Wave two has no owner. Agree once someone holds the data centre cutover.",
        "The export is still not in the plan's first step.",
        "Agreed on the waves; the lab unit stays out.",
        "Fine, if the VPN names stay the same.",
    ]
    /// M-20261123-040: an aggregator seat refused (HTTP 403), its expert went on on the next seat.
    private static let refusal = HeavyTeamLine.Refusal(
        n: 2, persona: "Security", engineLabel: "OpenRouter", modelLabel: "Qwen3-Coder", cause: "access", status: 403,
        detail: "This model is not available on your plan", replacedBy: .init(engineLabel: "OpenRouter", modelLabel: "Nemotron 3 Ultra"))

    /// One of the desktop gallery's cases (its lineFor), at this gallery's clock.
    private func line(_ which: String, auto: String? = nil) -> HeavyTeamLine {
        // the desktop's fixed clock: a live run is 14 s old, one that is over 31 s
        let start = now - (Self.running(which) ? 14_000 : 31_000)
        let failing = Self.argument("-heavyFail").flatMap(Int.init) ?? 0
        func expert(_ index: Int, status: String = "working", messages: [String] = [], live: String? = nil, speaking: Bool? = nil,
                    agrees: Bool? = nil) -> HeavyTeamLine.Expert {
            let seat = Self.seats[index]
            var made = HeavyTeamLine.Expert(n: index + 1, persona: seat.persona, engineLabel: seat.engine, modelLabel: seat.model,
                                            status: status, messages: messages, live: live, speaking: speaking, agrees: agrees)
            // the expert asked to fail did, mid-run, after one message
            if index + 1 == failing, status == "working" {
                made.status = "failed"
                made.speaking = false
                made.live = nil
                made.messages = [Self.proposals[index % 4]]
            }
            return made
        }
        let planned: [HeavyTeamLine.LeaderStep] = [.init(kind: "planned", at: start + 2_000), .init(kind: "sent", at: start + 2_000),
                                                   .init(kind: "processing", at: start + 2_000)]
        let leader = (engine: "OpenAI", model: "GPT-6 Astra")
        var made: HeavyTeamLine
        switch which {
        case "propose":
            made = HeavyTeamLine(
                phase: "agents", startedAt: start, updatedAt: start + 14_000, agents: (0..<4).map { index in
                    index == 1 ? expert(index, live: String(Self.proposals[1].prefix(64)), speaking: true)
                        : index == 0 ? expert(index, messages: [Self.proposals[0]]) : expert(index)
                },
                rounds: [.init(n: 1, kind: "propose", startedAt: start + 2_000)], maxRounds: 5,
                auto: auto, leader: .init(engineLabel: leader.engine, modelLabel: leader.model, steps: planned))
        case "critique":
            made = HeavyTeamLine(
                phase: "agents", startedAt: start, updatedAt: start + 14_000, agents: (0..<4).map { index in
                    let speaks = index == 0 || index == 2
                    return expert(index, messages: [Self.proposals[index % 4], Self.critiques[index % 4]],
                                  live: speaks ? "Round 3: with the export first, " : nil, speaking: speaks ? true : nil, agrees: index != 1)
                },
                rounds: [.init(n: 1, kind: "propose", startedAt: start + 2_000, endedAt: start + 7_000),
                         .init(n: 2, kind: "critique", startedAt: start + 7_000, endedAt: start + 11_000),
                         .init(n: 3, kind: "critique", startedAt: start + 11_000)], maxRounds: 5,
                leader: .init(engineLabel: leader.engine, modelLabel: leader.model, steps: planned))
        case "merged":
            made = HeavyTeamLine(
                phase: "leader", startedAt: start, thoughtEndedAt: start + 14_000, updatedAt: start + 14_000, agents: (0..<4).map { index in
                    expert(index, status: "done", messages: [Self.proposals[index % 4], Self.critiques[index % 4]], agrees: true)
                },
                rounds: [.init(n: 1, kind: "propose", startedAt: start + 2_000, endedAt: start + 7_000),
                         .init(n: 2, kind: "critique", startedAt: start + 7_000, endedAt: start + 14_000, agreed: true)], maxRounds: 5,
                outcome: "agreed",
                leader: .init(engineLabel: leader.engine, modelLabel: leader.model,
                              steps: planned + [.init(kind: "agreed", at: start + 14_000, round: 2), .init(kind: "writing", at: start + 14_000)]))
        case "refused":
            made = HeavyTeamLine(
                phase: "done", startedAt: start, thoughtEndedAt: start + 26_000, updatedAt: start + 31_000, agents: (0..<3).map { index in
                    var next = expert(index, status: "done", messages: [Self.proposals[index % 4], Self.critiques[index % 4]], agrees: true)
                    next.engineLabel = "OpenRouter"
                    next.modelLabel = "Nemotron 3 Ultra"
                    return next
                },
                rounds: [.init(n: 1, kind: "propose", startedAt: start + 2_000, endedAt: start + 14_000),
                         .init(n: 2, kind: "critique", startedAt: start + 14_000, endedAt: start + 26_000, agreed: true)], maxRounds: 5,
                outcome: "agreed", refusals: [Self.refusal],
                leader: .init(engineLabel: "OpenRouter", modelLabel: "Nemotron 3 Ultra",
                              steps: planned + [.init(kind: "agreed", at: start + 26_000, round: 2), .init(kind: "writing", at: start + 26_000)]))
        default:
            // done: no agreement after 5 rounds, the leader decided
            made = HeavyTeamLine(
                phase: "done", startedAt: start, thoughtEndedAt: start + 26_000, updatedAt: start + 31_000, agents: (0..<4).map { index in
                    expert(index, status: "done", messages: [Self.proposals[index % 4], Self.critiques[index % 4]], agrees: index != 1)
                },
                rounds: (1...5).map { n in
                    let from = start + Double(n) * 4_000
                    return .init(n: n, kind: n == 1 ? "propose" : "critique", startedAt: from, endedAt: from + 3_500)
                }, maxRounds: 5,
                outcome: "decided", disagreements: ["who owns the data centre cutover", "export the rule base first"],
                leader: .init(engineLabel: leader.engine, modelLabel: leader.model,
                              steps: planned + [.init(kind: "decided", at: start + 26_000, round: 5), .init(kind: "writing", at: start + 26_000)]))
        }
        // `-heavyRefusal 1`: the refused seat's sentence under the header of any case (the desktop's `refusal=1`)
        if Self.argument("-heavyRefusal") == "1", made.refusals == nil { made.refusals = [Self.refusal] }
        // `-heavyFixedClock 1`: a live run reads 14s at every moment of the capture, as the desktop's fixed clock reads it
        if Self.argument("-heavyFixedClock") == "1", made.thoughtEndedAt == nil, Self.running(which) { made.thoughtEndedAt = start + 14_000 }
        return made
    }

    /// The desktop gallery's bot: a brown cat shape in its glossy skin (`shape=cat&color=brown&mascotSkin=glossy`), so
    /// every expert is that bot, not an owl in blue/green/orange (M-20261127-178). With `character`, an orange Shiba
    /// (`character=shiba&color=orange`): a round in its colour divides, and its pile is the Shiba again (D-20261126-037).
    private static func bot(busy: Bool, character: Bool = false) -> Bot {
        let material = argument("-heavyMaterial").flatMap { ["fluffy", "glass"].contains($0) ? $0 : nil }
        let look = character
            ? #"{"character":"shiba"}"#
            : #"{"character":"shape","shape":"cat","skins":{"shape":"glossy"},"material":"\#(material ?? "flat")"}"#
        let json = """
        {"id":"wren","threadId":"wren","name":"Wren","title":"","description":"","notifications":true,
         "color":"\(character ? "orange" : "brown")","unread":false,"busy":\(busy),"modelSelection":{"instanceId":"e","model":"m"},"createdAt":0,
         "mascotLook":\(look)}
        """
        return try! JSONDecoder().decode(Bot.self, from: Data(json.utf8))
    }
}
#endif
