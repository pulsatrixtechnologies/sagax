// A card's words, drawn with the chat bubble's `MarkdownText` (#5043):
// emphasis, lists and a record link as the record chip. The source is shown
// whole. A tap on the chip opens that record's sheet, the same card the
// bubble opens. Other links stay ordinary links.
import CompanionCore
import SwiftUI

struct CardMarkdown: View {
    let source: String
    /// M-20261210-001: read-only words (a needs-you item): nothing in them
    /// runs or loads, a record chip still opens its sheet.
    var inert = false
    @EnvironmentObject private var session: Session
    @Environment(\.recordAsk) private var recordAsk
    /// M-20261210-001: the card's linked copies (CardRecordText.swift)
    @Environment(\.cardRecordTexts) private var copies
    @State private var sheet: RecordSheetItem?

    var body: some View {
        let shown = RecordLinks.linkedCopy(of: source, in: copies)
        MarkdownText(source: shown, openLink: { (url: URL) in
            guard let ref = RecordLinks.parse(url.absoluteString) else { return .systemAction(url) }
            sheet = RecordSheetItem(ref: ref, label: RecordLinks.label(of: url.absoluteString, in: shown))
            return .handled
        }, inert: inert)
        .fixedSize(horizontal: false, vertical: true)
        .themedSheet(item: $sheet) { item in
            RecordCardSheet(start: item)
                .environmentObject(session)
                .environment(\.recordAsk, recordAsk)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }
}
