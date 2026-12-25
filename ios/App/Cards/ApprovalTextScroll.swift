import CompanionCore
import SwiftUI

/// What runs, on a block no taller than `maxHeight`. A text that does not fit
/// scrolls, and a line under it says that it goes on until its end is in
/// view: a tap on that line brings the next part.
struct ApprovalTextScroll<Content: View>: View {
    let maxHeight: CGFloat
    let ink: Color
    @ViewBuilder let content: Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The whole text, in the scroll view's own space: its top goes negative
    /// as it scrolls.
    @State private var text = CGRect.zero
    @State private var shown: CGFloat = 0

    private static var footer: CGFloat { 26 }
    private static var space: String { "approval-text" }

    var body: some View {
        // the line takes its room from the block, and keeps it once the end is
        // in view: the buttons under the block never move
        let long = text.height > maxHeight + 0.5
        let goesOn = long && ApprovalContent.goesOn(height: text.height, shown: shown, scrolled: -text.minY)
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: 0) {
                ScrollView(.vertical) {
                    content
                        .accessibilityHint(goesOn ? Text("Text continues below") : Text(verbatim: ""))
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named("approval-text")) } action: { text = $0 }
                        .id(Self.space)
                }
                .coordinateSpace(name: Self.space)
                .frame(maxHeight: long ? maxHeight - Self.footer : maxHeight)
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { shown = $0 }
                if long {
                    Button {
                        let next = ApprovalContent.nextPart(height: text.height, shown: shown, scrolled: -text.minY)
                        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                            proxy.scrollTo(Self.space, anchor: UnitPoint(x: 0, y: next))
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold))
                            Text("Text continues below").font(.system(size: 12, weight: .medium))
                            Spacer(minLength: 0)
                        }
                        .foregroundStyle(ink)
                        .lineLimit(1)
                        .frame(height: Self.footer, alignment: .bottom)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .opacity(goesOn ? 1 : 0)
                    .disabled(!goesOn)
                    .accessibilityHidden(!goesOn)
                    .accessibilityIdentifier("approval-text-continues")
                }
            }
        }
    }
}
