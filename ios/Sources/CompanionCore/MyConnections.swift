// Settings > My connections (Mes connexions), organization servers only
// (`src/components/settings/MyConnectionsSettings.tsx`, `src/lib/my-connections.ts`,
// server/routes/person-connections.ts): the person's own GitHub account and
// their own MCP servers. The server never sends a token back. The companion
// sidecar does not list these routes (`SurfaceFeature.myConnections`).
import Foundation

public struct MyConnections: Decodable, Equatable, Sendable {
    public struct GitHub: Decodable, Equatable, Sendable {
        /// none, pending, connected, error
        public var state: String
        public var deviceFlow: Bool
        public var userCode: String?
        public var verificationUri: String?
        public var login: String?
        public var error: String?

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            state = try c.decode(String.self, forKey: .state)
            deviceFlow = try c.decodeIfPresent(Bool.self, forKey: .deviceFlow) ?? false
            userCode = try c.decodeIfPresent(String.self, forKey: .userCode)
            verificationUri = try c.decodeIfPresent(String.self, forKey: .verificationUri)
            login = try c.decodeIfPresent(String.self, forKey: .login)
            error = try c.decodeIfPresent(String.self, forKey: .error)
        }

        private enum CodingKeys: String, CodingKey { case state, deviceFlow, userCode, verificationUri, login, error }
    }

    public struct Server: Decodable, Equatable, Sendable, Identifiable {
        public var name: String
        /// remote or stdio
        public var kind: String
        public var domain: String?
        public var command: String?
        /// none, token, oauth, github (remote)
        public var auth: String?
        public var enabled: Bool
        public var authState: String
        public var authError: String?
        public var authPending: Bool?
        /// The address is on a Tailscale network: the person's bots reach it
        /// through their own node and nobody else's (the server answers this,
        /// per person). The row names that path once.
        public var tailnet: Bool
        /// The address is a port on the person's own computer: their bots
        /// reach it through their own desktop tunnel and nobody else's. The row
        /// names that path once.
        public var ownComputer: Bool
        /// Why the mount leaves this address out of the turns right now, the
        /// server's own address check (`private_address`, `tailnet_off`,
        /// `route_not_ready`, `computer_off`, `computer_network_off`,
        /// `computer_outdated`, the reasons of `shared/capabilities.ts`). Nil: nothing blocks it, and the row says
        /// its sign-in state.
        public var pathState: String?
        public var id: String { name }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            kind = try c.decode(String.self, forKey: .kind)
            domain = try c.decodeIfPresent(String.self, forKey: .domain)
            command = try c.decodeIfPresent(String.self, forKey: .command)
            auth = try c.decodeIfPresent(String.self, forKey: .auth)
            enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
            authState = try c.decodeIfPresent(String.self, forKey: .authState) ?? "error"
            authError = try c.decodeIfPresent(String.self, forKey: .authError)
            authPending = try c.decodeIfPresent(Bool.self, forKey: .authPending)
            tailnet = try c.decodeIfPresent(Bool.self, forKey: .tailnet) ?? false
            ownComputer = try c.decodeIfPresent(Bool.self, forKey: .ownComputer) ?? false
            pathState = try c.decodeIfPresent(String.self, forKey: .pathState)
        }

        private enum CodingKeys: String, CodingKey { case name, kind, domain, command, auth, enabled, authState, authError, authPending, tailnet, ownComputer, pathState }

        public var isRemote: Bool { kind == "remote" }
        /// An OAuth server that is not signed in offers Sign in; a signed-in one Sign out.
        public var offersSignIn: Bool { isRemote && auth == "oauth" && authState != "connected" }
        public var offersSignOut: Bool { isRemote && auth == "oauth" && authState == "connected" }

        /// The words of a path state, as the string catalog's keys: the
        /// desktop's own sentences (`capabilities.reason.*`,
        /// `src/lib/capabilities.ts`), one per reason.
        public static let pathStateWords: [String: String] = [
            "private_address": "Its address is private: this server cannot reach it.",
            "tailnet_off": "Its address is on your Tailscale network, which is not connected: your bots reach it only through your own node.",
            "route_not_ready": "Its address is on your Tailscale network, and this server has no path into it yet: it stays saved and out of your turns.",
            "computer_off": "Its address is on your own computer, which is not connected to this server: your bots reach it only through Sagax running there.",
            "computer_network_off": "Its address is on your own computer, where \"Route traffic through this computer\" is off: turn it on so your bots can reach it.",
            "computer_outdated": "Its address is on your own computer, where the Sagax app is too old to reach it: update Sagax on that computer.",
            "enrolled_off": "It runs on a computer you enrolled for remote access, which is not answering right now: turn that computer on.",
            "path_not_allowed": "Your rule for the computer that reaches it keeps your bots out: change it in Remote sessions.",
            "network_computer_off": "It is on your private network, reached through Sagax running on your computer, which is not connected to this server.",
            "network_routing_off": "It is on your private network, reached through your computer, where \"Route traffic through this computer\" is off: turn it on so your bots can reach it.",
        ]

        /// The add and edit forms meet five codes the row never shows.
        /// Same sentences as the desktop (`capabilities.reason.*`).
        public static let formOnlyRefusalWords: [String: String] = [
            "https_required": "A personal MCP server uses https://, or http:// on your own computer or your own Tailscale network.",
            "unresolved": "This server cannot find that address: check its name.",
            "no_environment": "It needs your environment, which is not set up.",
            "https_on_computer": "A server on your own computer is reached with http://: https:// cannot work there.",
            "oauth_on_computer": "A server on your own computer signs in with a token or not at all: this server cannot open its sign-in page.",
        ]

        /// Every refusal code the add and edit forms word themselves.
        /// A code this build does not know is absent: the form keeps the
        /// server's own sentence (`personalServerError` on the desktop).
        public static let formRefusalWords: [String: String] = pathStateWords.merging(formOnlyRefusalWords) { _, form in form }

        public static func formRefusal(code: String?, serverMessage: String?, words: (String) -> String) -> String {
            if let code, let key = formRefusalWords[code] { return words(key) }
            return serverMessage ?? ""
        }

        /// The words of a sign-in state, as the string catalog's keys.
        public static let authStateWords: [String: String] = [
            "connected": "connected",
            "ready": "ready",
            "needs_sign_in": "sign-in needed",
            "needs_github": "connect GitHub first",
            "needs_token": "token needed",
            "expired": "sign-in expired",
            "no_environment": "no server environment on this server",
        ]

        /// The second line of this server's row on the iPhone and in the
        /// desktop window, as `src/components/plugins/PersonalServers.tsx` says
        /// it: where it lives, the path a tailnet server takes (named once),
        /// then one state. A server the mount leaves out of the turns says why
        /// (`pathState`) in place of "connected" or "ready", so the row and the
        /// turn never disagree. Every word goes through `localized` (the app's
        /// catalog).
        public func rowLine(_ localized: (String) -> String) -> String {
            var parts = [isRemote ? (domain ?? "") : String(format: localized("%@ in your server environment"), command ?? "")]
            if isRemote && tailnet { parts.append(localized("on your Tailscale network")) }
            if isRemote && ownComputer { parts.append(localized("on your own computer")) }
            if isRemote, let reason = pathState, let words = Self.pathStateWords[reason] {
                parts.append(localized(words))
            } else {
                parts.append(localized(Self.authStateWords[authState] ?? "error"))
            }
            return parts.joined(separator: " · ")
        }
    }

    public var github: GitHub
    public var servers: [Server]
    public var sandbox: Bool

    /// A GitHub code or a server sign-in waits: ask again every two seconds.
    public var waiting: Bool { github.state == "pending" || servers.contains { $0.isRemote && $0.authPending == true } }
}

/// A server to add: an address (`auth` none, token, oauth, github) or a
/// command that runs in the person's server environment.
public enum NewPersonalServer: Equatable, Sendable {
    case remote(name: String, url: String, auth: String, token: String?)
    case command(name: String, command: String, args: [String], env: [String: String])
}

/// A refusal of adding or editing a personal server. `code` is the one the
/// server sent; the form words a code it knows and keeps `serverMessage`
/// for any other.
public struct PersonalServerFormFailure: Error, Equatable, Sendable {
    public var status: Int
    public var code: String?
    public var serverMessage: String?

    public init(status: Int, code: String?, serverMessage: String?) {
        self.status = status
        self.code = code
        self.serverMessage = serverMessage
    }

    public func sentence(_ words: (String) -> String) -> String {
        MyConnections.Server.formRefusal(code: code, serverMessage: serverMessage, words: words)
    }
}

public enum MyConnectionsRules {
    public static let githubMCPURL = "https://api.githubcopilot.com/mcp/"

    /// What an add or edit form shows. A personal-server refusal is worded
    /// from its code; every other error stays the sentence the client already
    /// had.
    public static func shown(_ error: Error, words: (String) -> String) -> String {
        guard let failure = error as? PersonalServerFormFailure else { return error.localizedDescription }
        return failure.sentence(words)
    }

    /// A server's name in the routes: `[a-z][a-z0-9_-]{0,31}`.
    public static func validServerName(_ name: String) -> Bool {
        let bytes = Array(name.utf8)
        guard (1...32).contains(bytes.count), (97...122).contains(bytes[0]) else { return false }
        return bytes.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 95 || $0 == 45 }
    }

    /// `suggestServerName`: a lowercase, safe name from an address or a command.
    public static func suggestName(_ source: String) -> String {
        var base = source.trimmingCharacters(in: .whitespacesAndNewlines)
        if let url = URL(string: base), let host = url.host, url.scheme != nil {
            var h = host
            for prefix in ["www.", "mcp.", "api."] where h.hasPrefix(prefix) { h = String(h.dropFirst(prefix.count)); break }
            base = h.split(separator: ".").first.map(String.init) ?? ""
        } else {
            base = base.split(whereSeparator: { $0 == " " || $0 == "/" || $0 == "@" || $0.isNewline }).last.map(String.init) ?? ""
        }
        var name = ""
        var lastDash = false
        for ch in base.lowercased() {
            if ch.isASCII, ch.isLetter || ch.isNumber || ch == "_" || ch == "-" {
                name.append(ch); lastDash = ch == "-"
            } else if !lastDash {
                name.append("-"); lastDash = true
            }
        }
        while let first = name.first, !(first.isASCII && first.isLetter) { name.removeFirst() }
        while name.hasSuffix("-") { name.removeLast() }
        name = String(name.prefix(32))
        return name.isEmpty ? "server" : name
    }

    /// `parseEnvLines`: "KEY=value" lines; a line without "=" is returned as the error.
    public static func parseEnv(_ text: String) -> Result<[String: String], EnvLineError> {
        var env: [String: String] = [:]
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            guard let index = line.firstIndex(of: "="), index != line.startIndex else { return .failure(EnvLineError(line: line)) }
            env[String(line[..<index]).trimmingCharacters(in: .whitespaces)] = String(line[line.index(after: index)...])
        }
        return .success(env)
    }

    public struct EnvLineError: Error, Equatable { public var line: String }

    /// `parseArgsLine`: spaces split, quotes keep an argument whole.
    public static func parseArgs(_ text: String) -> [String] {
        var out: [String] = []
        var current = ""
        var quote: Character?
        var started = false
        for ch in text {
            if let q = quote {
                if ch == q { quote = nil } else { current.append(ch) }
            } else if ch == "\"" || ch == "'" {
                quote = ch; started = true
            } else if ch.isWhitespace {
                if started { out.append(current); current = ""; started = false }
            } else {
                current.append(ch); started = true
            }
        }
        if started { out.append(current) }
        return out
    }
}

public extension CompanionClient {
    /// `GET /api/me/connections`.
    func myConnections() async throws -> MyConnections {
        try await send(makeRequest("GET", "/api/me/connections"), as: MyConnections.self)
    }

    /// `POST /api/me/github/device`: a code to type at GitHub.
    func startGithubDevice() async throws {
        try await send(makeRequest("POST", "/api/me/github/device", body: [:]))
    }

    /// `POST /api/me/github/token {token}`. The token goes to the server and is never read back.
    func connectGithubToken(_ token: String) async throws {
        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw APIError.badURL }
        try await send(makeRequest("POST", "/api/me/github/token", body: ["token": trimmed]))
    }

    /// `DELETE /api/me/github`.
    func disconnectGithub() async throws {
        try await send(makeRequest("DELETE", "/api/me/github"))
    }

    /// `POST /api/me/mcp/servers`. A refusal keeps the server's `code` so the
    /// form can word it (`PersonalServerFormFailure`); the English sentence
    /// is only the fallback for a code this build does not know.
    func addPersonalServer(_ server: NewPersonalServer) async throws {
        let (data, response) = try await perform(try addPersonalServerRequest(server))
        if let failure = Self.personalServerFailure(response, data) { throw failure }
    }

    /// `PUT /api/me/mcp/servers/:name`. Same refusal as add: the edit form
    /// words the `code`, and an unknown code keeps the server's sentence.
    func updatePersonalServer(name: String, _ server: NewPersonalServer) async throws {
        guard MyConnectionsRules.validServerName(name) else { throw APIError.badURL }
        let (data, response) = try await perform(try updatePersonalServerRequest(name: name, server))
        if let failure = Self.personalServerFailure(response, data) { throw failure }
    }

    /// A non-2xx answer of an add or an edit. Nil when the server accepted it.
    static func personalServerFailure(_ response: URLResponse, _ data: Data) -> PersonalServerFormFailure? {
        guard let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) else { return nil }
        let body = try? JSONDecoder().decode(APIErrorBody.self, from: data)
        return PersonalServerFormFailure(status: http.statusCode, code: body?.code, serverMessage: body?.error)
    }

    /// `PATCH /api/me/mcp/servers/:name {enabled}`.
    func setPersonalServerEnabled(name: String, enabled: Bool) async throws {
        guard MyConnectionsRules.validServerName(name) else { throw APIError.badURL }
        try await send(makeRequest("PATCH", "/api/me/mcp/servers/\(name)", body: ["enabled": enabled]))
    }

    /// `DELETE /api/me/mcp/servers/:name`.
    func removePersonalServer(name: String) async throws {
        guard MyConnectionsRules.validServerName(name) else { throw APIError.badURL }
        try await send(makeRequest("DELETE", "/api/me/mcp/servers/\(name)"))
    }

    /// `POST /api/me/mcp/servers/:name/oauth/start`: the address to open in a browser.
    func startPersonalServerSignIn(name: String) async throws -> URL {
        guard MyConnectionsRules.validServerName(name) else { throw APIError.badURL }
        struct Started: Decodable { var authorizationUrl: String }
        let started = try await send(makeRequest("POST", "/api/me/mcp/servers/\(name)/oauth/start", body: [:]), as: Started.self)
        guard let url = URL(string: started.authorizationUrl), url.scheme == "https" || url.scheme == "http" else { throw APIError.badURL }
        return url
    }

    /// `POST /api/me/mcp/servers/:name/oauth/disconnect`.
    func disconnectPersonalServer(name: String) async throws {
        guard MyConnectionsRules.validServerName(name) else { throw APIError.badURL }
        try await send(makeRequest("POST", "/api/me/mcp/servers/\(name)/oauth/disconnect", body: [:]))
    }

    func updatePersonalServerRequest(name: String, _ server: NewPersonalServer) throws -> URLRequest {
        guard MyConnectionsRules.validServerName(name) else { throw APIError.badURL }
        switch server {
        case let .remote(name: nextName, url, auth, token):
            var body: [String: Any] = ["name": nextName, "url": url.trimmingCharacters(in: .whitespacesAndNewlines), "auth": auth]
            if auth == "token", let token { body["token"] = token.trimmingCharacters(in: .whitespacesAndNewlines) }
            return try makeRequest("PUT", "/api/me/mcp/servers/\(name)", body: body)
        case let .command(name: nextName, command, args, env):
            return try makeRequest("PUT", "/api/me/mcp/servers/\(name)", body: ["name": nextName, "command": command.trimmingCharacters(in: .whitespacesAndNewlines), "args": args, "env": env])
        }
    }

    func addPersonalServerRequest(_ server: NewPersonalServer) throws -> URLRequest {
        switch server {
        case let .remote(name, url, auth, token):
            var body: [String: Any] = ["name": name, "url": url.trimmingCharacters(in: .whitespacesAndNewlines), "auth": auth]
            if auth == "token", let token { body["token"] = token.trimmingCharacters(in: .whitespacesAndNewlines) }
            return try makeRequest("POST", "/api/me/mcp/servers", body: body)
        case let .command(name, command, args, env):
            return try makeRequest("POST", "/api/me/mcp/servers", body: ["name": name, "command": command.trimmingCharacters(in: .whitespacesAndNewlines), "args": args, "env": env])
        }
    }
}
