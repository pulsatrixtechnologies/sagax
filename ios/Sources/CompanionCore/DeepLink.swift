// Deep links: the sagax:// scheme's whole vocabulary.
//
// Pairing was the scheme's only word; home-screen widgets and notifications
// add "open this exact chat". Parsing lives in Core so the app and the
// widget extension agree on what the URLs mean, the same reason the
// activity contract lives here — and so every shape is unit-testable.
import Foundation

/// The app's only URL scheme. Servers and desktops emit `sagax://` for
/// every phone link; any other scheme is ignored.
public enum CompanionURLScheme {
    public static let name = "sagax"
    public static let all: Set<String> = [name]

    public static func accepts(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return all.contains(scheme)
    }
}

public enum CompanionDeepLink: Equatable, Sendable {
    case pairing(PairingInvite)
    case chat(threadId: String)
    /// `sagax://bot/<id>`: a bot's (or a room's) current conversation, the
    /// link the desktop's and this app's "Copy link to this bot" make.
    case bot(id: String)
    case page(id: String)
    /// Cross-bot work that needs the person (`sagax://inbox`; `sagax://todo` is kept as an alias).
    case inbox

    /// Parses one sagax:// URL, or a server pair link. Anything the
    /// app does not recognize returns nil and is ignored rather than
    /// surfaced as an error: the person holding the phone did not type it.
    public static func parse(_ url: URL) -> CompanionDeepLink? {
        if let invite = PairingInvite.parse(url) { return .pairing(invite) }
        if CompanionURLScheme.accepts(url) {
            switch url.host?.lowercased() {
            case "inbox", "todo":
                return .inbox
            case "chat":
                return singleSegment(url).map { .chat(threadId: $0) }
            case "bot":
                return singleSegment(url).map { .bot(id: $0) }
            case "page":
                guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
                      parts.query == nil, parts.fragment == nil, parts.user == nil, parts.password == nil, parts.port == nil,
                      parts.percentEncodedPath.hasPrefix("/") else { return nil }
                let path = parts.percentEncodedPath.dropFirst()
                let id = String(path.hasSuffix("/") ? path.dropLast() : path)
                return PublishedPagesRules.validID(id) ? .page(id: id) : nil
            default:
                return nil
            }
        }
        return nil
    }

    /// The path is exactly one segment: the id, percent-decoded. More than
    /// that is not a link we emitted, and an id smuggling a path separator
    /// is not a thread or a bot; ignoring either lands the person on the
    /// roster, which is always safe.
    private static func singleSegment(_ url: URL) -> String? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.path.count > 1,
              let id = String(components.path.dropFirst()).removingPercentEncoding,
              !id.isEmpty,
              !id.contains("/")
        else { return nil }
        return id
    }
}
