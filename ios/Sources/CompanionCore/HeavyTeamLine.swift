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

        public init(n: Int, persona: String? = nil, engineLabel: String, modelLabel: String, status: String, messages: [String] = [], live: String? = nil, speaking: Bool? = nil, agrees: Bool? = nil, error: String? = nil) {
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

    /// How long the team thought, in seconds.
    public func thoughtSeconds(now: Double, running: Bool) -> Int {
        let end = thoughtEndedAt ?? (running ? now : updatedAt)
        return Swift.max(0, Int(((end - startedAt) / 1000).rounded()))
    }
}
