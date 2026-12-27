import Foundation

/// Bot remote hosts (unattended places) and temporary remote-support sessions.
public extension CompanionClient {
    /// `GET /api/bots/:id/remote-hosts`
    func botRemoteHosts(botId: String) async throws -> BotRemoteHostsAnswer {
        guard Self.validRouteID(botId) else { throw APIError.badURL }
        return try await send(makeRequest("GET", "/api/bots/\(botId)/remote-hosts"), as: BotRemoteHostsAnswer.self)
    }

    /// `POST /api/bots/:id/remote-hosts` `{ hostId }`
    @discardableResult
    func attachBotRemoteHost(botId: String, hostId: String) async throws -> [String] {
        guard Self.validRouteID(botId), Self.validRouteID(hostId) else { throw APIError.badURL }
        struct Body: Encodable { var hostId: String }
        struct Answer: Decodable { var remoteHosts: [String]? }
        let answer = try await send(
            makeRequest("POST", "/api/bots/\(botId)/remote-hosts", encodedBody: Body(hostId: hostId)),
            as: Answer.self
        )
        return answer.remoteHosts ?? []
    }

    /// `DELETE /api/bots/:id/remote-hosts/:hostId`
    @discardableResult
    func detachBotRemoteHost(botId: String, hostId: String) async throws -> [String] {
        guard Self.validRouteID(botId), Self.validRouteID(hostId) else { throw APIError.badURL }
        struct Answer: Decodable { var remoteHosts: [String]? }
        let answer = try await send(
            makeRequest("DELETE", "/api/bots/\(botId)/remote-hosts/\(hostId)"),
            as: Answer.self
        )
        return answer.remoteHosts ?? []
    }

    /// `POST /api/bots/:id/remote-hosts/:hostId/open`
    @discardableResult
    func openBotRemoteHost(botId: String, hostId: String) async throws -> String {
        guard Self.validRouteID(botId), Self.validRouteID(hostId) else { throw APIError.badURL }
        struct Answer: Decodable { var code: String? }
        let answer = try await send(
            makeRequest("POST", "/api/bots/\(botId)/remote-hosts/\(hostId)/open", body: [:]),
            as: Answer.self
        )
        return answer.code ?? ""
    }

    /// `GET /api/bots/:id/remote-sessions`
    func botRemoteSessions(botId: String) async throws -> [RemoteSessionView] {
        guard Self.validRouteID(botId) else { throw APIError.badURL }
        return try await send(
            makeRequest("GET", "/api/bots/\(botId)/remote-sessions"),
            as: RemoteSessionsAnswer.self
        ).sessions
    }

    /// `POST /api/bots/:id/remote-sessions/:id/close` (or the project's close route).
    func closeBotRemoteSession(botId: String, sessionId: String) async throws {
        guard Self.validRouteID(botId), Self.validRouteID(sessionId) else { throw APIError.badURL }
        try await send(makeRequest("POST", "/api/bots/\(botId)/remote-sessions/\(sessionId)/close", body: [:]))
    }

    /// Focus / open a temporary session for control.
    func focusBotRemoteSession(botId: String, sessionId: String) async throws {
        guard Self.validRouteID(botId), Self.validRouteID(sessionId) else { throw APIError.badURL }
        try await send(makeRequest("POST", "/api/bots/\(botId)/remote-sessions/\(sessionId)/focus", body: [:]))
    }
}

public extension CompanionClient {
    func controlSocket(botId: String, sessionId: String) throws -> URLSessionWebSocketTask {
        guard Self.validRouteID(botId), Self.validRouteID(sessionId) else { throw APIError.badURL }
        var request = try makeRequest("GET", "/api/bots/\(botId)/remote-sessions/\(sessionId)/control")
        guard let url = request.url, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw APIError.badURL
        }
        parts.scheme = parts.scheme == "https" ? "wss" : "ws"
        guard let socketURL = parts.url else { throw APIError.badURL }
        request.url = socketURL
        // The 20 seconds of an ordinary call mean nothing on a screen that
        // stays still, so this one matches the event stream. It never finds
        // a loss either: once a socket is open, URLSession was measured
        // holding a silent one for 100 seconds, pings unanswered included.
        // RemoteHeartbeat does.
        request.timeoutInterval = 90
        let socket = session.webSocketTask(with: request)
        socket.maximumMessageSize = 8 * 1024 * 1024 + 1
        return socket
    }

    /// A lost response to a renewal must never trigger another POST.
    func recoverControl(botId: String, sessionId: String) async throws -> RemoteSessionView? {
        struct Status: Decodable {
            var session: RemoteSessionView?
            var closed, expired, renewable: Bool?
        }
        struct Replacement: Decodable { var session, botId: String }
        guard Self.validRouteID(botId), Self.validRouteID(sessionId) else { throw APIError.badURL }
        var id = sessionId
        let deadline = Date().addingTimeInterval(130)
        var delay = 250
        while Date() < deadline {
            try await Task.sleep(nanoseconds: UInt64(delay) * 1_000_000)
            delay = min(5000, delay * 2)
            let path = "/api/bots/\(botId)/remote-sessions/\(id)"
            var request = try makeRequest("GET", path)
            request.setValue("1", forHTTPHeaderField: "x-remote-resume")
            request.cachePolicy = .reloadIgnoringLocalCacheData
            request.timeoutInterval = 8
            let status: Status
            do { status = try await send(request, as: Status.self) }
            catch APIError.status(let code, _) where [401, 403, 404, 410].contains(code) { return nil }
            catch { continue }
            try Task.checkCancellation()
            guard status.closed != true, status.expired != true else { return nil }
            if let row = status.session { return row.id == id && row.state == "connected" ? row : nil }
            guard status.renewable == true else { return nil }
            if id != sessionId { continue }
            let next = try await send(makeRequest("POST", path + "/resume", body: [:]), as: Replacement.self)
            guard next.botId == botId, next.session != id, Self.validRouteID(next.session) else { return nil }
            id = next.session
        }
        return nil
    }
}
