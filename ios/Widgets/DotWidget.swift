import CompanionCore
import SwiftUI
import WidgetKit
import AppIntents

@available(iOS 17.0, *)
struct DotWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "DotWidget", provider: UpdatesSnapshotProvider()) { entry in
            Group {
                if let snapshot = entry.state.snapshot, let dot = snapshot.dot {
                    DotWidgetCard(dot: dot, connection: snapshot.connectionID)
                } else {
                    Placeholder(icon: "person.crop.circle", message: "Open Sagax first")
                }
            }.widgetContainerBackground()
        }
        .configurationDisplayName("Dot")
        .description("Write, dictate or call.")
        .supportedFamilies([.systemMedium])
    }
}
