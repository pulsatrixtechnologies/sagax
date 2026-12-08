import CompanionCore
import SwiftUI

struct WatchHeroCard: View {
    let page: WatchDisplayPage
    let minimumHeight: CGFloat

    var body: some View {
        let card = page.card
        let palette = WatchCardTokens.palette(for: page.bot)
        VStack(alignment: .leading, spacing: WatchCardTokens.smallSpace) {
            if let subtitle = card.subtitle {
                Text(verbatim: subtitle)
                    .font(WatchCardTokens.body)
                    .foregroundStyle(WatchCardTokens.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Spacer(minLength: 0)

            VStack(alignment: .leading, spacing: WatchCardTokens.compactSpace) {
                Text(verbatim: card.title)
                    .font(WatchCardTokens.title)
                    .foregroundStyle(WatchCardTokens.receivedInk)
                    .accessibilityAddTraits(.isHeader)
                if let footnote = card.footnote {
                    Text(verbatim: footnote)
                        .font(WatchCardTokens.caption)
                        .foregroundStyle(WatchCardTokens.receivedMuted)
                }
                if let action = card.action {
                    NavigationLink(value: destination(for: action.intent)) {
                        Text(verbatim: action.label)
                            .font(WatchCardTokens.caption)
                            .foregroundStyle(Color(palette.accentInk))
                            .padding(.horizontal, WatchCardTokens.space)
                            .padding(.vertical, WatchCardTokens.smallSpace)
                            .background(Color(palette.accent), in: Capsule())
                            .frame(minHeight: WatchCardTokens.controlTarget, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, WatchCardTokens.space)
            .padding(.vertical, WatchCardTokens.smallSpace)
            .background(WatchCardTokens.received, in: RoundedRectangle(cornerRadius: WatchCardTokens.radius))
        }
        .fontDesign(.rounded)
        .padding(.horizontal, WatchCardTokens.inset)
        .padding(.bottom, WatchCardTokens.smallSpace)
        .frame(minHeight: minimumHeight, alignment: .topLeading)
    }

    private func destination(for intent: WatchDisplayCard.Action.Intent) -> WatchDestination {
        switch intent {
        case .openChat:
            .chat(page.bot.id, threadId: nil)
        }
    }
}
