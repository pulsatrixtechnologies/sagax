import CompanionCore
import SwiftUI
import WidgetKit
import AppIntents

@available(iOS 17.0, *)
struct DotWidgetCard: View {
    let dot: DotIdentity
    let connection: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if dot.order.contains("dotIdentity") {
                Button(intent: OpenDotIntent(.write, dot: dot, connection: connection)) {
                    HStack {
                        MascotStill(chat: nil, color: dot.color, look: dot.look.complete, skin: dot.skin, size: 48)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: dot.name).font(.headline)
                            Group {
                                if dot.title.isEmpty { Text("First conversation") }
                                else { Text(verbatim: dot.title) }
                            }.font(.caption).foregroundStyle(.secondary)
                        }.lineLimit(1)
                        Spacer(minLength: 0)
                    }
                }.buttonStyle(.plain)
            }
            HStack(spacing: 8) {
                ForEach(dot.order, id: \.self) { item in
                    switch item {
                    case "dotWrite": action(.write, "Write", "square.and.pencil", dot, connection)
                    case "dotDictate": action(.dictate, "Dictate", "mic", dot, connection)
                    case "dotCall": action(.call, "Call", "phone", dot, connection)
                    default: EmptyView()
                    }
                }
            }
        }
    }

    private func action(_ operation: DotOperation, _ title: LocalizedStringKey, _ symbol: String,
                        _ dot: DotIdentity, _ connection: String) -> some View {
        Button(intent: OpenDotIntent(operation, dot: dot, connection: connection)) {
            VStack(spacing: 5) {
                Image(systemName: symbol)
                Text(title).font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.7)
            }
            .frame(maxWidth: .infinity, minHeight: 54)
            .foregroundStyle(operation == .write ? Color.white : Color.primary)
            .background(operation == .write ? Color.accentColor : Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))
        }.buttonStyle(.plain)
    }
}
