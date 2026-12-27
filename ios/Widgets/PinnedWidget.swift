import AppIntents
import CompanionCore
import SwiftUI
import WidgetKit

@available(iOS 17.0, *)
struct PinnedWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "PinnedWidget", intent: SelectPin.self, provider: PinProvider()) { entry in
            PinnedWidgetContentView(entry: entry)
        }
        .configurationDisplayName("Pinned widget")
        .description("Compare items from a pinned list.")
        .supportedFamilies([.systemMedium, .accessoryRectangular])
    }
}

@available(iOS 17.0, *)
private struct PinnedWidgetContentView: View {
    @Environment(\.widgetFamily) private var family
    let entry: PinProvider.Entry

    var body: some View {
        if family == .accessoryRectangular {
            accessory.widgetAccessoryBackground()
        } else {
            Group {
                if let pin = entry.pin {
                    PinnedListView(pin: pin, failed: entry.failed, order: entry.order)
                } else {
                    Placeholder(icon: "pin", message: "No pinned widget")
                }
            }
            .widgetContainerBackground(card: true)
        }
    }

    private var accessory: some View {
        Group {
            if let pin = entry.pin {
                let rows = PinnedListView.visibleRows(pin: pin, failed: entry.failed, order: entry.order)
                VStack(alignment: .leading) {
                    ForEach(rows.prefix(2), id: \.self) { key in
                        switch key {
                        case "pinHeader": Label(pin.name, systemImage: "pin")
                        case "pinRetry": Text("Update failed")
                        default:
                            let item = pin.items[key == "pinFirst" ? 0 : 1]
                            Text(verbatim: item.label + " " + item.value).font(.caption)
                        }
                    }
                    if rows.isEmpty { Image(systemName: "pin") }
                }
                .lineLimit(1)
                .privacySensitive()
                .widgetURL(WidgetChatLink.url(threadId: pin.threadID))
            } else {
                Text("No pinned widget")
            }
        }
    }
}

@available(iOS 17.0, *)
struct SelectPin: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Pinned widget"
    static var isDiscoverable = false
    @Parameter(title: "Bot") var bot: PinChoice?
}

@available(iOS 17.0, *)
struct PinChoice: AppEntity {
    let id: String
    let name: String
    let account: String
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Bot")
    static let defaultQuery = Choices()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    struct Choices: EntityQuery {
        func suggestedEntities() async throws -> [PinChoice] {
            guard let snapshot = WidgetSnapshotStore.makeAppGroupStore()?.read() else { return [] }
            return (snapshot.pins ?? []).map { PinChoice(id: $0.threadID, name: $0.name, account: snapshot.connectionID) }
        }

        func entities(for identifiers: [String]) async throws -> [PinChoice] {
            try await suggestedEntities().filter { identifiers.contains($0.id) }
        }
    }
}

@available(iOS 17.0, *)
struct PinProvider: AppIntentTimelineProvider {
    struct Entry: TimelineEntry {
        let date = Date()
        let pin: PinnedWidgetContent?
        let failed: Bool
        let order: [String]
    }

    func placeholder(in context: Context) -> Entry { Entry(pin: nil, failed: false, order: []) }

    func snapshot(for configuration: SelectPin, in context: Context) async -> Entry {
        let snapshot = WidgetSnapshotStore.makeAppGroupStore()?.read()
        let pins = snapshot?.pins ?? []
        let pin: PinnedWidgetContent?
        if let bot = configuration.bot, bot.account == snapshot?.connectionID {
            pin = pins.first { $0.threadID == bot.id }
        } else {
            pin = pins.first
        }
        return Entry(pin: pin, failed: snapshot?.pinRefreshFailed == true,
                     order: snapshot?.pinOrder ?? UILayout.Zone.pinnedWidget.items)
    }

    func timeline(for configuration: SelectPin, in context: Context) async -> Timeline<Entry> {
        let interval = WidgetSnapshotState.freshnessInterval
        if let previous = WidgetSnapshotStore.makeAppGroupStore()?.read(),
           Date().timeIntervalSince(previous.writtenAt) >= interval {
            try? await RetryPin.refresh(reload: false)
        }
        let entry = await snapshot(for: configuration, in: context)
        return Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(interval)))
    }
}

@available(iOS 17.0, *)
struct RetryPin: AppIntent {
    static var title: LocalizedStringResource = "Retry"
    static var isDiscoverable = false

    func perform() async throws -> some IntentResult {
        try await Self.refresh(reload: true)
        return .result()
    }

    static func refresh(reload: Bool) async throws {
        let store = WidgetSnapshotStore.makeAppGroupStore()
        guard let connection = SagaxSharedConnectionStore.loadRegistry().activeConnection,
              store?.read()?.connectionID == connection.id,
              let token = try SagaxSharedKeychain.token(for: connection.id) else { return }
        await WidgetSnapshotRefresh.refresh(connection: connection, token: token, store: store, reload: reload)
    }
}

@available(iOS 17.0, *)
struct PinnedListView: View {
    @Environment(\.locale) private var locale
    let pin: PinnedWidgetContent
    let failed: Bool
    let order: [String]

    static func visibleRows(pin: PinnedWidgetContent, failed: Bool, order: [String]) -> [String] {
        order.filter { key in
            switch key {
            case "pinHeader": true
            case "pinFirst": !pin.items.isEmpty
            case "pinSecond": pin.items.count > 1
            case "pinRetry": failed
            default: false
            }
        }
    }

    private var rows: [String] {
        Self.visibleRows(pin: pin, failed: failed, order: order)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(rows, id: \.self) { key in
                if key != rows.first { Divider() }
                switch key {
                case "pinHeader":
                    HStack(spacing: 8) {
                        MascotStill(color: pin.color, size: 28)
                        Text(pin.name).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                        Spacer()
                        Text(pin.timeLabel(locale: locale)).font(.system(size: 13)).foregroundStyle(.secondary)
                    }
                    .frame(height: 36)
                case "pinRetry":
                    Button(intent: RetryPin()) {
                        HStack(spacing: 8) {
                            Image(systemName: "exclamationmark.circle").font(.system(size: 16)).frame(width: 18).foregroundStyle(.red)
                            Text("Update failed")
                            Spacer(minLength: 2)
                            Text("Retry").fontWeight(.semibold)
                            arrow
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(maxHeight: 48)
                default:
                    item(at: key == "pinFirst" ? 0 : 1)
                        .frame(maxHeight: 48)
                }
            }
            if rows.count < 3 { Spacer(minLength: 0) }
        }
        .font(.system(size: 14))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .privacySensitive()
    }

    private var arrow: some View {
        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
    }

    @ViewBuilder
    private func item(at index: Int) -> some View {
        if pin.items.indices.contains(index), let url = WidgetChatLink.url(threadId: pin.threadID) {
            let item = pin.items[index]
            Link(destination: url.appending(queryItems: [
                URLQueryItem(name: "pin", value: pin.messageID), URLQueryItem(name: "item", value: String(index))
            ])) {
                HStack(spacing: 8) {
                    Image(systemName: failed ? "clock" : item.warning ? "exclamationmark.circle" : "doc.text")
                        .font(.system(size: 16)).frame(width: 18)
                        .foregroundStyle(item.warning ? Color.red : Color.secondary)
                    Text(item.label).multilineTextAlignment(.leading).lineLimit(2)
                    Spacer(minLength: 0)
                    Text(item.value).fontWeight(.semibold).lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
                    arrow
                }
                .contentShape(Rectangle())
            }
        } else {
            HStack {
                Image(systemName: "checkmark").frame(width: 18).foregroundStyle(.secondary)
                if let caption = pin.caption { Text(caption) } else { Text("No items") }
            }
        }
    }
}
