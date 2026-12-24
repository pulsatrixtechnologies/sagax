import SwiftUI
import CompanionCore

public struct ActionChipItem: Identifiable {
    /// A stable id, not a fresh UUID per instance: the row is rebuilt from
    /// stored chips on every render, and identity that changes each time
    /// makes SwiftUI re-insert every chip instead of leaving them be.
    public let id: String
    public let title: String
    public let icon: String
    public let prompt: String

    public init(id: String = UUID().uuidString, title: String, icon: String, prompt: String) {
        self.id = id
        self.title = title
        self.icon = icon
        self.prompt = prompt
    }
}

public struct PredictiveActionChipsView: View {
    @Environment(\.themePalette) var themePalette
    public let chips: [ActionChipItem]
    public let accentColor: Color
    public let onSelectChip: (ActionChipItem) -> Void
    /// Space before the first chip and after the last, inside the scroll
    /// view: the phone composer passes its side margin, so the row scrolls
    /// to the screen edge yet starts on the bar's edge and ends with the
    /// last chip whole.
    public var edgeInset: CGFloat = 14

    
    public static var defaultChips: [ActionChipItem] {
        QuickReply.defaults.map(\.localized).map {
            ActionChipItem(id: $0.id, title: $0.title, icon: $0.icon, prompt: $0.prompt)
        }
    }
    
    public init(
        chips: [ActionChipItem] = PredictiveActionChipsView.defaultChips,
        accentColor: Color = .purple,
        edgeInset: CGFloat = 14,
        onSelectChip: @escaping (ActionChipItem) -> Void
    ) {
        self.chips = chips
        self.accentColor = accentColor
        self.edgeInset = edgeInset
        self.onSelectChip = onSelectChip
    }
    
    public var body: some View {
        
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(chips) { chip in
                    Button {
                        onSelectChip(chip)
                        Haptics.selection()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: chip.icon)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundColor(accentColor)
                            
                            Text(chip.title)
                                .font(.caption2.weight(.semibold))
                                .foregroundColor(Theme.textPrimary)
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4.5)
                        .background(Theme.cardRaised)
                        .clipShape(Capsule())
                        .overlay(
                            Capsule()
                                .stroke(Theme.hairline, lineWidth: 0.5)
                        )
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("composer-chip.\(chip.id)")
                }
            }
            .padding(.horizontal, edgeInset)
            .padding(.vertical, 3)
        }
        .accessibilityIdentifier("composer-chips")
    }
}
