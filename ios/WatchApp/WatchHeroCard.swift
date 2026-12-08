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
                    .font(WatchCardTokens.caption)
                    .foregroundStyle(WatchCardTokens.receivedMuted)
            }
            Text(verbatim: card.title)
                .font(WatchCardTokens.title)
                .foregroundStyle(WatchCardTokens.receivedInk)
                .lineSpacing(-8)
                .minimumScaleFactor(0.45)
                .lineLimit(3)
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
                        .padding(.vertical, 6)
                        .background(Color(palette.accent), in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .fontDesign(.rounded)
        .padding(WatchCardTokens.space)
        .frame(maxWidth: .infinity, maxHeight: minimumHeight, alignment: .topLeading)
        .background(WatchCardTokens.received, in: RoundedRectangle(cornerRadius: WatchCardTokens.radius, style: .continuous))
        .padding(.horizontal, WatchCardTokens.smallSpace)
        .padding(.bottom, WatchCardTokens.smallSpace)
        .frame(maxHeight: minimumHeight, alignment: .top)
    }

    private func destination(for intent: WatchDisplayCard.Action.Intent) -> WatchDestination {
        switch intent {
        case .openChat:
            .chat(page.bot.id, threadId: nil)
        }
    }
}
