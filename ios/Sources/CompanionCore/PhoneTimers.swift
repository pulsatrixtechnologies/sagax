import Foundation

@MainActor
public protocol PhoneTimerSystem {
    func authorize() async throws
    func start(id: UUID, seconds: Double) async throws -> UUID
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

    private enum Failure: String, LocalizedError {
        case invalid = "A timer needs a positive whole number of seconds."
        case unknown = "No matching timer was started by this bot on this phone."
        case unconfirmed = "The phone could not confirm the timer change."
        var errorDescription: String? { rawValue }
    }

    private var pending: [String: Task<WidgetJSON, Error>] = [:]

    public func run(_ request: PhoneToolRequest, connection: String) async throws -> WidgetJSON {
        guard request.writes, request.tool == .alarms, !connection.isEmpty,
              !request.botId.isEmpty, !request.id.isEmpty else { throw Failure.unknown }
        let scope = "phoneTimers." + (try JSONEncoder().encode([connection, request.botId])).base64EncodedString()
        switch request.action {
        case "start_timer":
            guard let seconds = request.args["durationSeconds"]?.number,
                  seconds > 0, Int(exactly: seconds) != nil else { throw Failure.invalid }
            let key = scope + "." + request.id
            if let task = pending[key] { return try await task.value }
            let task = Task {
                try await self.start(scope: scope, request: request.id, seconds: seconds)
            }
            pending[key] = task
            defer { pending[key] = nil }
            return try await task.value
        case "cancel_timer":
            guard let id = request.string("timerId").flatMap(UUID.init),
                  records(scope).values.contains(id.uuidString) else { throw Failure.unknown }
            try await system.authorize()
            guard try system.status(id: id) != nil else { return result(id, "inactive") }
            try system.cancel(id: id)
            guard try system.status(id: id) == nil else { throw Failure.unconfirmed }
            return result(id, "cancelled")
        default:
            throw Failure.unknown
        }
    }

    private func records(_ scope: String) -> [String: String] {
        defaults.dictionary(forKey: scope) as? [String: String] ?? [:]
    }

    private func remember(_ id: UUID, for request: String, scope: String) {
        var entries = records(scope)
        entries[request] = id.uuidString
        defaults.set(entries, forKey: scope)
    }

    private func start(scope: String, request: String, seconds: Double) async throws -> WidgetJSON {
        try await system.authorize()
        if let id = records(scope)[request].flatMap(UUID.init) {
            return result(id, try system.status(id: id) ?? "inactive")
        }
        // Reserve the ID before suspension so a relaunch can reconcile with AlarmKit.
        let proposed = UUID()
        remember(proposed, for: request, scope: scope)
        let id = try await system.start(id: proposed, seconds: seconds)
        if id != proposed { remember(id, for: request, scope: scope) }
        guard let status = try system.status(id: id) else { throw Failure.unconfirmed }
        return result(id, status)
    }

    private func result(_ id: UUID, _ status: String) -> WidgetJSON {
        .object(["timerId": .string(id.uuidString), "status": .string(status)])
    }
}
