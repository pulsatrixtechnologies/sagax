#if DEBUG
import CompanionCore
import SwiftUI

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
#endif
