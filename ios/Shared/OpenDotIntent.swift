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

    /// What opening Dot does in the app. The app sets it at launch (App/DotRequest.swift);
    /// the widget extension only names the intent and never runs it, so it stays nil there.
    @MainActor static var open: ((DotOperation, String?) async throws -> Void)?

    @MainActor
    func perform() async throws -> some IntentResult {
        try await Self.open?(operation, destination)
        return .result()
    }
}
