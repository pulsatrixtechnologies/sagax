import Foundation

private struct ShapeAvatarGenerateReply: Decodable {
    var def: MascotAvatarDef?
    var error: String?
}

extension CompanionClient {
    /// Generate a definition on the same route as the desktop picker.
    public func generateShapeAvatar(botId: String, direction: String) async throws -> MascotAvatarDef {
        struct Body: Encodable { var direction: String }
        let bounded = String(direction.trimmingCharacters(in: .whitespacesAndNewlines).prefix(ShapeAvatarGenerate.directionMax))
        let reply: ShapeAvatarGenerateReply = try await send(
            makeRequest("POST", "/api/bots/\(botId)/shape-avatar/generate", encodedBody: Body(direction: bounded)),
            as: ShapeAvatarGenerateReply.self
        )
        if let message = reply.error, !message.isEmpty {
            throw APIError.transport(message)
        }
        guard let def = reply.def else {
            throw APIError.transport("Shape avatar generate returned no definition.")
        }
        return def
    }
}
