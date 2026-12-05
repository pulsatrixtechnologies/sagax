import SwiftUI

/// A page the main column shows in place of the conversation.
enum DesktopPage: String, Identifiable {
    case teamMap, automations
    /// Lot 4: Memory, a full page of the main column (2026-11-02).
    case memory, profile
    var id: String { rawValue }
}

/// The page's header (`content-topbar`).
struct DesktopPageHeader<Trailing: View>: View {
    @Environment(\.desktopTheme) private var theme
    let icon: DesktopIcon
    let title: LocalizedStringKey
    var count: String?
    var subtitle: LocalizedStringKey?
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    DesktopIconView(icon: icon, size: 18, strokeWidth: 1.75)
                        .foregroundStyle(theme.inkSecondary)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
                    Text(title)
                        .font(theme.font(17, .semibold))
                        .tracking(-0.14)
                        .foregroundStyle(theme.ink)
                    if let count {
                        Text(verbatim: count)
                            .font(theme.font(11))
                            .foregroundStyle(theme.inkSecondary)
                            .padding(.leading, 4)
                    }
                }
                .frame(height: 24)
                if let subtitle {
                    Text(subtitle)
                        .font(theme.font(12))
                        .foregroundStyle(theme.inkSecondary)
                        .frame(height: 18)
                }
            }
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { Rectangle().fill(theme.hairline.opacity(0.4)).frame(height: 1) }
    }
}

extension IPadParityScreen {
    /// The page surfaces (desktop-*-53 to -56): the page in the main column.
    var parityPage: DesktopPage? {
        switch self {
        case .routinesCalendar, .routinesList, .routinesLogs, .routineEdit: .automations
        case .teamMap: .teamMap
        case .memoryPage, .memoryMap, .memoryTags, .memoryQuality, .memoryMapRadial, .memoryMapColumns: .memory
        default: nil
        }
    }
}
