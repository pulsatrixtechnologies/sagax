import Foundation

@MainActor
public protocol PhoneTimerSystem {
    func authorize() async throws
    /// `label`: the name the bot gave the timer, shown on its countdown and alert.
    func start(id: UUID, seconds: Double, label: String?) async throws -> UUID
    func create(id: UUID, alarm: PhoneAlarm) async throws -> UUID
    func status(id: UUID) throws -> String?
    func cancel(id: UUID) throws
}

@MainActor
public final class PhoneTimers {
    private let system: any PhoneTimerSystem
    private let defaults: UserDefaults

    public init(system: any PhoneTimerSystem, defaults: UserDefaults = .standard) {
        self.system = system
        self.defaults = defaults
    }

    // Pairing IDs rotate. Scope people to their server, and keep the demo separate.
    public static func owner(_ connection: Connection?, principal: String?, demo: Bool) -> String? {
        if demo { return "demo" }
        guard let connection else { return nil }
        let server = connection.serverEnvironmentId ?? "\(connection.host.lowercased()):\(connection.port)"
        return try? JSONEncoder().encode([server, principal ?? ""]).base64EncodedString()
    }

    /// The signed-in account loads after launch. A timer filed before it is known sits under
    /// nobody, and the same person can no longer cancel it once the account has loaded: the
    /// phone asks who is signed in before it takes a timer or alarm change.
    public static func needsAccount(_ requests: [PhoneToolRequest], accountLoaded: Bool, demo: Bool) -> Bool {
        !accountLoaded && !demo && requests.contains { $0.tool == .alarms && $0.writes }
    }

    private enum Failure: String, LocalizedError {
        case invalid = "A timer needs 1 to 86400 whole seconds."
        case alarm = "An alarm needs a label, hour and minute."
        case unknown = "No matching timer or alarm was started by this bot on this phone."
        case unconfirmed = "The phone could not confirm the timer change."
        var errorDescription: String? { rawValue }
    }

    private struct Entry: Codable {
        var id: UUID
        let label: String?
        let isAlarm: Bool
        var confirmed = false
    }

    private var pending: [String: Task<WidgetJSON, Error>] = [:]

    private func scope(_ owner: String, _ bot: String) throws -> String {
        "phoneTimers." + (try JSONEncoder().encode([owner, bot])).base64EncodedString()
    }

    private func records(_ scope: String) throws -> [String: Entry] {
        guard let data = defaults.data(forKey: scope) else { return [:] }
        return try JSONDecoder().decode([String: Entry].self, from: data)
    }

    private func remember(_ entry: Entry, key: String, scope: String) throws {
        var entries = try records(scope)
        entries[key] = entry
        defaults.set(try JSONEncoder().encode(entries), forKey: scope)
    }

    private func target(_ request: PhoneToolRequest, scope: String) throws -> Entry {
        guard let id = request.string("timerId").flatMap(UUID.init),
              let entry = try records(scope).values.first(where: { $0.id == id }) else { throw Failure.unknown }
        return entry
    }

    // Only local records supply the cancellation label and kind.
    public func card(_ request: PhoneToolRequest, connection: String) -> PhoneToolRequest {
        guard request.tool == .alarms, request.action == "cancel_timer" else { return request }
        var copy = request
        let entry = try? target(request, scope: scope(connection, request.botId))
        copy.args["label"] = entry?.label.map(WidgetJSON.string)
        copy.args["isAlarm"] = .bool(entry?.isAlarm == true)
        return copy
    }

    public func run(_ request: PhoneToolRequest, connection: String) async throws -> WidgetJSON {
        guard request.writes, request.tool == .alarms, !connection.isEmpty,
              !request.botId.isEmpty, !request.id.isEmpty else { throw Failure.unknown }
        let scope = try scope(connection, request.botId)
        switch request.action {
        case "start_timer", "create":
            let key = scope + "." + request.id
            if let task = pending[key] { return try await task.value }
            let task = Task { try await self.start(scope: scope, request: request) }
            pending[key] = task
            defer { pending[key] = nil }
            return try await task.value
        case "cancel_timer":
            let id = try target(request, scope: scope).id
            try await system.authorize()
            guard try system.status(id: id) != nil else { return result(id, "inactive") }
            try system.cancel(id: id)
            guard try system.status(id: id) == nil else { throw Failure.unconfirmed }
            return result(id, "cancelled")
        default:
            throw Failure.unknown
        }
    }

    private func start(scope: String, request: PhoneToolRequest) async throws -> WidgetJSON {
        let label = request.string("label")
        let alarm: PhoneAlarm?
        let seconds = request.args["durationSeconds"]?.number ?? 0
        if request.action == "create" {
            guard let label, let hour = request.int("hour"), (0...23).contains(hour),
                  let minute = request.int("minute"), (0...59).contains(minute) else { throw Failure.alarm }
            alarm = PhoneAlarm(label: label, hour: hour, minute: minute)
        } else {
            guard (1...86400).contains(seconds), Int(exactly: seconds) != nil else { throw Failure.invalid }
            alarm = nil
        }
        try await system.authorize()
        var entry = try records(scope)[request.id] ?? Entry(id: UUID(), label: label, isAlarm: alarm != nil)
        var status = try system.status(id: entry.id)
        if !entry.confirmed {
            // Reuse the reservation after interruption, including a crash just after scheduling.
            if status == nil {
                try remember(entry, key: request.id, scope: scope)
                if let alarm {
                    entry.id = try await system.create(id: entry.id, alarm: alarm)
                } else {
                    entry.id = try await system.start(id: entry.id, seconds: seconds, label: entry.label)
                }
                try remember(entry, key: request.id, scope: scope)
                status = try system.status(id: entry.id)
            }
            guard status != nil else { throw Failure.unconfirmed }
            entry.confirmed = true
            try remember(entry, key: request.id, scope: scope)
        }
        if let alarm {
            guard status != nil else { throw Failure.unconfirmed }
            return PhoneToolShaping.createdAlarm(alarm, timerId: entry.id)
        }
        return result(entry.id, status ?? "inactive")
    }

    private func result(_ id: UUID, _ status: String) -> WidgetJSON {
        .object(["timerId": .string(id.uuidString), "status": .string(status)])
    }
}
