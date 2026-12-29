import CompanionCore
import SwiftUI
import WidgetKit
import AppIntents

@available(iOS 17.0, *)
struct DotWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "DotWidget", provider: UpdatesSnapshotProvider()) { entry in
            DotWidgetContentView(entry: entry)
        }
        .configurationDisplayName("Dot")
        .description("Write, dictate or call.")
        .supportedFamilies([.systemMedium, .accessoryRectangular])
    }
}

@available(iOS 17.0, *)
private struct DotWidgetContentView: View {
    @Environment(\.widgetFamily) private var family
    let entry: UpdatesSnapshotEntry

    var body: some View {
        if family == .accessoryRectangular {
            accessory.widgetAccessoryBackground()
        } else {
            Group {
                if let snapshot = entry.state.snapshot, let dot = snapshot.dot {
                    DotWidgetCard(dot: dot, connection: snapshot.connectionID)
                } else {
                    Placeholder(icon: "person.crop.circle", message: "Open Sagax first")
                }
            }.widgetContainerBackground()
        }
    }

    private var accessory: some View {
        Group {
            if let snapshot = entry.state.snapshot, let dot = snapshot.dot {
                Button(intent: OpenDotIntent(.write, dot: dot, connection: snapshot.connectionID)) {
                    Label(dot.name, systemImage: "square.and.pencil")
                        .lineLimit(1).privacySensitive()
                }.buttonStyle(.plain)
            } else {
                Text("Open Sagax first")
            }
        }
    }
}
