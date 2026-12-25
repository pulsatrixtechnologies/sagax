// A record reference on a card (M-20261210-001, D-20261210-001). A card's
// fields are plain words (an app released before reads them as they are);
// the linked copy of some of them rides beside, in `card.recordTexts`. A card
// view hands its copies to what it draws (`.cardRecordTexts(card)`), and
// `CardRecordText` (an option's label, a fact's value, a note under the
// rows, a title, an approval's heading) and `CardMarkdown` (the bot's prose)
// draw a field from its linked copy, where a record link is the bubble's
// chip and a tap opens the same record sheet, read as the person holding the
// device. A record link whose address does not parse stays its whole text.
//
// A field that shows what is sent or run (a command, an argument, a raw
// payload, the line that quotes them) is never drawn from a copy and never
// loses a character: it is its own `Text` as before, and `CardRecordRefs`
// offers the records it names as chips under it.
import CompanionCore
import SwiftUI

private struct CardRecordTextsKey: EnvironmentKey {
    static let defaultValue: [String] = []
}

extension EnvironmentValues {
    /// The linked copies of the card being drawn (`OptionCard.recordTexts`).
    var cardRecordTexts: [String] {
        get { self[CardRecordTextsKey.self] }
        set { self[CardRecordTextsKey.self] = newValue }
    }
}

extension View {
    /// The card's linked copies for every field drawn under this view.
    func cardRecordTexts(_ card: OptionCard?) -> some View {
        environment(\.cardRecordTexts, card?.recordTexts ?? [])
    }
}

/// The record sheet a chip on a card opens.
private struct CardRecordSheet: ViewModifier {
    @Binding var sheet: RecordSheetItem?
    @EnvironmentObject private var session: Session
    @Environment(\.recordAsk) private var recordAsk

    func body(content: Content) -> some View {
        content.themedSheet(item: $sheet) { item in
            RecordCardSheet(start: item)
                .environmentObject(session)
                .environment(\.recordAsk, recordAsk)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }
}

struct CardRecordText: View {
    let text: String
    @Environment(\.cardRecordTexts) private var copies
    @State private var sheet: RecordSheetItem?

    var body: some View {
        let shown = RecordLinks.linkedCopy(of: text, in: copies)
        if RecordLinks.holdsLink(shown) {
            Text(Self.attributed(shown))
                .environment(\.openURL, OpenURLAction { url in
                    guard let ref = RecordLinks.parse(url) else { return .discarded }
                    sheet = RecordSheetItem(ref: ref, label: RecordLinks.label(of: url.absoluteString, in: shown))
                    return .handled
                })
                .modifier(CardRecordSheet(sheet: $sheet))
        } else {
            Text(verbatim: text)
        }
    }

    /// The words with each record as the bubble's chip (MarkdownText
    /// `styleRecordChips`): the accent over the quiet field tint, no underline.
    static func attributed(_ text: String) -> AttributedString {
        var out = AttributedString()
        for part in RecordLinks.parts(of: text) {
            switch part {
            case .text(let words):
                out.append(AttributedString(words))
            case .record(let label, let ref):
                var chip = AttributedString(label)
                chip.link = URL(string: RecordLinks.link(ref))
                chip.foregroundColor = Theme.blue
                chip.backgroundColor = Theme.inset
                out.append(chip)
            }
        }
        return out
    }
}

/// The records a field that shows what is sent or run names, as chips under
/// its words (never in place of one): each record link written in it whose
/// address parses, and the records the card's linked copies give its words.
/// Nothing when it names none. Each chip is its own button: it opens the
/// record sheet and takes the hardware keyboard's focus on iPad.
struct CardRecordRefs: View {
    let text: String?
    @Environment(\.cardRecordTexts) private var copies
    @State private var sheet: RecordSheetItem?

    var body: some View {
        let refs = RecordLinks.literalRefs(in: text, copies: copies)
        if !refs.isEmpty {
            HStack(spacing: 6) {
                ForEach(refs, id: \.self) { item in
                    Button {
                        sheet = RecordSheetItem(ref: item.ref, label: item.label)
                    } label: {
                        Text(verbatim: item.label)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Theme.blue)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Theme.inset, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("card-record-ref")
                }
            }
            .modifier(CardRecordSheet(sheet: $sheet))
        }
    }
}
