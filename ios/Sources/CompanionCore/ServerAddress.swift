// The address of something a message names on the person's own server (a
// video, its channel picture). The path comes from the message, so it names a
// place on that server and never the server itself.
import Foundation

public enum ServerAddress {
    /// `path` on the server at `base`, or nil when it would lead anywhere
    /// else. The server's own full address is kept.
    public static func url(path: String, base: URL) -> URL? {
        let path = path.trimmingCharacters(in: .whitespacesAndNewlines)
        // Some readers take a backslash for a slash and drop a line break or a
        // tab, so an address holding one does not mean the same thing to all.
        guard !path.isEmpty, !path.contains("\\"),
              !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        let full = path.range(of: "^[A-Za-z][A-Za-z0-9+.-]*:", options: .regularExpression) != nil
        let address = full || path.hasPrefix("/") ? path : "/\(path)"
        guard let url = URL(string: address, relativeTo: base)?.absoluteURL, sameServer(url, base) else { return nil }
        return url
    }

    /// Same scheme, host and port, and no name or password in the address.
    static func sameServer(_ url: URL, _ base: URL) -> Bool {
        guard let host = url.host?.lowercased(), !host.isEmpty, host == base.host?.lowercased(),
              let scheme = url.scheme?.lowercased(), scheme == base.scheme?.lowercased() else { return false }
        let usual = scheme == "https" ? 443 : 80
        return (url.port ?? usual) == (base.port ?? usual) && url.user == nil && url.password == nil
    }
}
