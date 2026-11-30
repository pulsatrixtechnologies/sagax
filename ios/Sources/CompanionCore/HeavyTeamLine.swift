// A Heavy run's row (#5091, the desktop's #5089 and #5090), as the server
// writes it in `tool.team` (shared/heavy-team.ts): the experts, their
// personas and seats, every round, who speaks, each verdict, the outcome.
// The phone draws the same cell division as the desktop
// (HeavyTeamRowView.swift, HeavyDivisionView.swift, CompanionCore
// HeavyDivisionSim): the bot's mascot divides in place into one cell per
// expert and closes up into the row's pile. The engine is the server's alone.
import Foundation

public struct HeavyTeamLine: Codable, Hashable, Sendable {
    public struct Expert: Codable, Hashable, Sendable {
        public var n: Int
        public var persona: String?
        public var engineLabel: String
        public var modelLabel: String
        /// working, done, failed, stopped
        public var status: String
        public var messages: [String]
        public var live: String?
        public var speaking: Bool?
        public var agrees: Bool?
        public var error: String?
        /// Why a failed expert failed (access, credits, limit, model, unavailable, timeout, other): a timeout reads "No answer in time".
        public var cause: String?

        public init(n: Int, persona: String? = nil, engineLabel: String, modelLabel: String, status: String, messages: [String] = [], live: String? = nil, speaking: Bool? = nil, agrees: Bool? = nil, error: String? = nil, cause: String? = nil) {
            self.n = n
            self.persona = persona
            self.engineLabel = engineLabel
            self.modelLabel = modelLabel
            self.status = status
            self.messages = messages
            self.live = live
            self.speaking = speaking
            self.agrees = agrees
            self.error = error
            self.cause = cause
        }

        /// What the live preview shows for it, before it is worded (the desktop's agentPreview and failedPreview,
        /// src/lib/heavy-team.ts): one that failed says so first, then the last it wrote or why.
        public var preview: HeavyExpertPreview {
            if status == "failed" {
                let said = Self.oneLine(live ?? messages.last ?? error ?? "")
                return .failed(timeout: cause == "timeout", said: said.isEmpty ? nil : said)
            }
            let text = Self.oneLine(live ?? messages.last ?? "")
            if !text.isEmpty { return .said(text) }
            switch status {
            case "working": return .thinking
            case "stopped": return .stopped
            default: return .nothing
            }
        }

        /// The preview's words are dimmed (the desktop's text-ink-tertiary): one that failed, or one still thinking
        /// that has written nothing yet.
        public var previewDimmed: Bool {
            status == "failed" || (status == "working" && (live ?? "").isEmpty && messages.isEmpty)
        }

        /// Every run of white space folded to one space, trimmed: the desktop's `.replace(/\s+/g, " ").trim()`.
        static func oneLine(_ text: String) -> String {
            text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
    }

    public struct Round: Codable, Hashable, Sendable {
        public var n: Int
        /// propose, critique
        public var kind: String
        public var startedAt: Double
        public var endedAt: Double?
        public var agreed: Bool?

        public init(n: Int, kind: String, startedAt: Double, endedAt: Double? = nil, agreed: Bool? = nil) {
            self.n = n
            self.kind = kind
            self.startedAt = startedAt
            self.endedAt = endedAt
            self.agreed = agreed
        }
    }

    /// One step of the leader (shared/heavy-team.ts HeavyLeaderStep): planned,
    /// sent, processing, agreed, decided, writing.
    public struct LeaderStep: Codable, Hashable, Sendable {
        public var kind: String
        public var at: Double
        /// The round it happened in (agreed, decided).
        public var round: Int?

        public init(kind: String, at: Double, round: Int? = nil) {
            self.kind = kind
            self.at = at
            self.round = round
        }
    }

    public struct Leader: Codable, Hashable, Sendable {
        public var engineLabel: String
        public var modelLabel: String
        /// What the leader did, in order (the live line, the Thoughts sheet).
        public var steps: [LeaderStep]

        public init(engineLabel: String, modelLabel: String, steps: [LeaderStep] = []) {
            self.engineLabel = engineLabel
            self.modelLabel = modelLabel
            self.steps = steps
        }

        enum CodingKeys: String, CodingKey { case engineLabel, modelLabel, steps }

        public init(from decoder: Decoder) throws {
            let box = try decoder.container(keyedBy: CodingKeys.self)
            engineLabel = try box.decode(String.self, forKey: .engineLabel)
            modelLabel = try box.decode(String.self, forKey: .modelLabel)
            // steps that do not read are left out, never the row (a row from before them has none)
            steps = (try? box.decodeIfPresent([LeaderStep].self, forKey: .steps)) ?? []
        }
    }

    /// A seat that refused its expert (shared/heavy-team.ts HeavyRefusalLine,
    /// M-20261123-040): the expert went on with `replacedBy`, or left the team
    /// when no other seat was free.
    public struct Refusal: Codable, Hashable, Sendable {
        public struct Seat: Codable, Hashable, Sendable {
            public var engineLabel: String
            public var modelLabel: String

            public init(engineLabel: String, modelLabel: String) {
                self.engineLabel = engineLabel
                self.modelLabel = modelLabel
            }
        }

        /// The expert that sat there.
        public var n: Int
        public var persona: String?
        public var engineLabel: String
        public var modelLabel: String
        /// access, credits, limit, model, unavailable, timeout, other
        public var cause: String
        /// The provider's HTTP status, when it gave one.
        public var status: Int?
        /// The provider's own short reason, in its words.
        public var detail: String?
        public var replacedBy: Seat?

        public init(n: Int, persona: String? = nil, engineLabel: String, modelLabel: String, cause: String, status: Int? = nil, detail: String? = nil, replacedBy: Seat? = nil) {
            self.n = n
            self.persona = persona
            self.engineLabel = engineLabel
            self.modelLabel = modelLabel
            self.cause = cause
            self.status = status
            self.detail = detail
            self.replacedBy = replacedBy
        }
    }

    /// The step the leader is on: the last one (the desktop's leaderNow).
    public var leaderNow: LeaderStep {
        leader.steps.last ?? LeaderStep(kind: "processing", at: startedAt)
    }

    /// planning, agents, leader, done, stopped
    public var phase: String
    public var startedAt: Double
    public var thoughtEndedAt: Double?
    public var updatedAt: Double
    public var agents: [Expert]
    public var rounds: [Round]
    public var maxRounds: Int
    /// agreed, decided
    public var outcome: String?
    public var disagreements: [String]?
    /// Auto chose Heavy on its own: big, risky.
    public var auto: String?
    /// The seats that refused, each with its real cause (M-20261123-040).
    public var refusals: [Refusal]?
    public var leader: Leader

    enum CodingKeys: String, CodingKey {
        case phase, startedAt, thoughtEndedAt, updatedAt, agents, rounds, maxRounds, outcome, disagreements, auto, refusals, leader
    }

    public init(phase: String, startedAt: Double, thoughtEndedAt: Double? = nil, updatedAt: Double, agents: [Expert], rounds: [Round] = [], maxRounds: Int = 5, outcome: String? = nil, disagreements: [String]? = nil, auto: String? = nil, refusals: [Refusal]? = nil, leader: Leader) {
        self.phase = phase
        self.startedAt = startedAt
        self.thoughtEndedAt = thoughtEndedAt
        self.updatedAt = updatedAt
        self.agents = agents
        self.rounds = rounds
        self.maxRounds = maxRounds
        self.outcome = outcome
        self.disagreements = disagreements
        self.auto = auto
        self.refusals = refusals
        self.leader = leader
    }

    public init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        phase = try box.decode(String.self, forKey: .phase)
        startedAt = try box.decode(Double.self, forKey: .startedAt)
        thoughtEndedAt = try box.decodeIfPresent(Double.self, forKey: .thoughtEndedAt)
        updatedAt = (try? box.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? startedAt
        agents = (try? box.decodeIfPresent([Expert].self, forKey: .agents)) ?? []
        // a row from before the rounds (#4924) has none
        rounds = (try? box.decodeIfPresent([Round].self, forKey: .rounds)) ?? []
        maxRounds = (try? box.decodeIfPresent(Int.self, forKey: .maxRounds)) ?? 5
        outcome = try? box.decodeIfPresent(String.self, forKey: .outcome)
        disagreements = try? box.decodeIfPresent([String].self, forKey: .disagreements)
        auto = try? box.decodeIfPresent(String.self, forKey: .auto)
        // a refusal that does not read leaves the list out, never the row (a row from before them has none)
        refusals = try? box.decodeIfPresent([Refusal].self, forKey: .refusals)
        leader = (try? box.decode(Leader.self, forKey: .leader)) ?? Leader(engineLabel: "", modelLabel: "")
    }

    /// The row shows a live run: the server patched it and the chat's turn still works.
    public func isRunning(busy: Bool) -> Bool {
        busy && (phase == "planning" || phase == "agents" || phase == "leader")
    }

    /// The round running now, if any.
    public var currentRound: Round? {
        guard let last = rounds.last, last.endedAt == nil else { return nil }
        return last
    }

    /// What the row's header says, before it is worded (the desktop's heavyHeader, src/lib/heavy-team.ts): the
    /// leader picking the team, then "Experts proposing" or "Experts critiquing" by the kind of the round that
    /// runs, the round that just ended between two of them, "Thought for" after. A run nobody patches any more
    /// (the server restarted, the turn was stopped) never reads as thinking.
    public func header(busy: Bool) -> HeavyTeamHeader {
        let working = phase == "planning" || phase == "agents"
        if phase == "stopped" || (working && !busy) { return .stopped }
        if phase == "planning" { return .planning }
        if phase == "agents" {
            if let current = currentRound {
                return current.kind == "critique" ? .critiquing(round: current.n) : .proposing(round: current.n)
            }
            if let round = rounds.last { return .betweenRounds(round: round.n) }
            return .running
        }
        return .thought
    }

    /// The live preview under the header shows while the team works, once it has at least one expert (the
    /// desktop's `working && line.agents.length > 0`): never while the leader still picks the team.
    public func showsPreview(busy: Bool) -> Bool {
        (phase == "planning" || phase == "agents") && busy && !agents.isEmpty
    }

    /// How long the team thought, in milliseconds (worded by `ParallelCardState.elapsed(ms:)`).
    public func thoughtMs(now: Double, running: Bool) -> Double {
        let end = thoughtEndedAt ?? (running ? now : updatedAt)
        return Swift.max(0, end - startedAt)
    }
}

/// The row's header of a Heavy run, before it is worded (HeavyTeamLine.header(busy:)).
public enum HeavyTeamHeader: Equatable, Sendable {
    /// "Stopped after 8s"
    case stopped
    /// "Leader picking the team · 2s"
    case planning
    /// "Experts proposing · round 1 of 5 · 6s"
    case proposing(round: Int)
    /// "Experts critiquing · round 2 of 5 · 9s"
    case critiquing(round: Int)
    /// Between two rounds, the one that just ended: "Experts thinking · round 2 of 5 · 9s"
    case betweenRounds(round: Int)
    /// "Experts thinking · 3s", a run with no round yet
    case running
    /// "Thought for 8s"
    case thought
}

/// What an expert shows in the row's live preview, before it is worded (HeavyTeamLine.Expert.preview).
public enum HeavyExpertPreview: Equatable, Sendable {
    /// What it is writing, else its last message, on one line.
    case said(String)
    /// It failed: "Did not finish" ("No answer in time" for a timeout), then the last it wrote or why, when any.
    case failed(timeout: Bool, said: String?)
    /// "Thinking…": at work, nothing written yet.
    case thinking
    /// "Stopped"
    case stopped
    /// "Nothing written"
    case nothing
}
