#if DEBUG
import CompanionCore
import SwiftUI

/// Seed the real conversation's data and shared layout, without saving preferences.
enum DemoMeters {
    static let layout: UILayout? = {
        let args = ProcessInfo.processInfo.arguments
        guard DemoLaunch.opensAtLaunch, let index = args.firstIndex(of: "-demo-meter-layout"),
              args.indices.contains(index + 1) else { return nil }
        var result = UILayout()
        switch args[index + 1] {
        case "bar-plan": result.move(.composerBar, "usage", beside: "field")
        case "bar-context": result.move(.composerBar, "context", beside: "field")
        case "bar-hidden":
            result.toggle(.composerBar, "usage")
            result.toggle(.composerBar, "context")
        default: return nil
        }
        return result
    }()

    static let report: PlanUsageReport? = {
        guard layout != nil else { return nil }
        let json = #"""
        {"providers":[{"id":"demo","instanceId":"demo","name":"Demo","ok":true,"extra":[],
        "weekly":{"available":true,"usedPercent":82},"fiveHour":{"available":false}}]}
        """#
        return try? JSONDecoder().decode(PlanUsageReport.self, from: Data(json.utf8))
    }()
}

/// Offline component fixtures. The app entry bypasses the live event stream.
struct RepairPreview: View {
    static var requested: String? {
        let args = ProcessInfo.processInfo.arguments
        guard args.contains("-store-preview"), let flag = args.firstIndex(of: "-repair-preview"),
              args.indices.contains(flag + 1) else { return nil }
        return args[flag + 1]
    }

    let screen: String
    @State private var notice: AccountSettingsView.Notice?

    var body: some View {
        VStack(spacing: 20) {
            switch screen {
            case "deletion":
                Text("Account")
                    .onAppear { notice = .cleanupPending {} }
                    .alert(item: $notice) { $0.alert }
            case "search":
                if let hit = Self.hit {
                    SearchResultRow(entry: .message(hit), query: "__init__",
                                    metrics: SearchSheetMetrics(width: 402, mode: .search),
                                    typeScale: 1, large: false)
                }
            case "dictation":
                ForEach([false, true], id: \.self) { remove in
                    let settings = VoiceModeSettings.decode(remove ? #"{"removeFillers":true}"# : #"{"removeFillers":false}"#)
                    Text(verbatim: LiveDictation.deviceWords("Euh, bonjour le monde.", language: "fr",
                                                            settings: settings, open: false))
                }
            case "meters":
                MeterPreview()
            default:
                EmptyView()
            }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }
}

private extension RepairPreview {
    static var hit: SearchHit? {
        let json = #"""
        {"threadId":"demo","messageId":"sample","at":1791000000000,"role":"user","kind":"text",
         "snippet":"2*3*4 et __init__","matchStart":9,"matchLength":8,"name":"Scout","onActivePath":true}
        """#
        return try? JSONDecoder().decode(SearchHit.self, from: Data(json.utf8))
    }
}

/// Two independent seats, with fixed readings in place of a plan request.
private struct MeterPreview: View {
    @State private var layout = UILayout()

    private func seats(_ left: Bool) -> [String] {
        layout.seatedItems(beforeField: left, in: .composerBar, two: true)
    }

    @ViewBuilder
    private func rings(_ left: Bool) -> some View {
        ForEach(seats(left), id: \.self) { id in
            if id == "context" {
                ContextIndicator(percent: 48).accessibilityIdentifier("meter-context")
            } else if id == "usage" {
                DesktopUsageCircles(week: 82, session: nil, context: nil, weekTone: Theme.warning,
                                    sessionTone: .clear, contextTone: .clear)
                    .padding(.horizontal, 4)
                    .accessibilityElement(children: .ignore)
                    .accessibilityHidden(false)
                    .accessibilityLabel(Text("Usage pill"))
                    .accessibilityIdentifier("meter-usage")
            }
        }
    }

    var body: some View {
        let hidden = layout.hiddenSeats(.composerBar, two: true).contains("context")
        HStack(spacing: 12) {
            rings(true)
            Text("Message").frame(maxWidth: .infinity).accessibilityIdentifier("meter-field")
            rings(false)
        }
        .padding().background(Theme.card, in: Capsule())
        Button {
            for id in ["context", "usage"] { layout.move(.composerBar, id, beside: "field", two: true) }
        } label: {
            Image(systemName: "arrow.left.arrow.right").frame(width: 44, height: 44)
        }
        .disabled(hidden)
        .accessibilityIdentifier("meter-swap")
        Button {
            for id in ["context", "usage"] { layout.toggle(.composerBar, id, two: true) }
            // Showing a hidden item appends it. Place context back across the field.
            if hidden && seats(false).contains("context") {
                layout.move(.composerBar, "context", beside: "field", two: true)
            }
        } label: {
            Image(systemName: hidden ? "eye" : "eye.slash").frame(width: 44, height: 44)
        }
        .accessibilityIdentifier("meter-toggle")
    }
}
#endif
