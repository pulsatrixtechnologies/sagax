import Foundation

public enum DotAction: String, CaseIterable, Sendable {
    case read, dictate, call

    public var watchURL: URL { URL(string: "sagax://dot/" + rawValue)! }

    public init?(watchURL: URL) {
        guard let match = Self.allCases.first(where: { $0.watchURL == watchURL }) else { return nil }
        self = match
    }

    /// Adjacent shortcuts share a row. Moving the identity or thread
    /// between shortcuts splits that row at the chosen position.
    public static func rows(_ order: [String]) -> [[String]] {
        var rows: [[String]] = []
        let fullWidth = ["dotIdentity", "dotRead"]
        for item in order {
            if let previous = rows.last?.last, !fullWidth.contains(previous), !fullWidth.contains(item) {
                rows[rows.count - 1].append(item)
            } else {
                rows.append([item])
            }
        }
        return rows
    }

    public var symbol: String {
        switch self {
        case .read: "message"
        case .dictate: "mic"
        case .call: "phone"
        }
    }
}

/// Only identity and layout. A quiet Dot needs no update row, card or message.
public struct DotIdentity: Codable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let title: String
    public let color: String
    public let look: MascotLook
    public let skin: MascotSkin
    public let order: [String]

    public init(bot: Bot, order: [String]) {
        id = bot.id
        name = bot.name
        title = bot.title
        color = bot.color
        look = bot.mascotLook ?? .owl
        skin = bot.resolvedMascotSkin
        self.order = order
    }

    public static func primary(_ bots: [Bot], viewer: String?) -> Bot? {
        PrimaryBotChoice.bot(chosenId: nil, bots: bots.filter {
            $0.hidden != true && PrimaryBotRules.viewerOwns($0, viewerId: viewer ?? "local-owner")
        })
    }
}
