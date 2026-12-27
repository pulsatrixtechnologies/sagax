// The reference layout's settings (#9899): the approval mode as rows with a
// check, always all in view, the person's rules under it; light, dark and
// the accent as tiles; a confirmation as an alert with two equal buttons,
// where red stays for what deletes.
import CompanionCore
import SwiftUI

// MARK: - Approvals

/// The person's default review mode, one row each (Settings > Approval rules).
@MainActor
final class GrokReviewModel: ObservableObject {
    @Published private(set) var mode: PersonApprovalMode?
    @Published private(set) var loaded = false
    @Published private(set) var saving = false
    @Published private(set) var rules: [OwnerApprovalRule] = []
    @Published var error: String?

    func load(_ client: CompanionClient?) async {
        guard let client else { return }
        do {
            mode = try await client.defaultApprovalMode()
            rules = try await client.approvalRules()
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
        loaded = true
    }

    /// The check moves once the server has the choice, never before.
    func choose(_ next: PersonApprovalMode, client: CompanionClient?) async {
        guard let client, !saving, next != mode else { return }
        saving = true
        defer { saving = false }
        error = nil
        do {
            _ = try await Session.withStepUp(client) { stepUp in self.mode = try await client.setDefaultApprovalMode(next, stepUp: stepUp) }
        } catch { self.error = error.localizedDescription }
    }

    func remove(_ rule: OwnerApprovalRule, client: CompanionClient?) async {
        guard let client else { return }
        do {
            _ = try await Session.withStepUp(client) { stepUp in try await client.deleteApprovalRule(id: rule.id, stepUp: stepUp) }
            rules.removeAll { $0.id == rule.id }
        } catch { self.error = error.localizedDescription }
    }
}

extension PersonApprovalMode {
    var title: LocalizedStringKey {
        switch self {
        case .ask: "Ask first"
        case .auto: "Approve for me"
        case .full: "Full access"
        }
    }

    var hint: LocalizedStringKey {
        switch self {
        case .ask: "Bots without their own mode ask before acting."
        case .auto: "Sagax reviews actions for bots without their own mode and asks when it needs your approval."
        case .full: "Bots without their own mode can act without asking, subject to the rules below."
        }
    }
}

/// The two blocks of the Approvals page, in the person's order.
struct GrokReviewSections<AddRule: View>: View {
    @ViewBuilder let addRule: () -> AddRule
    @Environment(\.themePalette) private var themePalette
    @EnvironmentObject private var session: Session
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    @StateObject private var model = GrokReviewModel()
    @State private var removing: OwnerApprovalRule?

    var body: some View {
        ForEach(prefs.uiLayout.visible(.reviewChoices), id: \.self) { block in
            if block == "reviewMode" { modeSection } else { rulesSections }
        }
        .task { await model.load(session.settingsClient) }
    }

    private var modeSection: some View {
        Section {
            ForEach(PersonApprovalMode.allCases, id: \.self) { mode in
                Button {
                    Haptics.selection()
                    Task { await model.choose(mode, client: session.settingsClient) }
                } label: {
                    HStack(spacing: 12) {
                        Text(mode.title).font(Theme.Font.rowTitle).foregroundStyle(Theme.textPrimary)
                        Spacer(minLength: 8)
                        if model.mode == mode {
                            Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.textPrimary)
                        }
                    }
                    .frame(minHeight: 28)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(model.saving)
                .accessibilityAddTraits(model.mode == mode ? .isSelected : [])
                .accessibilityHint(Text(mode.hint))
                .accessibilityIdentifier("review-mode.\(mode.rawValue)")
            }
        } header: {
            Text("Approvals")
        } footer: {
            if let error = model.error {
                Text(verbatim: error)
            } else if let mode = model.mode {
                Text(mode.hint)
            } else if model.loaded {
                Text("Choose a default")
            }
        }
    }

    @ViewBuilder
    private var rulesSections: some View {
        rules("ask", title: "Always ask", hint: "Your bots stop and ask when an action matches these rules.")
        rules("allow", title: "Allow without asking", hint: "Your bots continue when an action matches these rules.")
        rules("deny", title: "Always refuse", hint: "Your bots never do what matches these rules.")
        addRule()
    }

    @ViewBuilder
    private func rules(_ behavior: String, title: LocalizedStringKey, hint: LocalizedStringKey) -> some View {
        let shown = model.rules.filter { $0.behavior == behavior }
        // a refusal is rare: its empty block would only fill the page
        if behavior != "deny" || !shown.isEmpty {
            Section {
                if shown.isEmpty {
                    Text("No rules yet").font(Theme.Font.rowTitle).foregroundStyle(Theme.textSecondary)
                }
                ForEach(shown) { rule in
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: rule.description).font(Theme.Font.rowTitle).foregroundStyle(Theme.textPrimary)
                            Text(verbatim: rule.botName ?? String(localized: "All bots")).font(Theme.Font.label).foregroundStyle(Theme.textSecondary)
                        }
                        Spacer(minLength: 8)
                        Button { removing = rule } label: {
                            Image(systemName: "trash").font(.system(size: 14)).foregroundStyle(Theme.textSecondary)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(Text("Remove \(rule.description)"))
                        .accessibilityIdentifier("review-rule-remove.\(rule.id)")
                    }
                    .themedConfirmation(Text("Delete this rule?"), isPresented: Binding(get: { removing?.id == rule.id }, set: { if !$0 { removing = nil } })) {
                        Button("Delete", role: .destructive) { Task { await model.remove(rule, client: session.settingsClient) } }
                        Button("Cancel", role: .cancel) {}
                    } message: { Text(verbatim: rule.description) }
                }
            } header: {
                // over the rules, as a sentence that introduces them
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).foregroundStyle(Theme.textPrimary)
                    Text(hint).foregroundStyle(Theme.textSecondary).fixedSize(horizontal: false, vertical: true)
                }
                .font(Theme.Font.label)
                .textCase(nil)
                .padding(.top, 12)
            }
        }
    }
}

// MARK: - Appearance

/// One choice of a row of tiles: a glyph in the tile, its name under it.
struct GrokChoiceTile<Glyph: View>: View {
    @Environment(\.themePalette) private var themePalette
    @ScaledMetric(relativeTo: .body) private var labelSize: CGFloat = 12.5
    let title: LocalizedStringKey
    let selected: Bool
    var enabled = true
    let identifier: String
    let action: () -> Void
    @ViewBuilder let glyph: () -> Glyph

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button {
            Haptics.selection()
            if !selected { action() }
        } label: {
            VStack(spacing: 9) {
                glyph()
                    .font(.system(size: 19, weight: .regular))
                    .foregroundStyle(selected ? Theme.textPrimary : Theme.textSecondary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 74)
                    .background(selected ? Theme.cardRaised : .clear, in: shape)
                    .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 1))
                Text(title)
                    .font(Theme.font(labelSize, selected ? .medium : .regular))
                    .foregroundStyle(selected ? Theme.textPrimary : Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(title))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

/// The Appearance page opens on the choices people make: the scheme, then
/// what the accent follows. Customize hides or reorders each row.
struct GrokAppearanceTiles: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @EnvironmentObject private var session: Session
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let mode: SkinModeChoice
    let offers: (SkinModeChoice) -> Bool
    let choose: (SkinModeChoice) -> Void

    var body: some View {
        VStack(spacing: 22) {
            ForEach(prefs.uiLayout.visible(.appearanceChoices), id: \.self) { row in
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(spacing: 12))
                    : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                layout {
                    if row == "skinMode" {
                        tile(.auto, "System", "circle.lefthalf.filled")
                        tile(.light, "Light", "sun.max")
                        tile(.dark, "Dark", "moon")
                    } else {
                        GrokChoiceTile(title: "Skin accent", selected: !prefs.botAccent, identifier: "accent.skin") {
                            prefs.setBotAccent(session, false)
                        } glyph: { Circle().fill(Theme.palette.accent.color).frame(width: 19, height: 19) }
                        GrokChoiceTile(title: "Bot color", selected: prefs.botAccent, identifier: "accent.bot") {
                            prefs.setBotAccent(session, true)
                        } glyph: {
                            Circle()
                                .fill(AngularGradient(colors: [.red, .orange, .yellow, .green, .blue, .purple, .red], center: .center))
                                .frame(width: 19, height: 19)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, SettingsMetrics.cardMargin)
        .padding(.top, 4)
        .padding(.bottom, SettingsMetrics.cardGap)
    }

    private func tile(_ choice: SkinModeChoice, _ title: LocalizedStringKey, _ symbol: String) -> some View {
        GrokChoiceTile(title: title, selected: mode == choice, enabled: offers(choice), identifier: "theme.mode.\(choice.rawValue)") {
            choose(choice)
        } glyph: { Image(systemName: symbol) }
    }
}

// MARK: - Confirmations

extension Theme {
    /// A confirmation that deletes nothing (sign out, pause, archive): red
    /// everywhere but in the reference layout, which keeps red for deletions.
    static var undoableRole: ButtonRole? { isGrok ? nil : .destructive }
}

extension View {
    /// The app's confirmation: the system's dialog, or, in the reference
    /// layout, its alert, whose two buttons have one size. Its actions always
    /// hold a Cancel: an alert adds none.
    @ViewBuilder
    func themedConfirmation<A: View, M: View>(_ title: Text, isPresented: Binding<Bool>, titleVisibility: Visibility = .visible, @ViewBuilder actions: () -> A, @ViewBuilder message: () -> M) -> some View {
        if Theme.isGrok {
            alert(title, isPresented: isPresented, actions: actions, message: message)
        } else {
            confirmationDialog(title, isPresented: isPresented, titleVisibility: titleVisibility, actions: actions, message: message)
        }
    }

    func themedConfirmation<A: View, M: View>(_ title: LocalizedStringKey, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A, @ViewBuilder message: () -> M) -> some View {
        themedConfirmation(Text(title), isPresented: isPresented, actions: actions, message: message)
    }

    @_disfavoredOverload
    func themedConfirmation<A: View, M: View>(_ title: String, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A, @ViewBuilder message: () -> M) -> some View {
        themedConfirmation(Text(verbatim: title), isPresented: isPresented, actions: actions, message: message)
    }

    func themedConfirmation<A: View>(_ title: Text, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A) -> some View {
        themedConfirmation(title, isPresented: isPresented, actions: actions, message: { EmptyView() })
    }

    func themedConfirmation<A: View>(_ title: LocalizedStringKey, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A) -> some View {
        themedConfirmation(Text(title), isPresented: isPresented, actions: actions)
    }

    @_disfavoredOverload
    func themedConfirmation<A: View>(_ title: String, isPresented: Binding<Bool>, @ViewBuilder actions: () -> A) -> some View {
        themedConfirmation(Text(verbatim: title), isPresented: isPresented, actions: actions)
    }
}

extension View {
    func themedConfirmation<T, A: View, M: View>(_ title: Text, isPresented: Binding<Bool>, titleVisibility: Visibility = .visible, presenting: T?, @ViewBuilder actions: @escaping (T) -> A, @ViewBuilder message: @escaping (T) -> M) -> some View {
        themedConfirmation(title, isPresented: isPresented, titleVisibility: titleVisibility) {
            if let presenting { actions(presenting) }
        } message: {
            if let presenting { message(presenting) }
        }
    }

    @_disfavoredOverload
    func themedConfirmation<T, A: View, M: View>(_ title: String, isPresented: Binding<Bool>, presenting: T?, @ViewBuilder actions: @escaping (T) -> A, @ViewBuilder message: @escaping (T) -> M) -> some View {
        themedConfirmation(Text(verbatim: title), isPresented: isPresented, presenting: presenting, actions: actions, message: message)
    }

    @_disfavoredOverload
    func themedConfirmation<T, A: View>(_ title: String, isPresented: Binding<Bool>, presenting: T?, @ViewBuilder actions: @escaping (T) -> A) -> some View {
        themedConfirmation(title, isPresented: isPresented, presenting: presenting, actions: actions) { _ in EmptyView() }
    }
}
