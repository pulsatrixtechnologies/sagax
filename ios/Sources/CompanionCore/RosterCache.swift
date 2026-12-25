import CryptoKit
import Foundation

/// The last roster a connection showed, kept on this device so a launch
/// while the computer does not answer still lists the bots (#10205). The
/// next hydration replaces all of it.
///
/// It keeps the bots, the rooms, the section order and the end of each
/// selected transcript; nothing that only means something live (a turn in
/// flight), and no line of a confidential thread. It is bound to the token
/// that read it: another sign-in on the same connection reads nothing.
public struct RosterCache: Codable, Sendable {
    public static let keptMessages = 10

    var owner: String
    var bots: [Bot]
    var rooms: [Room]
    var sectionOrder: [String]

    public init(state: CompanionState, token: String) {
        owner = Self.digest(token)
        sectionOrder = state.sectionOrder
        bots = state.bots.map { original in
            var bot = original
            bot.busy = nil
            bot.activity = nil
            bot.waitingOnTeammate = nil
            bot.waitingApprovals = nil
            bot.tasks = bot.tasks?.map { task in
                var task = task
                task.activity = nil
                return task
            }
            bot.messages = Self.tail(of: bot.threadId, in: state)
            bot.hasMore = nil
            return bot
        }
        rooms = state.rooms.map { original in
            var room = original
            room.busyBotId = nil
            room.working = nil
            room.turnStartedAt = nil
            room.messages = Self.tail(of: room.threadId, in: state)
            room.hasMore = nil
            return room
        }
    }

    private static func tail(of threadId: String, in state: CompanionState) -> [Message]? {
        guard !state.isConfidentialThread(threadId), let kept = state.messages[threadId] else { return nil }
        return Array(kept.suffix(keptMessages))
    }

    /// The state to show until the computer answers. No cursor: the stream
    /// opens as on a first launch and hydrates over this.
    public func state() -> CompanionState {
        var state = CompanionState()
        state.hydrate(Fleet(bots: bots, groups: rooms, sections: sectionOrder.isEmpty ? nil : sectionOrder))
        return state
    }

    private static func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private static func file(_ connectionID: String, in directory: URL) -> URL {
        directory.appendingPathComponent("\(digest(connectionID)).json")
    }

    public func write(connectionID: String, in directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var url = Self.file(connectionID, in: directory)
        let data = try JSONEncoder().encode(self)
#if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
#else
        try data.write(to: url, options: .atomic)
#endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
    }

    /// Nil when there is none, it cannot be read, or another token wrote it.
    public static func read(connectionID: String, token: String, in directory: URL) -> RosterCache? {
        guard let data = try? Data(contentsOf: file(connectionID, in: directory)),
              let cache = try? JSONDecoder().decode(RosterCache.self, from: data),
              cache.owner == digest(token) else { return nil }
        return cache
    }

    public static func remove(connectionID: String, in directory: URL) {
        try? FileManager.default.removeItem(at: file(connectionID, in: directory))
    }
}
