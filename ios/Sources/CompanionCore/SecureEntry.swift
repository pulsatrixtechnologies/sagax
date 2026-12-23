// Filling a secret request card on a phone that was paired without the
// computer's credential key: an older app, a typed code, a nearby computer.
//
// A pairing QR carries that public key straight from the computer's screen to
// the camera. A phone without it asks the computer over the connection it
// already has (`secureEntry` in GET /api/companion/endpoints), and keeps the
// answer only when the request really travelled inside the tailnet, which
// encrypts and authenticates both ends by itself. Over a hosted address the
// relay in the middle could answer with a key of its own, which is what the
// QR key protects against, so the card says what to do instead.
//
// A phone paired with a server itself (no companion in between) has no such
// key and needs none: it saves the value on the card's own route, over HTTPS
// or Tailscale, as the web page does.
import Foundation

/// This phone's identity on the computer and the computer's public key.
public struct CompanionSecureEntry: Decodable, Equatable, Sendable {
    public let deviceId: String
    public let publicKey: String

    public init?(deviceId: String, publicKey: String) {
        guard CompanionClient.validRouteID(deviceId), deviceId.utf8.count <= 128,
              let key = PhoneSecretCrypto.normalizedPublicKey(publicKey)
        else { return nil }
        self.deviceId = deviceId
        self.publicKey = key
    }

    private enum CodingKeys: String, CodingKey { case deviceId, publicKey }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        guard let entry = CompanionSecureEntry(
            deviceId: try values.decode(String.self, forKey: .deviceId),
            publicKey: try values.decode(String.self, forKey: .publicKey)
        ) else {
            throw DecodingError.dataCorruptedError(
                forKey: .publicKey, in: values, debugDescription: "Not a usable credential key."
            )
        }
        self = entry
    }
}

/// Whether a finished request went through the tailnet: both ends are tailnet
/// addresses and this phone's end is its VPN tunnel. The `.ts.net` name alone
/// proves nothing while Tailscale is off, since any network's DNS may answer it.
public enum TailnetPath {
    /// 100.64.0.0/10 and fd7a:115c:a1e0::/48 (companion/src/transport.ts).
    public static func isAddress(_ raw: String?) -> Bool {
        guard var address = raw?.lowercased() else { return false }
        if let zone = address.firstIndex(of: "%") { address = String(address[..<zone]) }
        if address.hasPrefix("::ffff:") { address.removeFirst("::ffff:".count) }
        let parts = address.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
        if parts.count == 4, let first = parts[0], let second = parts[1], parts[2] != nil, parts[3] != nil {
            return first == 100 && (64...127).contains(second)
        }
        return address.hasPrefix("fd7a:115c:a1e0:")
    }

    public static func isInside(local: String?, remote: String?, tunnel: Set<String>) -> Bool {
        guard isAddress(local), isAddress(remote), let local else { return false }
        return tunnel.contains(local.lowercased())
    }

    /// The addresses of this device's VPN tunnels now.
    static func tunnelAddresses() -> Set<String> {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0 else { return [] }
        defer { freeifaddrs(list) }
        var found = Set<String>()
        var next = list
        while let entry = next {
            next = entry.pointee.ifa_next
            guard String(cString: entry.pointee.ifa_name).hasPrefix("utun"),
                  let address = entry.pointee.ifa_addr,
                  [AF_INET, AF_INET6].contains(Int32(address.pointee.sa_family))
            else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0
            else { continue }
            found.insert(String(cString: host).lowercased())
        }
        return found
    }
}

/// Watches which addresses one request used.
private final class RoutePathProbe: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var inside = false

    var insideTailnet: Bool {
        lock.lock()
        defer { lock.unlock() }
        return inside
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        let tunnel = TailnetPath.tunnelAddresses()
        let all = metrics.transactionMetrics
        let answer = !all.isEmpty && all.allSatisfy {
            $0.resourceFetchType == .networkLoad && !$0.isProxyConnection
                && TailnetPath.isInside(local: $0.localAddress, remote: $0.remoteAddress, tunnel: tunnel)
        }
        lock.lock()
        inside = answer
        lock.unlock()
    }

    // The credential key is the computer's own answer, never another place's.
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }
}

extension CompanionClient {
    /// Refresh the routes this already-paired phone can use, and say whether
    /// the answer came through the tailnet. The sidecar owns this small
    /// authenticated response; it is not forwarded to the harness and it
    /// contains no account or pairing credential.
    public func connectionMetadata() async throws -> (metadata: CompanionConnectionMetadata, insideTailnet: Bool) {
        let probe = RoutePathProbe()
        let request = try makeRequest("GET", "/api/companion/endpoints")
        let metadata = try await send(request, as: CompanionConnectionMetadata.self, delegate: probe)
        return (metadata, probe.insideTailnet)
    }

    /// The requests that save a card's value on the server this phone is
    /// paired with, as the web card sends them (SecretRequestCard.tsx): a
    /// secret the bot named is kept behind its card, a provider key goes to
    /// the server's settings, then the card is answered. Built at once, so the
    /// caller can clear its field before anything is sent.
    public func secretCardSaveRequests(
        botId: String, messageId: String, threadId: String, target: String, value: String
    ) throws -> [URLRequest] {
        guard Self.validRouteID(botId), Self.validRouteID(messageId), Self.validRouteID(threadId) else { throw APIError.badURL }
        let secret = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !secret.isEmpty, secret.utf8.count <= PhoneSecretCrypto.maximumCredentialBytes else {
            throw PhoneSecretError.invalidCredential
        }
        let card = "/api/bots/\(botId)/secret-cards/\(messageId)"
        if target == SecretCardRules.customTarget {
            return [try makeRequest("POST", "\(card)/save", body: ["threadId": threadId, "value": secret])]
        }
        guard let patch = SecretCardRules.configPatch(target: target, value: secret) else { throw PhoneSecretError.invalidRequest }
        return [
            try makeRequest("PUT", "/api/config", body: patch),
            try makeRequest("POST", "\(card)/provided", body: ["threadId": threadId]),
        ]
    }

    public func saveSecretCard(_ requests: [URLRequest]) async throws {
        for request in requests { try await send(request) }
    }
}

extension Connection {
    /// Whether the route this connection dials may carry a secret. A server
    /// paired by a typed host has no complete route yet: `baseURL` dials its
    /// host and port, so that same address is judged.
    public var dialsProtectedRoute: Bool {
        (activeEndpoint ?? CompanionEndpoint.direct(host: host, port: port, priority: 0))?.protectsCredentials == true
    }

    /// Whether the phone can seal a credential for this computer.
    public var hasSecureEntry: Bool { secretPublicKey != nil && companionDeviceId != nil }

    /// Complete a pairing made without the credential key. A key already
    /// pinned from a QR is never replaced here. True when something changed.
    @discardableResult
    public mutating func adopt(_ entry: CompanionSecureEntry, insideTailnet: Bool) -> Bool {
        guard !pairedWithServer, !hasSecureEntry else { return false }
        guard secretPublicKey != nil || insideTailnet else { return false }
        if secretPublicKey == nil { secretPublicKey = entry.publicKey }
        companionDeviceId = entry.deviceId
        return true
    }

    /// Where the credential key may be asked: this computer's Tailscale
    /// address, among the routes the person agreed to.
    public var secureEntryRoutes: [CompanionEndpoint] {
        guard !pairedWithServer else { return [] }
        return orderedEndpoints.filter { $0.kind == .tailnet }
    }
}

/// What a waiting secret card can offer on this phone.
public enum SecretCardEntry: Equatable, Sendable {
    /// Sealed for the computer, which alone opens it.
    case sealed
    /// Saved on the server this phone is paired with.
    case server
    /// The pairing is being completed.
    case preparing
    /// Plain local Wi-Fi: no secret travels on it.
    case needsProtectedRoute
    /// Paired without the key, and the route in use cannot vouch for one.
    case needsTailscaleOrCode
    /// The computer offers no key: an older Sagax there.
    case computerNotReady
    /// A server card names no target: an older Sagax there, and there is no computer.
    case serverNotReady
    /// A provider key of a server is its administrators' to set.
    case adminOnly

    public static func of(
        _ secret: SecretRequestCardData, connection: Connection?, routeIsProtected: Bool, upgrade: SecureEntryUpgrade
    ) -> SecretCardEntry {
        guard let connection else { return .preparing }
        if connection.pairedWithServer {
            // A card with no target cannot be placed. There is no computer to update.
            guard secret.target?.isEmpty == false else { return .serverNotReady }
            if secret.target != SecretCardRules.customTarget, !connection.canAdminister { return .adminOnly }
            return routeIsProtected ? .server : .needsProtectedRoute
        }
        guard secret.target?.isEmpty == false else { return .computerNotReady }
        guard secret.requestKey?.isEmpty == false else { return .computerNotReady }
        if connection.hasSecureEntry { return routeIsProtected ? .sealed : .needsProtectedRoute }
        switch upgrade {
        case .running: return .preparing
        case .notOffered: return .computerNotReady
        case .untrustedRoute: return .needsTailscaleOrCode
        }
    }
}

/// How the last try at completing the pairing ended.
public enum SecureEntryUpgrade: Equatable, Sendable {
    case running, notOffered, untrustedRoute
}
