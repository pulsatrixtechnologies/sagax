import Foundation

/// Keep only display text in the extension. Actions and form data stay in chat.
public struct PinnedWidgetContent: Codable, Equatable, Sendable {
    public struct Item: Codable, Equatable, Sendable {
        public let label: String
        public let value: String
        public let warning: Bool
    }

    public let threadID: String
    public let messageID: String
    public let name: String
    public let color: String
    public let date: Date
    public let items: [Item]
    public let caption: String?

    public func timeLabel(locale: Locale, calendar: Calendar = .current) -> String {
        if locale.language.languageCode?.identifier == "fr", locale.region?.identifier == "CA" {
            return CronDescribe.clock(calendar.component(.hour, from: date), calendar.component(.minute, from: date),
                                      .fr, forceMinutes: true)
        }
        return date.formatted(Date.FormatStyle(time: .shortened, locale: locale, calendar: calendar, timeZone: calendar.timeZone))
    }

    public init?(message: Message, threadID: String, name: String, color: String) {
        guard MessageActionRules.canPinList(message),
              let widget = message.widget, let root = widget.root else { return nil }
        self.threadID = threadID
        self.messageID = message.id
        self.name = name
        self.color = color
        date = widget.updatedAt.map { Date(timeIntervalSince1970: $0 / 1000) } ?? message.date
        caption = root.string("caption")
        items = root.children.prefix(2).compactMap { row in
            let words = row.children.compactMap { $0.string("value") ?? $0.string("label") }
            guard let label = words.first else { return nil }
            return Item(label: label, value: words.dropFirst().first ?? "",
                        warning: row.children.contains { $0.string("color") == "danger" || $0.string("name") == "warning" })
        }
    }
}

extension CompanionState {
    public var pinnedWidgets: [PinnedWidgetContent] {
        bots.compactMap { bot in
            guard let id = bot.pinnedMessageIdForShownThread, bot.tasks?.first(where: { $0.threadId == bot.threadId })?.isConfidential != true,
                  let message = messages[bot.threadId]?.last(where: { $0.id == id }) ?? bot.pinnedWidget,
                  message.id == id else { return nil }
            return PinnedWidgetContent(message: message, threadID: bot.threadId, name: bot.name, color: bot.color)
        }
    }
}

extension WidgetSnapshot {
    public func failedRefresh(for connectionID: String) -> Self? {
        guard self.connectionID == connectionID else { return nil }
        var copy = self
        copy.pinRefreshFailed = true
        return copy
    }
}
