import Foundation

/// The signed-in person's counters and, on a solo server, their own devices.
public struct MyProfileSummary: Decodable, Equatable, Sendable {
    public struct Memory: Decodable, Equatable, Sendable {
        public let notes: Int
        public let proposals: Int
    }

    public struct Computers: Decodable, Equatable, Sendable {
        public struct Device: Decodable, Equatable, Sendable {
            public enum Kind: String, Decodable, Sendable { case computer, phone }

            public let name: String
            public let kind: Kind
            /// Milliseconds since the Unix epoch.
            public let lastSeenAt: Double
        }

        public let devices: [Device]
    }

    public let memory: Memory
    public let computers: Computers?
}

public extension CompanionClient {
    /// Older servers have no summary route. The profile can still open its
    /// sections and omit their figures.
    func myProfileSummary() async throws -> MyProfileSummary? {
        do {
            return try await send(makeRequest("GET", "/api/me/profile-summary"), as: MyProfileSummary.self)
        } catch let error as APIError where error.isRouteMissing {
            return nil
        }
    }
}
