// A card's plain words with their record references (M-20261210-001,
// D-20261210-001): an option's label, a fact's value, a note under the rows,
// an approval's line. These fields are drawn as plain text, never as Markdown
// (CardMarkdown draws the fields that are a bot's prose), so the one thing
// read in them is a record link: it is the bubble's chip and a tap opens the
// same record sheet, read as the person holding the device. Every other
// character stays as written. Words without a record link are the same plain
// `Text` as before.
import CompanionCore
import SwiftUI

struct CardRecordText: View {
    let text: String
    @EnvironmentObject private var session: Session
    @Environment(\.recordAsk) private var recordAsk
    @State private var sheet: RecordSheetItem?

    var body: some View {
        if RecordLinks.holdsLink(text) {
            Text(Self.attributed(text))
                .environment(\.openURL, OpenURLAction { url in
                    guard let ref = RecordLinks.parse(url) else { return .discarded }
                    sheet = RecordSheetItem(ref: ref, label: RecordLinks.label(of: url.absoluteString, in: text))
                    return .handled
                })
                .sheet(item: $sheet) { item in
                    RecordCardSheet(start: item)
                        .environmentObject(session)
                        .environment(\.recordAsk, recordAsk)
                        .presentationDetents([.medium, .large])
                        .presentationDragIndicator(.visible)
                }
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
