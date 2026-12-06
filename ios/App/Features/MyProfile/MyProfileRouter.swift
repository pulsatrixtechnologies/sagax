import CompanionCore
import SwiftUI

/// Each lot replaces its slot with its page, inside MyProfileFrame.
struct MyProfileRouter: View {
    @EnvironmentObject private var session: Session
    @Environment(\.desktopTheme) private var theme
    @ObservedObject private var flags = DesktopSidebarFlags.shared
    @ObservedObject private var achievements = AchievementStore.shared
    @StateObject private var memory = MemoryManagerModel()
    @State private var summary: MyProfileSummary?
    let view: MyProfileView
    let phone: Bool
    let open: (MyProfileView) -> Void
    let openChat: (Chat) -> Void

    var body: some View {
        content.task(id: session.connection?.id) {
            summary = nil
            guard let client = session.profileClient else { return }
            let result = try? await client.myProfileSummary()
            guard !Task.isCancelled else { return }
            summary = result
        }
    }

    @ViewBuilder private var content: some View {
        switch view {
        case .profile: index                                      // L15
        case .profileEdit: AchievementsPage()                      // L15
        case .achievements: AchievementsPage()                     // L16
        case .routines: routines(.list)                            // L17
        case .routinesCalendar: routines(.calendar)                // L18
        case .routinesLogs: routines(.list, logs: true)             // L17
        case .routinesWebhooks, .routineDetail: routines(.list)     // L19
        case .teamMap:                                             // L20
            if phone { TeamMapContent(openChat: openChat) }
            else { DesktopTeamMapPage() }
        case .memory, .memoryNote: memoryPage                      // L21
        case .memoryMap, .memoryTags, .memoryQuality: memoryPage    // L22
        case .remote, .remoteSessions: computers                   // L23
        case .browseBots: index                                   // Reserved until L26
        }
    }

    private var index: some View {
        ProfileContentColumn {
            ProfileTitleRow(title: Text("My profile")) { EmptyView() }
            ForEach(sections, id: \.self) { section in
                Button { open(section.view) } label: {
                    HStack(spacing: 12) {
                        DesktopIconView(icon: section.icon, size: 18)
                            .foregroundStyle(theme.inkSecondary)
                        Text(section.label).font(theme.font(14)).foregroundStyle(theme.ink)
                        Spacer()
                        DesktopIconView(icon: .chevronRight, size: 14)
                            .foregroundStyle(theme.inkSecondary)
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .desktopHairlineBox()
                .accessibilityIdentifier("my-profile-entry.\(section.rawValue)")
            }
        }
    }

    private var sections: [MyProfileSections.Section] {
        MyProfileSections.visible(gate: session.surfaceGate, features: flags.features, organization: session.surfaceGate.organization,
                                  connected: session.connection != nil, achievementsReady: achievements.status == .ready)
    }

    private func routines(_ schedule: TasksRoutinesView.ScheduleView, logs: Bool = false) -> some View {
        GeometryReader { proxy in
            NavigationStack {
                // The phone keeps the phone editor sheet: the desktop flag
                // only when the device is not a phone, or the desktop's fixed
                // 476 pt panel is drawn inside a 402 pt phone and the width
                // goes negative (#6399). The navigation bar stays visible.
                TasksRoutinesView(page: .automations, initialSchedule: schedule, initialSection: logs ? .logs : .routines)
                    .environment(\.automationsGridDays, phone ? 1 : 7)
                    .environment(\.automationsDesktop, !phone)
                    .environment(\.automationsPageWidth, proxy.size.width)
                    .toolbar(!phone ? .visible : .hidden, for: .navigationBar)
            }
        }
    }

    @ViewBuilder private var memoryPage: some View {
        if phone {
            // One navigation stack for the whole profile (#6399): the host's
            // stack pushes the folders and the notes of this page, so Back
            // pops a folder or a note first instead of replacing the whole
            // view, and New and search stay reachable on the pushed page.
            MemorySourcesPage(model: memory)
                .environmentObject(memory)
        } else {
            DesktopMemoryPage()
        }
    }

    private var computers: some View {
        ProfileContentColumn {
            ProfileTitleRow(title: Text("My computers")) { EmptyView() }
            if let devices = summary?.computers?.devices {
                ProfileSectionCard(title: Text("My devices"), id: "profile-devices") {
                    EmptyView()
                } content: {
                    ForEach(Array(devices.enumerated()), id: \.offset) { _, device in
                        Label(device.name, systemImage: device.kind == .computer ? "desktopcomputer" : "iphone")
                            .font(theme.font(14))
                            .foregroundStyle(theme.ink)
                            .frame(minHeight: 44)
                    }
                }
            }
        }
    }
}

private extension MyProfileSections.Section {
    var label: LocalizedStringKey {
        switch self {
        case .achievements: "Achievements"
        case .routines: "Routines"
        case .teamMap: "My team"
        case .memory: "Memory"
        case .remote: "My computers"
        }
    }

    var icon: DesktopIcon {
        switch self {
        case .achievements: .trophy
        case .routines: .calendarDays
        case .teamMap: .network
        case .memory: .brain
        case .remote: .monitor
        }
    }
}
