// Settings > Appearance > App icon (AppIconPicker.tsx): the desktop's icons
// as alternate app icons, on the iPhone's page and on the iPad's. The system
// keeps the choice (`alternateIconName`): nothing else stores it.
import CompanionCore
import SwiftUI
import UIKit

@MainActor
final class AppIconModel: ObservableObject {
    @Published private(set) var current = AppIconChoice.shown(iconName: UIApplication.shared.alternateIconName).id
    @Published private(set) var busy: String?
    @Published private(set) var error: String?
    /// Fail closed until the server answers, as the look editors do.
    @Published private(set) var unlocks: MascotUnlocks = .lockedUntilLoaded

    /// False where the system cannot change an icon: the row is not drawn.
    var available: Bool { UIApplication.shared.supportsAlternateIcons }
    var choices: [AppIconChoice] { AppIconChoice.offered(unlocks, current: current) }
    var isDefault: Bool { current == AppIconChoice.all[0].id }

    func load(_ session: Session) async {
        if session.isDemo {
            unlocks = .demo
        } else if !session.surfaceGate.allows(.characterExtras) {
            unlocks = .nothingLocked
        } else if session.surfaceGate.allows(.achievements), let client = session.profileClient,
                  let earned = try? await client.mascotUnlocks() {
            unlocks = earned
        }
    }

    func choose(_ choice: AppIconChoice) async {
        guard busy == nil, choice.id != current else { return }
        Haptics.selection()
        busy = choice.id
        error = nil
        do {
            try await UIApplication.shared.setAlternateIconName(choice.iconName)
            current = choice.id
            if choice.iconName != nil { AchievementStore.shared.report(.appIconChanged) }
        } catch {
            self.error = error.localizedDescription
        }
        busy = nil
    }

    func reset() async { await choose(AppIconChoice.all[0]) }
}

/// The tiles, the reset button and what went wrong, under the row.
struct AppIconGrid: View {
    @ObservedObject var model: AppIconModel
    let ink: Color
    let secondaryInk: Color
    let selectedFill: Color
    let accent: Color

    private static let side: CGFloat = 64
    /// The corner iOS masks a Home Screen icon with, as a share of its side.
    private static let corner = side * 0.2237

    var body: some View {
        VStack(alignment: .trailing, spacing: 10) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 78), spacing: 8, alignment: .top)], spacing: 8) {
                ForEach(model.choices) { choice in tile(choice) }
            }
            Button("Reset") { Task { await model.reset() } }
                .buttonStyle(.plain)
                .font(Theme.Font.label)
                .foregroundStyle(ink)
                .padding(.horizontal, 13)
                .frame(minHeight: 32)
                .background(selectedFill, in: Capsule())
                .contentShape(Capsule())
                .opacity(model.isDefault || model.busy != nil ? 0.4 : 1)
                .disabled(model.isDefault || model.busy != nil)
                .accessibilityIdentifier("appIcon.reset")
            if let error = model.error {
                Text(verbatim: error)
                    .font(Theme.Font.label)
                    .foregroundStyle(Theme.destructive)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("appIcon.grid")
    }

    private func tile(_ choice: AppIconChoice) -> some View {
        let selected = model.current == choice.id
        return Button {
            Task { await model.choose(choice) }
        } label: {
            VStack(spacing: 5) {
                Image(choice.previewName)
                    .resizable()
                    .interpolation(.high)
                    .frame(width: Self.side, height: Self.side)
                    .clipShape(RoundedRectangle(cornerRadius: Self.corner, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Self.corner, style: .continuous).strokeBorder(Theme.hairline))
                    .overlay { if model.busy == choice.id { ProgressView() } }
                Text(LocalizedStringKey(choice.nameKey), tableName: "AppIcons")
                    .font(Theme.Font.label)
                    .foregroundStyle(selected ? ink : secondaryInk)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity)
            .background(selected ? selectedFill : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay {
                if selected {
                    RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(accent)
                }
            }
            .overlay(alignment: .topTrailing) {
                if selected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(accent)
                        .padding(3)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.busy != nil)
        .accessibilityLabel(Text(LocalizedStringKey(choice.nameKey), tableName: "AppIcons"))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("appIcon.tile.\(choice.id)")
    }
}

/// The iPhone's card: the row, then the tiles once opened.
struct AppIconSettingsCard: View {
    @Environment(\.themePalette) var themePalette
    @EnvironmentObject private var session: Session
    @StateObject private var model = AppIconModel()
    @State private var open = false

    var body: some View {
        if model.available {
            SettingsCard {
                SettingsRow(
                    title: "App icon",
                    accessory: .value(AppStrings.localized(open ? "Hide" : "Choose")),
                    identifier: "settings.appIcon"
                ) {
                    withAnimation(.easeOut(duration: 0.2)) { open.toggle() }
                }
                if open {
                    CardHairline(leadingInset: SettingsMetrics.rowInset)
                    AppIconGrid(model: model, ink: Theme.textPrimary, secondaryInk: Theme.textSecondary,
                                selectedFill: Theme.textPrimary.opacity(0.08), accent: Theme.accentText)
                        .padding(12)
                }
            }
            .padding(.top, SettingsMetrics.cardGap)
            .task(id: session.connection?.id) { await model.load(session) }
        }
    }
}

/// The iPad's row, as the desktop's described row with its Choose pill.
struct DesktopAppIconRow: View {
    @Environment(\.desktopTheme) private var theme
    @EnvironmentObject private var session: Session
    @StateObject private var model = AppIconModel()
    @State private var open = false

    var body: some View {
        if model.available {
            DesktopDescribedRow(Text("App icon"), identifier: "appIcon") {
                Button {
                    withAnimation(.easeOut(duration: 0.2)) { open.toggle() }
                } label: {
                    Text(open ? LocalizedStringKey("Hide") : LocalizedStringKey("Choose"))
                }
                .buttonStyle(DesktopPillButtonStyle())
                .accessibilityIdentifier("settings.appIcon")
            } below: {
                if open {
                    AppIconGrid(model: model, ink: theme.ink, secondaryInk: theme.inkSecondary,
                                selectedFill: theme.selected, accent: theme.ink)
                        .padding(.top, 10)
                }
            }
            .task(id: session.connection?.id) { await model.load(session) }
        }
    }
}
