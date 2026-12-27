import SwiftUI
import UIKit

/// The person's photo and name use the chat header's capsule.
struct ProfileTopBar: View {
    let name: String
    let photo: UIImage?
    var backToProfile = false
    let back: (() -> Void)?
    let profile: () -> Void
    let close: () -> Void

    var body: some View {
        ZStack {
            if back != nil {
                DesktopHeaderPill(trailing: 14, hitHeight: 44, action: profile) {
                    AccountPhoto(photo: photo, name: name, size: 28)
                    Text(verbatim: name)
                        .font(theme.font(15))
                        .foregroundStyle(theme.ink)
                        .lineLimit(1)
                }
                .padding(.horizontal, 52)
                .accessibilityLabel(Text("Open my profile"))
                .accessibilityIdentifier("my-profile-pill")
            }
            HStack {
                if let back {
                    DesktopRoundButton(systemImage: "chevron.left", label: backToProfile ? "My profile" : "Back", icon: .chevronLeft, hitSize: 44, action: back)
                        .accessibilityIdentifier("my-profile-back")
                        .keyboardShortcut("[", modifiers: .command)
                }
                Spacer()
                DesktopRoundButton(systemImage: "xmark", label: "Close", icon: .x, hitSize: 44, action: close)
                    .accessibilityIdentifier("my-profile-close")
            }
            .padding(.leading, compact ? 40 : 16)
            .padding(.trailing, 16)
            .clearsWindowControls()
        }
        .padding(.top, compact ? 6 : 4)
        .padding(.bottom, compact ? 2 : 4)
    }

    @Environment(\.desktopTheme) private var theme
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var compact: Bool { sizeClass == .compact }
}

struct ProfileTitleRow<Action: View>: View {
    @Environment(\.desktopTheme) private var theme
    @Environment(\.profileColumnWidth) private var width
    let title: Text
    var subtitle: Text? = nil
    @ViewBuilder let action: () -> Action

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            heading
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            action()
                .fixedSize(horizontal: true, vertical: false)
                .offset(y: width <= 560 ? -5 : 0)
        }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 4) {
            title
                .font(theme.font(width <= 560 ? 22 : 24, .medium))
                .tracking(-0.24)
                .foregroundStyle(theme.ink)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                subtitle.font(theme.font(14)).foregroundStyle(theme.inkSecondary)
            }
        }
    }
}

struct ProfilePrimaryButton: View {
    @Environment(\.desktopTheme) private var theme
    let title: LocalizedStringKey
    let icon: DesktopIcon
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                DesktopIconView(icon: icon, size: 15)
                Text(title).font(theme.font(14, .medium))
            }
            .foregroundStyle(theme.app)
            .padding(.horizontal, 14)
            .frame(height: 34)
            .background(theme.ink, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct ProfileSearchField: View {
    @Environment(\.desktopTheme) private var theme
    let label: LocalizedStringKey
    @Binding var query: String
    var maximumWidth: CGFloat? = 260

    var body: some View {
        HStack(spacing: 8) {
            DesktopIconView(icon: .search, size: 15)
                .accessibilityHidden(true)
            TextField("", text: $query, prompt: Text(label).foregroundColor(theme.inkSecondary))
                .font(theme.font(14))
                .textFieldStyle(.plain)
                .foregroundStyle(theme.ink)
                .accessibilityLabel(Text(label))
        }
        .foregroundStyle(theme.inkSecondary)
        .padding(.horizontal, 12)
        .frame(height: 36)
        .background(theme.elevated, in: Capsule())
        .overlay(Capsule().strokeBorder(theme.hairlineWeak, lineWidth: 1))
        .padding(.vertical, 4)
        .frame(minWidth: 130, maxWidth: maximumWidth)
    }
}

struct ProfileToolbar<Segment: View, Fields: View>: View {
    @Environment(\.desktopTheme) private var theme
    @Binding var query: String
    @State private var menuOpen = false
    @Environment(\.profileColumnWidth) private var width
    let searchLabel: LocalizedStringKey
    let entries: [DesktopMenuEntry]
    @ViewBuilder let segment: () -> Segment
    @ViewBuilder let fields: () -> Fields

    var body: some View {
        if width <= 560 {
            VStack(alignment: .leading, spacing: 0) {
                ScrollView(.horizontal) { segment() }
                    .scrollIndicators(.hidden)
                searchAndMenu
            }
            .padding(.top, 8)
            .padding(.bottom, -3)
        } else {
            HStack(spacing: 8) {
                segment()
                Spacer(minLength: 0)
                searchAndMenu
            }
        }
    }

    private var searchAndMenu: some View {
        HStack(spacing: 8) {
            ProfileSearchField(label: searchLabel, query: $query, maximumWidth: width <= 560 ? nil : 260)
            DesktopRoundButton(systemImage: "ellipsis", label: "More options", active: menuOpen, icon: .ellipsis, hitSize: 44) {
                menuOpen.toggle()
            }
            .accessibilityIdentifier("my-profile-toolbar-menu")
            .popover(isPresented: $menuOpen, attachmentAnchor: .rect(.bounds), arrowEdge: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    fields()
                    DesktopMenuPanel(entries: entries, style: .standard, minimumRowHeight: 44, legacy: true) {
                        menuOpen = false
                    }
                }
                .padding(8)
                .background(theme.elevated)
                .desktopPopoverOnCompact()
            }
        }
    }
}

private struct ProfileColumnWidth: EnvironmentKey {
    static let defaultValue: CGFloat = 920
}

extension EnvironmentValues {
    fileprivate var profileColumnWidth: CGFloat {
        get { self[ProfileColumnWidth.self] }
        set { self[ProfileColumnWidth.self] = newValue }
    }
}

/// The common scrollable column. The desktop frame uses a 920 pt cap with
/// 32 pt gutters, dropping to 16 pt when the page has phone width.
struct ProfileContentColumn<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        GeometryReader { geometry in
            let gutter: CGFloat = geometry.size.width < 640 ? 16 : 32
            ScrollView {
                VStack(alignment: .leading, spacing: 12, content: content)
                    .environment(\.profileColumnWidth, min(geometry.size.width, 920) - 2 * gutter)
                    .padding(.horizontal, gutter)
                    .padding(.top, 24)
                    .padding(.bottom, 48)
                    .frame(maxWidth: 920)
                    .frame(maxWidth: .infinity)
            }
        }
    }
}

struct ProfileRowMenu: View {
    let label: Text
    let entries: [DesktopMenuEntry]

    var body: some View {
        Menu {
            DesktopMenuItems(entries: entries)
        } label: {
            DesktopHeaderButtonLabel {
                DesktopIconView(icon: .ellipsis, size: 15)
            }
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(label)
    }
}

struct ProfileCardLink: View {
    @Environment(\.desktopTheme) private var theme
    let title: Text
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                title.font(theme.font(13))
                DesktopIconView(icon: .chevronRight, size: 12)
                    .foregroundStyle(theme.inkSecondary)
            }
            .foregroundStyle(theme.ink)
            .padding(.leading, 12)
            .padding(.trailing, 8)
            .frame(height: 28)
            .background(theme.elevated, in: Capsule())
            .overlay(Capsule().strokeBorder(theme.hairlineWeak, lineWidth: 1))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct ProfileCardRow<Accessory: View>: View {
    @Environment(\.desktopTheme) private var theme
    @Environment(\.profileColumnWidth) private var width
    let icon: DesktopIcon
    let title: Text
    let subtitle: Text
    var status: Text? = nil
    @ViewBuilder let accessory: () -> Accessory

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                DesktopIconView(icon: icon, size: 16)
                    .foregroundStyle(theme.inkSecondary)
                    .frame(width: 32, height: 32)
                    .background(theme.ink.opacity(0.06), in: RoundedRectangle(cornerRadius: theme.radiusLg))
                VStack(alignment: .leading, spacing: 0) {
                    title.font(theme.font(14, .medium)).foregroundStyle(theme.ink)
                        .frame(minHeight: 20, alignment: .leading)
                    subtitle.font(theme.font(13.5)).foregroundStyle(theme.inkSecondary)
                        .frame(minHeight: 20, alignment: .leading)
                }
                .lineLimit(1)
                Spacer(minLength: 0)
                if width > 560 { status }
                accessory()
            }
            if width <= 560, let status {
                status.padding(.leading, 44)
            }
        }
        .font(theme.font(14))
        .padding(.vertical, width <= 560 && status != nil ? 11.5 : 12)
    }
}

/// Reuses the settings card shell for a group of profile rows.
struct ProfileSectionCard<Accessory: View, Content: View>: View {
    @Environment(\.desktopTheme) private var theme
    let title: Text
    let id: String
    var linkInHeading = false
    @Environment(\.profileColumnWidth) private var width
    @ViewBuilder let accessory: () -> Accessory
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                title
                    .font(theme.font(15))
                    .foregroundStyle(theme.inkSecondary)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                accessory()
            }
            .padding(.horizontal, 4)
            .frame(height: width <= 560 && linkInHeading ? 28 : nil)
            DesktopSettingsCard(title, identifier: id, showsHeading: false, content: content)
        }
        .padding(.top, 12)
    }
}
