import Foundation

/// Display data from a bot or the phone. The watch owns the layout and
/// resolves actions through its existing navigation.
public struct WatchDisplayCard: Codable, Equatable, Sendable {
    public enum Template: String, Codable, Sendable {
        case hero
    }

    public struct Action: Codable, Equatable, Sendable {
        public enum Kind: String, Codable, Sendable {
            case button
        }

        public enum Intent: String, Codable, Sendable {
            case openChat
        }

        public let kind: Kind
        public let label: String
        public let intent: Intent

        public init?(kind: Kind = .button, label: String, intent: Intent) {
            guard WatchDisplayCard.valid(label, limit: 32) else { return nil }
            self.kind = kind
            self.label = label
            self.intent = intent
        }

        public init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            guard let action = try Self(
                kind: fields.decode(Kind.self, forKey: .kind),
                label: fields.decode(String.self, forKey: .label),
                intent: fields.decode(Intent.self, forKey: .intent)
            ) else {
                throw DecodingError.dataCorruptedError(forKey: .label, in: fields, debugDescription: "Invalid watch card action label")
            }
            self = action
        }
    }

    public let id: String
    public let botId: String
    public let template: Template
    public let title: String
    public let subtitle: String?
    public let footnote: String?
    /// Milliseconds since 1970, like the timestamps in the rest of the fleet.
    public let expiresAt: Double?
    public let action: Action?

    public init?(
        id: String, botId: String, template: Template, title: String,
        subtitle: String? = nil, footnote: String? = nil, expiresAt: Double? = nil, action: Action? = nil
    ) {
        guard Self.valid(id, limit: 128), Self.valid(botId, limit: 128),
              Self.valid(title, limit: 120),
              subtitle.map({ Self.valid($0, limit: 120) }) ?? true,
              footnote.map({ Self.valid($0, limit: 120) }) ?? true,
              expiresAt?.isFinite ?? true
        else { return nil }

        self.id = id
        self.botId = botId
        self.template = template
        self.title = title
        self.subtitle = subtitle
        self.footnote = footnote
        self.expiresAt = expiresAt
        self.action = action
    }

    public init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        // A newer action or a malformed label must never become a button.
        let action = try? fields.decode(Action.self, forKey: .action)
        guard let card = try Self(
            id: fields.decode(String.self, forKey: .id),
            botId: fields.decode(String.self, forKey: .botId),
            template: fields.decode(Template.self, forKey: .template),
            title: fields.decode(String.self, forKey: .title),
            subtitle: fields.decodeIfPresent(String.self, forKey: .subtitle),
            footnote: fields.decodeIfPresent(String.self, forKey: .footnote),
            expiresAt: fields.decodeIfPresent(Double.self, forKey: .expiresAt),
            action: action
        ) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Invalid watch card"))
        }
        self = card
    }

    private static func valid(_ text: String, limit: Int) -> Bool {
        text.utf8.count <= limit * 4 && text.count <= limit
            && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

/// A roster-scoped page in the watch's stack. IDs are namespaced by sender.
public struct WatchDisplayPage: Identifiable, Sendable {
    public struct ID: Hashable, Sendable {
        let botId: String
        let cardId: String
    }

    public let card: WatchDisplayCard
    public let bot: Bot
    public var id: ID { ID(botId: card.botId, cardId: card.id) }

    public static func active(cards: [WatchDisplayCard], bots: [Bot], at date: Date) -> [Self] {
        let now = date.timeIntervalSince1970 * 1_000
        var seen: Set<ID> = []
        return cards.compactMap { card in
            guard card.expiresAt.map({ $0 > now }) ?? true,
                  let bot = bots.first(where: { $0.id == card.botId && $0.hidden != true })
            else { return nil }
            let page = Self(card: card, bot: bot)
            return seen.insert(page.id).inserted ? page : nil
        }
    }
}
