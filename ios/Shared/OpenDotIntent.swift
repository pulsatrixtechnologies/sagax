import AppIntents
import CompanionCore
import Foundation

enum DotOperation: String, AppEnum {
    case write, dictate, call
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Action"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .write: "Write", .dictate: "Dictate", .call: "Call"
    ]
}

/// A foreground intent keeps the microphone actions off the public URL scheme.
struct OpenDotIntent: AppIntent {
    static var isDiscoverable = false
    static var title: LocalizedStringResource = "Open Dot"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Action", default: .write) var operation: DotOperation
    @Parameter(title: "Dot") var destination: String?

    init() {}

    init(_ action: DotOperation, dot: DotIdentity, connection: String) {
        operation = action
        destination = Self.target(connection, dot.id)
    }

    static func target(_ connection: String, _ id: String) -> String {
        connection + "/" + id
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !DOT_WIDGET_EXTENSION
        let session = SessionHub.session
        session.connect()
        for _ in 0..<60 where session.status != .live || session.state.bots.isEmpty {
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        guard session.status == .live, let connection = session.connection?.id,
              let bot = DotIdentity.primary(session.state.bots, viewer: session.account?.principalId),
              destination == nil || destination == Self.target(connection, bot.id) else { return .result() }
        let action = CallController.shared.active ? DotOperation.write : operation
        session.openBot(id: bot.id)
        session.pendingDot = DotRequest(connection: connection, bot: bot.id, action: action)
        #endif
        return .result()
    }
}
