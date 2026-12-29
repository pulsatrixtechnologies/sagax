import CompanionCore
import SwiftUI

/// The same rows are used in the panel, in the composer and in Appearance.
struct UILayoutEditor: View {
    @EnvironmentObject private var session: Session
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @Environment(\.themePalette) private var themePalette

    let zones: [UILayout.Zone]
    var finish: (() -> Void)? = nil

    @State private var edits: [Edit] = []

    static var parityOpen: Bool {
        #if DEBUG
        return ParityLaunch.current != nil && ProcessInfo.processInfo.arguments.contains("-parity-customize-layout")
        #else
        return false
        #endif
    }

    private enum Edit {
        case visibility(UILayout.Zone, String, hidden: Bool)
        case move(UILayout.Zone, String, String)
        case reset(UILayout.Zone)

        func apply(to layout: inout UILayout, keepingDuetWay: Bool) {
            switch self {
            case let .visibility(zone, id, hidden):
                if layout.hidden(zone).contains(id) != hidden { layout.toggle(zone, id, keepingDuetWay: keepingDuetWay) }
            case let .move(zone, id, neighbour): layout.move(zone, id, beside: neighbour)
            case let .reset(zone): layout.reset(zone)
            }
        }
    }

    /// Duet's editor: the last way back to Customize on screen stays shown
    /// [D-20261225-004]. The other looks keep their home and its account
    /// button, so nothing is held there.
    private var keepsDuetWay: Bool { zones.contains(.duetHeader) }

    private var layout: UILayout {
        var layout = prefs.uiLayout
        for edit in edits { edit.apply(to: &layout, keepingDuetWay: keepsDuetWay) }
        return layout
    }

    private var actionInk: Color {
        Theme.palette.accentText.readable(on: Theme.palette.card, minimum: 5).color
    }

    var body: some View {
        let snapshot = layout
        VStack(spacing: 0) {
            if let finish { header(finish) }
            ThemedList(ink: false) {
                ForEach(zones, id: \.self) { zone in
                    section(zone, layout: snapshot)
                }
                Button("Reset to defaults", action: reset)
                    .foregroundStyle(actionInk)
                    .listRowBackground(Theme.card)
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .environment(\.editMode, .constant(.active))
        }
        .background(Theme.bg)
        .tint(actionInk)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(finish == nil ? .visible : .hidden, for: .navigationBar)
    }

    private func header(_ finish: @escaping () -> Void) -> some View {
        let cancel = Button(role: .cancel, action: finish) {
            Text("Cancel")
                .frame(minHeight: Theme.Metric.glassLarge)
                .contentShape(Rectangle())
        }
        .keyboardShortcut(.cancelAction)
        let title = Text("Customize")
            .font(Theme.Font.bodyMedium)
            .accessibilityAddTraits(.isHeader)
        let save = Button {
            prefs.changeUILayout(session) { layout in
                for edit in edits { edit.apply(to: &layout, keepingDuetWay: keepsDuetWay) }
            }
            finish()
        } label: {
            Text("Save")
                .frame(minHeight: Theme.Metric.glassLarge)
                .contentShape(Rectangle())
        }
        .keyboardShortcut(.defaultAction)
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                cancel
                Spacer(minLength: 0)
                title
                Spacer(minLength: 0)
                save
            }
            if keepsDuetWay {
                VStack(spacing: 0) {
                    title
                    HStack {
                        cancel
                        Spacer()
                        save
                    }
                }
            }
        }
        .padding(.horizontal, 16)
        .frame(minHeight: Theme.Metric.glassLarge)
        .overlay(alignment: .bottom) { Divider() }
    }

    private var title: LocalizedStringKey {
        let duet: [UILayout.Zone] = [.duetHeader, .duetPlaceParts, .duetTasks, .appearanceChoices]
        if duet.contains(where: zones.contains) { return "Customize" }
        return zones == [.composerBar] || zones == [.grokBar] ? "Message bar buttons" : "Bot panel layout"
    }

    /// What this device does not draw in the reference layout: no dead switch.
    private func skips(_ zone: UILayout.Zone, _ id: String) -> Bool {
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        switch zone {
        case .grokBar: return phone && id == "usage"
        // the iPad's home is its sidebar, and its search has other kinds
        case .grokParts: return phone == (id == "searchFilters")
        default: return false
        }
    }

    private func section(_ zone: UILayout.Zone, layout: UILayout) -> some View {
        let listed = zone.hasField
            ? layout.composerItems(beforeField: true, in: zone) + ["field"] + layout.composerItems(beforeField: false, in: zone)
            : layout.visible(zone)
        let shown = listed.filter { !skips(zone, $0) }
        let hidden = layout.hidden(zone).filter { !skips(zone, $0) }
        return Section {
            ForEach(shown, id: \.self) { id in
                row(zone, id: id, order: shown)
                    .moveDisabled(id == "field" || !zone.ordered)
            }
            .onMove { source, destination in
                guard let from = source.first else { return }
                let to = destination > from ? destination - 1 : destination
                guard shown.indices.contains(to), from != to else { return }
                move(zone, shown[from], beside: shown[to], in: shown)
            }
            if !hidden.isEmpty {
                Text("Hidden").font(.caption).foregroundStyle(Theme.textSecondary)
                    .listRowBackground(Theme.card)
                    .accessibilityAddTraits(.isHeader)
            }
            ForEach(hidden, id: \.self) { id in
                row(zone, id: id, order: shown)
            }
        } header: {
            if !zone.hasField || zones.count > 1 { Text(zone.title) }
        }
    }

    private func row(_ zone: UILayout.Zone, id: String, order: [String]) -> some View {
        let index = order.firstIndex(of: id)
        let hidden = index == nil || (id == "suggestions" && !prefs.showSuggestions)
            || (id == "permissions" && !prefs.showPanelPermissions)
        // the scopes of the search say what its own filters say
        let label = zone == .grokSearch ? SearchScope(rawValue: id)?.titleKey ?? Self.label(id) : Self.label(id)
        // the last way back to Customize on screen: its switch is off, and one line says why
        let lastWay = keepsDuetWay && !hidden && layout.isLastDuetWay(zone, id)
        let labels = VStack(alignment: .leading, spacing: 2) {
            Text(label).foregroundStyle(hidden ? Theme.palette.textSecondary.readable(on: Theme.palette.card).color : Theme.textPrimary)
            if zone != .grokSearch, let note = note(id) {
                Text(note).font(.caption).foregroundStyle(Theme.textSecondary)
            }
            if lastWay {
                Text("The last way back to Customize cannot be hidden.").font(.caption).foregroundStyle(Theme.textSecondary)
                    .accessibilityIdentifier("layout.lastWay")
            }
        }
        let controls = HStack(spacing: 0) {
            // a part that stands in a place of its own is shown or hidden, not moved
            if id != "field", zone.ordered {
                control(Text("Move \(Text(label)) up"), icon: "chevron.up", enabled: (index ?? 0) > 0) {
                    if let index { move(zone, id, beside: order[index - 1], in: order) }
                }
                control(Text("Move \(Text(label)) down"), icon: "chevron.down", enabled: index.map { $0 + 1 < order.count } == true) {
                    if let index { move(zone, id, beside: order[index + 1], in: order) }
                }
            }
            if id != "field" {
                control(hidden ? Text("Show \(Text(label))") : Text("Hide \(Text(label))"), icon: hidden ? "eye.slash" : "eye", enabled: !lastWay) {
                    toggle(zone, id)
                }
            }
        }
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 4) {
                labels.frame(minWidth: 116, alignment: .leading)
                Spacer(minLength: 0)
                controls
            }
            VStack(alignment: .leading, spacing: 0) {
                labels
                controls.frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .padding(.leading, 8)
        .background {
            if finish != nil && id != "field" {
                RoundedRectangle(cornerRadius: 8)
                    .strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("layout.\(zone.rawValue).\(id)")
        .listRowBackground(Theme.card)
    }

    private func control(_ label: Text, icon: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.subheadline)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(enabled ? actionInk : Theme.textTertiary)
        .accessibilityLabel(label)
        .disabled(!enabled)
    }

    private func move(_ zone: UILayout.Zone, _ id: String, beside target: String, in order: [String]) {
        guard zone.hasField, let field = order.firstIndex(of: "field"),
              let from = order.firstIndex(of: id), let to = order.firstIndex(of: target) else {
            apply(.move(zone, id, target))
            return
        }
        // The field is stationary. A drag across it changes sides, then moves
        // within that side; an arrow next to it crosses it in a single step.
        if from < field, to >= field {
            for next in order[(from + 1)...field] { apply(.move(zone, id, next)) }
        } else if from > field, to <= field {
            for next in order[field..<from].reversed() { apply(.move(zone, id, next)) }
        }
        if target != "field" { apply(.move(zone, id, target)) }
    }

    private func toggle(_ zone: UILayout.Zone, _ id: String) {
        switch id {
        case "suggestions": prefs.setShowSuggestions(session, !prefs.showSuggestions)
        case "permissions": prefs.setShowPanelPermissions(session, !prefs.showPanelPermissions)
        default: apply(.visibility(zone, id, hidden: !layout.hidden(zone).contains(id)))
        }
    }

    private func reset() {
        for zone in zones { apply(.reset(zone)) }
        if finish == nil, zones.contains(.botPanelSections) {
            prefs.update(session) {
                $0.setShowSuggestions(true)
                $0.values[PersonPrefKey.showPanelPermissions] = "0"
            }
        }
    }

    private func apply(_ edit: Edit) {
        if finish == nil {
            prefs.changeUILayout(session) { edit.apply(to: &$0, keepingDuetWay: keepsDuetWay) }
        } else {
            edits.append(edit)
        }
    }

    static func label(_ id: String) -> LocalizedStringKey {
        switch id {
        case "dotIdentity": "Dot"
        case "dotRead": "Read thread"
        case "dotWrite": "Write"
        case "dotDictate": "Dictate"
        case "dotCall": "Call"
        case "pinHeader": "Bot and time"
        case "pinFirst": "First item"
        case "pinSecond": "Second item"
        case "pinRetry": "Refresh error"
        case "panel:activity": "Activity tab"
        case "panel:library": "Library tab"
        case "panel:coding": "Task tab"
        case "routines": "Upcoming"
        case "suggestions": "Suggested"
        case "computer": "Computer"
        case "voiceChat": "Voice chat"
        case "taskList": "Tasks"
        case "coding": "Task"
        case "remoteSessions": "Remote sessions"
        case "permissions": "Permissions"
        case "provenance": "Package origin"
        case "gear": "botPanel.editPersona"
        case "share": "Share"
        case "close": "Close"
        case "plus": "Plus button"
        case "model": "Model choice"
        case "usage": "Usage pill"
        case "voice": "Voice button"
        case "menu": "Bots and groups"
        case "bot": "The bot"
        case "apps": "Apps"
        case "account": "My account"
        case "conversation": "Conversation"
        case "tasks": "Tasks"
        case "pages": "Pages"
        case "threads": "Topics button"
        case "pods": "Development button"
        case "callMute": "Call microphone"
        case "callEnd": "Hang up"
        case "topics": "Topics"
        case "bots": "Bots and groups list"
        case "dictation": "Dictation"
        case "working": "Working pill"
        case "disclaimer": "AI note"
        case "emptyCard": "Empty conversation card"
        case "callMenu": "Call menu"
        case "drawerSearch": "Search in the drawer"
        case "drawerSettings": "Settings in the drawer"
        case "important": "Important"
        case "active": "duetTasks.active"
        case "suggested": "Suggested"
        case "canWait": "duetTasks.canWait"
        case "archived": "Archived"
        case "taskSearch": "Search"
        case "taskFilter": "Filter"
        case "taskHeading": "duetTasks.part.heading"
        case "taskAge": "duetTasks.part.age"
        case "taskState": "duetTasks.part.state"
        case "taskDocument": "duetTasks.part.document"
        case "taskAdd": "duetTasks.part.add"
        case "taskAddMic": "duetTasks.part.addMic"
        case "taskPageIcon": "duetTasks.part.pageIcon"
        case "taskPageTick": "duetTasks.part.pageTick"
        case "taskPagePlus": "duetTasks.part.pagePlus"
        case "taskPageMic": "duetTasks.part.pageMic"
        case "taskPageJump": "duetTasks.part.pageJump"
        case "photos": "Photo or video"
        case "camera": "Take Photo"
        case "scan": "Scan document"
        case "files": "Choose File"
        case "homeCreate": "Create button"
        case "homeApps": "Apps button"
        case "homeSearch": "Search button"
        case "chatMenu": "Conversation menu"
        case "searchFilters": "Search filters"
        case "skinMode": "Light or dark"
        case "botAccent": "Accent"
        case "reviewMode": "Review mode"
        case "exceptions": "My rules"
        case "pagesCreate": "Creation card"
        case "pagesTools": "Filters"
        case "pagesList": "Finished work"
        case "pagesTemplates": "Templates"
        case "pagesSort": "Sort order"
        case "pagesTypes": "Types"
        case "pagesSearch": "Search"
        case "pagesLayout": "List or grid"
        case "sessionsNew": "New session"
        case "sessionsNeedsYou": "Needs your answer"
        case "sessionsYourTurn": "Your turn"
        case "sessionsWorking": "Working"
        case "sessionsReady": "Ready"
        case "sessionsPaused": "Paused until it reconnects"
        case "placeBot": "The bot beside the title"
        case "pagesThumbs": "Thumbnails"
        case "pagesMore": "Row menu"
        case "pagesAdd": "Create button"
        case "sessionsRefresh": "Refresh button"
        default: "Message field"
        }
    }

    /// What the row says under its name. A note that names a way left once
    /// the part is hidden reads the layout as it is edited: it never names a
    /// way that is hidden too.
    private func note(_ id: String) -> LocalizedStringKey? {
        switch id {
        case "taskList": "What the bot is doing and has done"
        case "coding": "The agents at work for the bot"
        case "menu": "Hidden, it still opens with a pull from the left edge."
        case "threads", "pods": "Shown when the conversation has some."
        case "callEnd":
            layout.shows("callMenu")
                ? "Hidden, the call menu still hangs up."
                : "Hidden with the call menu, opening another conversation still hangs up."
        case "close": "Even hidden, Escape or the panel button at the top of the conversation closes the panel."
        default: nil
        }
    }
}

private extension UILayout.Zone {
    var title: LocalizedStringKey {
        switch self {
        case .botPage: "Tabs"
        case .botPanelSections: "Sections"
        case .botPanelButtons: "Buttons"
        case .composerBar, .grokBar: "Message bar buttons"
        case .duetHeader: "Top of the screen"
        case .duetPlaces: "Bottom bar"
        case .duetCall: "Call buttons"
        case .duetDrawer: "Drawer sections"
        case .duetParts, .grokParts: "Other parts"
        case .duetPages: "Pages, sections"
        case .duetPagesTools: "Pages, filters"
        case .duetComputer: "Computer, sections"
        case .duetPlaceParts: "Pages and Computer, other parts"
        case .duetTasks: "duetTasks.zone.sections"
        case .duetTaskTools: "duetTasks.zone.tools"
        case .duetTaskParts: "duetTasks.zone.parts"
        case .grokCard: "Plus menu"
        case .grokSearch: "Search filters"
        case .appearanceChoices: "Appearance"
        case .reviewChoices: "Approvals"
        case .dotWatch: "Apple Watch"
        case .dotWidget: "Dot widget"
        case .pinnedWidget: "Pinned widget"
        }
    }

}

extension UILayout {
    /// The message bar of the look worn.
    static var composerZone: Zone { Theme.isGrok ? .grokBar : .composerBar }

    /// A part of the reference layout that Customize hides. Every other look
    /// draws it as before.
    func grokShows(_ part: String) -> Bool { !Theme.isGrok || shows(part, in: .grokParts) }
}

extension UILayout.Zone {
    static var panel: [UILayout.Zone] { [.botPage, .botPanelSections, .botPanelButtons, .pinnedWidget, .dotWidget, .dotWatch] }

    /// What the conversation's editor lists: Duet adds its own bars.
    static var conversation: [UILayout.Zone] {
        Theme.isDuet ? [.duetHeader, .composerBar, .duetPlaces, .duetCall, .duetDrawer, .duetParts] + duetTasks + duetPagesPlace + [.duetComputer] : Theme.isGrok ? grok : [.composerBar]
    }

    /// What the Tasks place's own editor lists.
    static var duetTasks: [UILayout.Zone] { [.duetTasks, .duetTaskTools, .duetTaskParts] }

    /// What Duet's Pages place lists when it is customized from there.
    static var duetPagesPlace: [UILayout.Zone] { [.duetPages, .duetPagesTools, .duetPlaceParts] }

    private static var grok: [UILayout.Zone] {
        [.grokBar, .grokCard] + (UIDevice.current.userInterfaceIdiom == .phone ? [.grokSearch] : []) + [.grokParts, .appearanceChoices, .reviewChoices]
    }
}

struct UILayoutSettingsRow: View {
    var panel: Bool
    var desktop = false
    @State private var open = false

    private var title: LocalizedStringKey { panel ? "Bot panel layout" : "Message bar buttons" }

    var body: some View {
        Group {
            if desktop {
                DesktopLinkRow(label: Text(title), identifier: panel ? "botPanelLayout" : "messageBarLayout") {
                    open = true
                }
            } else {
                SettingsRow(title: title, accessory: .chevron,
                            identifier: panel ? "settings.botPanelLayout" : "settings.messageBarLayout") { open = true }
            }
        }
        .themedSheet(isPresented: $open) {
            NavigationStack {
                UILayoutEditor(zones: panel ? UILayout.Zone.panel : desktop && !Theme.isGrok ? [.composerBar] : UILayout.Zone.conversation)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { open = false }
                        }
                    }
            }
        }
    }
}
