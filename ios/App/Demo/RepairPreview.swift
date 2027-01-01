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
            default:
                EmptyView()
            }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }
}
#endif
