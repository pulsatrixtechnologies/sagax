#if DEBUG
import CompanionCore
import SwiftUI

struct MyProfileParityGallery: View {
    @Environment(\.desktopTheme) private var theme
    @Environment(\.themePalette) private var palette
    @State private var selected: MyProfileView = .routines
    @State private var query = ""
    @State private var awake = true
    @State private var status = "all"
    let phone: Bool
    let close: () -> Void

    var body: some View {
        MyProfileFrame(view: selected, name: "Sam Rivera", photo: nil, open: { selected = $0 }, close: close) {
            ProfileContentColumn {
                title
                if selected != .profile {
                    toolbar
                    cards
                }
            }
        }
        .onAppear { ParityReady.shared.arrived(IPadParityScreen.myProfileBlocks.rawValue) }
        .environment(\.desktopTheme, phone ? DesktopTheme.of(palette) : theme)
    }

    private var title: some View {
        let summary = Text("Your bots' scheduled work") + Text(verbatim: " · ")
            + Text("● 1 running").foregroundColor(theme.accent)
        return ProfileTitleRow(title: Text(selected == .profile ? "My profile" : "Routines"), subtitle: summary) {
            ProfilePrimaryButton(title: "New routine", icon: .plus) { }
        }
    }

    private var toolbar: some View {
        ProfileToolbar(query: $query, searchLabel: "Search", entries: entries) {
            DesktopPageSegment(
                label: "Routines", value: selected,
                options: [
                    (.routines, "List", .list, "my-profile-demo-list"),
                    (.routinesCalendar, "Calendar", .calendarDays, "my-profile-demo-calendar"),
                    (.routinesLogs, "Run logs", .fileText, "my-profile-demo-logs"),
                ],
                minimumHitHeight: 44, profileStyle: true, badge: { $0 == .routinesLogs ? 1 : nil }
            ) { selected = $0 }
        } fields: {
            VStack(spacing: 4) {
                DesktopSelect(options: [("all", String(localized: "Any status")), ("paused", String(localized: "Paused"))],
                              selection: status, label: Text("Status"), minimumHitHeight: 44) { status = $0 }
                DesktopSwitch(isOn: awake, label: Text("Keep this computer awake for routines"), minimumHitHeight: 44) {
                    awake.toggle()
                }
            }
        }
    }

    private var entries: [DesktopMenuEntry] {
        [
            DesktopMenuEntry(id: "profile-clear", title: String(localized: "Clear filters"), icon: .x, kind: .action {
                query = ""; status = "all"
            }),
            DesktopMenuEntry(id: "profile-webhooks", title: "Webhooks", icon: .chevronRight, kind: .action {
                selected = .routinesWebhooks
            }),
        ]
    }

    private var cards: some View {
        VStack(spacing: 12) {
            ProfileSectionCard(title: Text("Today"), id: "profile-demo-today") {
                EmptyView()
            } content: {
                routineRow("Morning brief", subtitle: "Weekdays, 8:00 · Ada · Reports",
                           status: Text("● ran 8:00").foregroundColor(theme.success))
                Divider()
                routineRow("Midday check", subtitle: "Weekdays, 12:00 · Ada",
                           status: Text("● running").foregroundColor(theme.accent))
            }
            ProfileSectionCard(title: Text("Memory"), id: "profile-demo-memory", linkInHeading: true) {
                ProfileCardLink(title: Text("128 notes · Open")) { selected = .memory }
            } content: {
                ProfileCardRow(icon: .brain, title: Text("2 proposals to review"),
                               subtitle: Text("Nimbus suggests “Prefer short summaries”")) { EmptyView() }
                Divider()
                ProfileCardRow(icon: .pin, title: Text("Release checklist"),
                               subtitle: Text("Pinned · Ada's memory · changed 2 h ago")) {
                    DesktopIconView(icon: .chevronRight, size: 16).foregroundStyle(theme.inkSecondary)
                }
            }
            ProfileSectionCard(title: Text("My computers"), id: "profile-demo-computers", linkInHeading: true) {
                ProfileCardLink(title: Text("5 computers · Open")) { selected = .remote }
            } content: {
                ProfileCardRow(icon: .monitor, title: Text("This computer"), subtitle: Text("Computer · This device"),
                               status: Text("● Online now").foregroundColor(theme.success)) { EmptyView() }
            }
            empty
        }
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Scheduled calls").font(theme.font(15)).foregroundStyle(theme.inkSecondary)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) {
                    emptyWords.fixedSize(horizontal: true, vertical: false)
                    ProfilePrimaryButton(title: "New routine", icon: .plus) { }
                }
                VStack(spacing: 16) {
                    emptyWords
                    ProfilePrimaryButton(title: "New routine", icon: .plus) { }
                }
            }
            .padding(22)
            .frame(maxWidth: .infinity)
            .overlay(RoundedRectangle(cornerRadius: theme.radiusXl)
                .stroke(theme.hairline.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [4, 4])))
        }
        .padding(.top, 12)
    }

    private var emptyWords: some View {
        VStack(spacing: 0) {
            Text("No schedules yet.").font(theme.font(14, .medium)).foregroundStyle(theme.ink)
            Text("A routine asks a bot to do something later, or every day.")
                .font(theme.font(14)).foregroundStyle(theme.inkSecondary)
        }
        .multilineTextAlignment(.center)
    }

    private func routineRow(_ label: LocalizedStringKey, subtitle: LocalizedStringKey, status: Text) -> some View {
        ProfileCardRow(icon: .calendarClock, title: Text(label), subtitle: Text(subtitle), status: status) {
            ProfileRowMenu(label: Text("More options"), entries: [
                DesktopMenuEntry(id: "profile-demo-open", title: String(localized: "Open"), icon: .chevronRight, kind: .action {
                    selected = .routineDetail
                }),
            ])
        }
    }
}
#endif
