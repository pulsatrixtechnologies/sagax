// Settings > Account > Connected accounts > What serves what (#5180): GET /api/me/credential-serves.
// Reuses resolver verdicts; never a secret.
import Foundation

public struct CredentialServesView: Decodable, Equatable, Sendable {
    public var organization: Bool
    public var aspects: [CredentialServeAspectRow]
}

public struct CredentialServeAspectRow: Decodable, Equatable, Identifiable, Sendable {
    public var aspect: String
    public var forms: [CredentialServeFormRow]
    public var id: String { aspect }
}

public struct CredentialServeFormRow: Decodable, Equatable, Identifiable, Sendable {
    public var form: String
    public var via: String
    public var rank: Int
    public var state: String
    public var id: String { "\(form)-\(rank)" }
}

public extension CompanionClient {
    func credentialServes() async throws -> CredentialServesView {
        try await send(makeRequest("GET", "/api/me/credential-serves"), as: CredentialServesView.self)
    }
}
