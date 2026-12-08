import CompanionCore
import SwiftUI

/// The deck is the home when a card is available. The kept bot's hub is
/// reachable from the same place on every page.
struct WatchDisplayStack: View {
    let pages: [WatchDisplayPage]
    @State private var selection: WatchDisplayPage.ID?

    private var visibleSelection: Binding<WatchDisplayPage.ID?> {
        Binding(
            get: { pages.contains { $0.id == selection } ? selection : pages.first?.id },
            set: { selection = $0 }
        )
    }

    var body: some View {
        Group {
            if pages.isEmpty {
                VStack(spacing: 0) {
                    header(for: nil)
                    Text("All quiet")
                        .font(WatchCardTokens.body)
                        .foregroundStyle(WatchCardTokens.inkMuted)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else if pages.count == 1, let first = pages.first {
                page(first)
            } else {
                TabView(selection: visibleSelection) {
                    ForEach(pages) { entry in
                        page(entry)
                            .padding(.bottom, WatchCardTokens.inset)
                            .tag(Optional(entry.id))
                    }
                }
                .tabViewStyle(.page)
            }
        }
        .foregroundStyle(WatchCardTokens.ink)
        .background(WatchCardTokens.canvas.ignoresSafeArea())
    }

    private func header(for bot: Bot?) -> some View {
        HStack(spacing: WatchCardTokens.smallSpace) {
            if let bot {
                Label {
                    Text(verbatim: bot.name)
                        .foregroundStyle(WatchCardTokens.inkMuted)
                        .lineLimit(1)
                } icon: {
                    Image(systemName: "circle.fill")
                        .font(WatchCardTokens.indicator)
                        .foregroundStyle(Color(WatchCardTokens.palette(for: bot).accent))
                        .accessibilityHidden(true)
                }
                .font(WatchCardTokens.caption)
                .fontDesign(.rounded)
            }

            Spacer(minLength: 0)

            NavigationLink(value: WatchDestination.hub) {
                Image(systemName: "square.grid.2x2")
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Bot hub")
        }
        .padding(.leading, WatchCardTokens.inset)
        .padding(.trailing, WatchCardTokens.smallSpace)
    }

    private func page(_ entry: WatchDisplayPage) -> some View {
        VStack(spacing: 0) {
            header(for: entry.bot)
            GeometryReader { geometry in
                switch entry.card.template {
                case .hero:
                    WatchHeroCard(page: entry, minimumHeight: geometry.size.height)
                case .unknown:
                    refused(entry, minimumHeight: geometry.size.height)
                }
            }
        }
    }

    /// A template this version does not draw. The title stays; no invented body.
    private func refused(_ entry: WatchDisplayPage, minimumHeight: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: WatchCardTokens.smallSpace) {
            if let subtitle = entry.card.subtitle {
                Text(verbatim: subtitle)
                    .font(WatchCardTokens.body)
                    .foregroundStyle(WatchCardTokens.inkMuted)
                    .lineLimit(2)
            }
            // The hero card's treatment: a long title scales and truncates
            // inside the fixed height instead of spilling past the screen.
            Text(verbatim: entry.card.title)
                .font(WatchCardTokens.title)
                .lineSpacing(-6)
                .minimumScaleFactor(0.45)
                .lineLimit(3)
                .accessibilityAddTraits(.isHeader)
            if let footnote = entry.card.footnote {
                Text(verbatim: footnote)
                    .font(WatchCardTokens.caption)
                    .foregroundStyle(WatchCardTokens.inkMuted)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
        }
        .fontDesign(.rounded)
        .padding(.horizontal, WatchCardTokens.inset)
        .padding(.bottom, WatchCardTokens.smallSpace)
        .frame(maxWidth: .infinity, minHeight: minimumHeight, alignment: .topLeading)
    }
}
