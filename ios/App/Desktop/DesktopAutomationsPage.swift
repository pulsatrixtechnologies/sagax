import SwiftUI

// MARK: - Automations

/// The Automations page: the routines, their
/// calendar, logs and editor (TasksRoutinesView in its Automations form).
/// The desktop's week grid and its right column (the mini month and My
/// bots) are not drawn yet: the calendar is the phone's day agenda.
struct DesktopAutomationsPage: View {
    @Environment(\.desktopTheme) private var theme

    var body: some View {
        // its navigation bar is the page's header: the title and the
        // routines' own actions (New, the view pickers)
        // the column's width: the page header folds as the desktop's does
        GeometryReader { proxy in
            NavigationStack {
                TasksRoutinesView(page: .automations)
                    .navigationBarTitleDisplayMode(.inline)
                    // the desktop's week, not the phone's day
                    .environment(\.automationsGridDays, 7)
                    // lot 4: the desktop's header and right column
                    .environment(\.automationsDesktop, true)
                    .environment(\.automationsPageWidth, proxy.size.width)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.app)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("desktop-automations")
    }
}
