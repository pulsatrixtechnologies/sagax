// The pieces of Duet's Pages place: a row and a tile with a picture of the
// work itself, the card and the sheet that ask for something new, the
// templates, and the readers an item opens in.
import CompanionCore
import PDFKit
import SwiftUI
import UIKit
import WebKit

extension DuetPageKind {
    /// One of them, on its row.
    var word: LocalizedStringKey {
        switch self {
        case .page: "Web page"
        case .document: "Document"
        case .image: "Image"
        case .media: "Recording"
        case .code: "Code"
        case .file: "File"
        }
    }

    /// All of them, in the types menu.
    var plural: LocalizedStringKey {
        switch self {
        case .page: "Web pages"
        case .document: "Documents"
        case .image: "Images"
        case .media: "Recordings"
        case .code: "Code"
        case .file: "Files"
        }
    }

    var symbol: String {
        switch self {
        case .page: "globe"
        case .document: "doc.text"
        case .image: "photo"
        case .media: "waveform"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .file: "doc"
        }
    }
}

// MARK: - Row and tile

struct DuetPageItem<Actions: View>: View {
    @Environment(\.themePalette) private var palette
    let entry: LibraryEntry
    /// In the grid: the picture over the words.
    let tile: Bool
    let thumbs: Bool
    let more: Bool
    let zoom: Namespace.ID
    let open: () -> Void
    @ViewBuilder var actions: () -> Actions

    private var name: String { ThreadFilesView.name(entry) }

    var body: some View {
        if tile {
            opener {
                VStack(alignment: .leading, spacing: 9) {
                    if thumbs { picture(height: 94) }
                    words.padding(.trailing, more ? 30 : 0)
                }
            }
            .overlay(alignment: .bottomTrailing) { if more { menu } }
        } else {
            HStack(spacing: 0) {
                opener {
                    HStack(spacing: 12) {
                        if thumbs { picture(height: 51).frame(width: 96) }
                        words
                    }
                    .frame(minHeight: 51)
                }
                if more { menu }
            }
        }
    }

    private func opener<Label: View>(@ViewBuilder _ label: () -> Label) -> some View {
        Button(action: open) {
            label().frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(DuetPress())
        .contextMenu { actions() }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("duet-page.\(entry.id)")
    }

    private func picture(height: CGFloat) -> some View {
        DuetPagePicture(entry: entry)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(palette.hairline.color.opacity(0.6), lineWidth: 0.6) }
            .modifier(CardZoomSource(sourceID: entry.id, namespace: zoom))
            .accessibilityHidden(true)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 5) {
                Text(verbatim: name)
                    .font(palette.duetFont(14.5, .medium))
                    .foregroundStyle(palette.textPrimary.color)
                    .lineLimit(1)
                if entry.pinned { Image(systemName: "pin.fill").font(.system(size: 9)).foregroundStyle(palette.textSecondary.color) }
                if entry.needsAttention { Circle().fill(palette.warning.color).frame(width: 7, height: 7) }
            }
            (Text(DuetPageKind.of(entry).word) + Text(verbatim: " · \(DuetWords.ago(entry.at))"))
                .font(palette.duetFont(12.5))
                .foregroundStyle(palette.textSecondary.color)
                .lineLimit(1)
        }
    }

    private var menu: some View {
        Menu { actions() } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(palette.textSecondary.color)
                .frame(width: 34, height: 44, alignment: .trailing)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Text("More"))
        .accessibilityIdentifier("duet-page-more.\(entry.id)")
    }
}

// MARK: - Pictures

/// Pictures already drawn: scrolling back asks nothing again.
@MainActor
enum DuetPictures {
    static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 160
        return cache
    }()

    /// A page changes in place: its picture goes by when it last did.
    static func key(_ entry: LibraryEntry) -> NSString { "\(entry.id)@\(entry.at)" as NSString }
}

/// What an item looks like: the image, the first page, the first lines, or
/// the page as it is drawn. Always on white paper, in both appearances.
struct DuetPagePicture: View {
    @EnvironmentObject private var session: Session
    let entry: LibraryEntry
    @State private var image: UIImage?
    @State private var lines: [String]?
    @State private var source: PageWebSource?
    @State private var relay = PageCapRelay()

    /// Larger files keep their symbol: a list never downloads them.
    private static let textLimit = 200_000, pdfLimit = 6_000_000
    /// The width a page is laid out at before it is reduced.
    private static let pageWidth: CGFloat = 480

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .topLeading) {
                Color.white
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                        .frame(width: geometry.size.width, height: geometry.size.height, alignment: .top)
                        .transition(.opacity)
                } else if let source {
                    let scale = geometry.size.width / Self.pageWidth
                    PageWebView(source: source, apiBase: session.pageApiBase, interactive: false, relay: relay, onPreviewStart: { settle() })
                        .frame(width: Self.pageWidth, height: geometry.size.height / max(scale, 0.01))
                        .scaleEffect(scale, anchor: .topLeading)
                        .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
                        .allowsHitTesting(false)
                } else if let lines {
                    paper(lines, width: geometry.size.width)
                } else {
                    Image(systemName: DuetPageKind.of(entry).symbol)
                        .font(.system(size: 17, weight: .light))
                        .foregroundStyle(Color(hex: 0x8C8B85))
                        .frame(width: geometry.size.width, height: geometry.size.height)
                }
            }
            .clipped()
        }
        .task(id: DuetPictures.key(entry)) { await load() }
    }

    private func paper(_ lines: [String], width: CGFloat) -> some View {
        let unit = width / 96
        return VStack(alignment: .leading, spacing: 1.6 * unit) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                let heading = index == 0 || line.hasPrefix("#")
                Text(verbatim: line.trimmingCharacters(in: CharacterSet(charactersIn: "#*->` ")))
                    .font(DuetFont.font((heading ? 6.5 : 4.5) * unit, heading ? .semibold : .regular))
                    .foregroundStyle(Color(hex: heading ? 0x1A1A19 : 0x5E5D59))
                    .lineLimit(1)
            }
        }
        .padding(6 * unit)
    }

    private func load() async {
        let key = DuetPictures.key(entry)
        if let kept = DuetPictures.cache.object(forKey: key) { image = kept; return }
        switch entry {
        case let .page(page): await draw(page)
        case let .file(file): await read(file, key: key)
        case .artifact: break
        }
    }

    private func read(_ file: ThreadFile, key: NSString) async {
        guard file.available, let owner = file.threadId, let client = session.profileClient else { return }
        let size = file.size ?? .max
        if ThreadFileRules.kind(of: file) == .image {
            guard let data = try? await client.threadFileData(threadId: owner, fileId: file.id, preview: true),
                  let drawn = await ImageDecoding.prepared(data) else { return }
            keep(drawn, key)
        } else if ThreadFileRules.canEditCopy(file), size <= Self.textLimit {
            guard let data = try? await client.threadFileData(threadId: owner, fileId: file.id, preview: false),
                  let text = String(data: data, encoding: .utf8) else { return }
            lines = Array(text.split(whereSeparator: \.isNewline).lazy.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(9))
        } else if file.name.lowercased().hasSuffix(".pdf"), size <= Self.pdfLimit {
            guard let data = try? await client.threadFileData(threadId: owner, fileId: file.id, preview: false) else { return }
            let drawn = await Task.detached(priority: .utility) { () -> UIImage? in
                PDFDocument(data: data)?.page(at: 0)?.thumbnail(of: CGSize(width: 540, height: 700), for: .cropBox)
            }.value
            if let drawn { keep(drawn, key) }
        }
    }

    private func draw(_ page: PublishedPageSummary) async {
        guard let version = PageViewRules.versionToShow(page: page, asked: nil), let client = session.profileClient,
              let preview = try? await client.pageVersionPreview(id: page.id, version: version), !Task.isCancelled else { return }
        source = session.pageWebSource(pageId: page.id, previewPath: preview.previewPath, theme: .light, y: 0)
    }

    /// Once the page is drawn, its picture takes its place: a list of pages
    /// never keeps a web view per row.
    private func settle() {
        let key = DuetPictures.key(entry)
        Task {
            try? await Task.sleep(nanoseconds: 1_400_000_000)
            guard let view = relay.webView else { return }
            view.takeSnapshot(with: nil) { drawn, _ in
                guard let drawn else { return }
                keep(drawn, key)
                source = nil
            }
        }
    }

    private func keep(_ drawn: UIImage, _ key: NSString) {
        DuetPictures.cache.setObject(drawn, forKey: key)
        withAnimation(.easeOut(duration: 0.18)) { image = drawn }
    }
}

/// A sheet of paper in lines.
struct DuetPageArt: View {
    @Environment(\.themePalette) private var palette
    var clay = false

    var body: some View {
        let ink = clay ? palette.unreadDot.color : palette.textPrimary.color
        VStack(alignment: .leading, spacing: 0) {
            line(26)
            line(18).padding(.top, 3.5)
            line(35).padding(.top, 6.5)
            line(29).padding(.top, 3)
            Capsule().strokeBorder(lineWidth: 1).frame(width: 15, height: 6).padding(.top, 4)
            RoundedRectangle(cornerRadius: 2, style: .continuous).strokeBorder(lineWidth: 1).frame(width: 35, height: 14).padding(.top, 4)
        }
        .foregroundStyle(ink)
        .frame(width: 46, height: 62)
        .overlay { RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(ink, lineWidth: 1.1) }
        .accessibilityHidden(true)
    }

    private func line(_ width: CGFloat) -> some View { Capsule().frame(width: width, height: 1.1) }
}

// MARK: - Asking for something new

struct DuetPageRequest: Identifiable {
    let id = UUID()
    var kind: DuetPageKind
    var words = ""
}

/// The kinds a person asks for, and the sentence each one sends.
enum DuetPageAsk {
    static let kinds: [DuetPageKind] = [.page, .document, .image]

    static func message(_ kind: DuetPageKind, _ words: String) -> String {
        switch kind {
        case .document: String(localized: "Write a document and deliver it here: \(words)")
        case .image: String(localized: "Make an image and deliver it here: \(words)")
        default: String(localized: "Make a web page and deliver it here: \(words)")
        }
    }

    @MainActor
    static func send(_ kind: DuetPageKind, _ words: String, to chat: Chat, _ session: Session) async -> Bool {
        await session.send(text: message(kind, words.trimmingCharacters(in: .whitespacesAndNewlines)), attachments: [], to: chat, options: SendOptions(typed: true))
    }
}

/// The card on top: the person writes in it and sends from it. It goes to the
/// conversation as their own message.
struct DuetCreateCard: View {
    @Environment(\.themePalette) private var palette
    @EnvironmentObject private var session: Session
    let chat: Chat
    /// True while the person writes here.
    @Binding var writing: Bool
    let sent: () -> Void
    let close: () -> Void
    @State private var kind = DuetPageKind.page
    @State private var words = ""
    @State private var sending = false
    @FocusState private var focused: Bool

    private var ready: Bool { !sending && !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        let clay = palette.unreadDot.color
        let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)
        VStack(spacing: 10) {
            DuetPageArt(clay: true)
            HStack(alignment: .bottom, spacing: 4) {
                kinds(clay)
                TextField(text: $words, axis: .vertical) {
                    Text("A booking page for my shop").foregroundColor(palette.placeholder.color)
                }
                .font(palette.duetFont(14))
                .foregroundStyle(palette.textPrimary.color)
                .tint(clay)
                .lineLimit(1...5)
                .focused($focused)
                .padding(.vertical, 8)
                .frame(minHeight: 36)
                .accessibilityLabel(Text("What should it show?"))
                .accessibilityIdentifier("duet-pages-words")
                Button(action: send) {
                    ZStack {
                        if sending { ProgressView().controlSize(.small).tint(Color.white) } else { Image(systemName: "arrow.up").font(.system(size: 12, weight: .bold)) }
                    }
                    .foregroundStyle(Color.white)
                    .frame(width: 24, height: 24)
                    .background(clay.opacity(ready || sending || !writing ? 1 : 0.4), in: Circle())
                    .frame(width: 36, height: 36)
                    .contentShape(Rectangle())
                }
                .buttonStyle(DuetPress())
                .disabled(!ready)
                .accessibilityLabel(Text("Send"))
                .accessibilityIdentifier("duet-pages-send")
            }
            .padding(.leading, 5)
            .background(palette.bg.color.opacity(0.75), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(writing ? clay.opacity(0.55) : palette.hairline.color, lineWidth: 0.6) }
        }
        .padding(.horizontal, 14)
        .padding(.top, 14)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity)
        .background {
            shape.fill(clay.opacity(palette.isDark ? 0.15 : 0.10))
                .overlay { shape.strokeBorder(clay.opacity(0.22), lineWidth: 0.7) }
                .contentShape(shape)
                .onTapGesture { focused = true }
        }
        .onValueChange(of: focused) { on in withAnimation(.easeOut(duration: 0.18)) { writing = on } }
        .onDisappear { writing = false }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-pages-create")
        .overlay(alignment: .topTrailing) {
            Button {
                Haptics.selection()
                close()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(palette.textSecondary.color)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(DuetPress())
            .accessibilityLabel(Text("Hide this card"))
            .accessibilityIdentifier("duet-pages-create-close")
        }
    }

    /// The kind it asks for, in a pill at the head of the field.
    private func kinds(_ clay: Color) -> some View {
        Menu {
            Picker("Types", selection: $kind) {
                ForEach(DuetPageAsk.kinds, id: \.self) { Label($0.word, systemImage: $0.symbol).tag($0) }
            }
        } label: {
            HStack(spacing: 5) {
                Image(systemName: kind.symbol).font(.system(size: 12))
                Text(kind.word).font(palette.duetFont(13, .semibold)).lineLimit(1)
            }
            .foregroundStyle(clay)
            .padding(.horizontal, 8)
            .frame(minHeight: 24)
            .background(clay.opacity(0.18), in: Capsule())
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .fixedSize()
        .accessibilityIdentifier("duet-pages-kind")
    }

    private func send() {
        sending = true
        Task {
            let went = await DuetPageAsk.send(kind, words, to: chat, session)
            sending = false
            // a refusal is said by the app, and the words stay here
            guard went else { return }
            words = ""
            focused = false
            sent()
        }
    }
}

struct DuetTemplate: Identifiable {
    let id: String
    let title: LocalizedStringKey
    let words: LocalizedStringKey
    let ask: String

    static var all: [DuetTemplate] {
        [
            DuetTemplate(id: "today", title: "Today's list", words: "What is left to do, up to date each morning",
                         ask: String(localized: "My list for today, with what is left to do, brought up to date every morning")),
            DuetTemplate(id: "mail", title: "Mail to answer", words: "Who waits for a reply, the most urgent first",
                         ask: String(localized: "The mail that waits for my reply, the most urgent first")),
            DuetTemplate(id: "slots", title: "Free times", words: "My openings this week, ready to offer",
                         ask: String(localized: "My free times this week, ready to offer to someone")),
            DuetTemplate(id: "project", title: "Project status", words: "What moved, what is stuck and what comes next",
                         ask: String(localized: "The status of a project: what moved, what is stuck and what comes next")),
        ]
    }
}

struct DuetTemplateCard: View {
    @Environment(\.themePalette) private var palette
    let template: DuetTemplate

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Image(systemName: "lightbulb")
                Spacer()
                Image(systemName: "plus")
            }
            .font(.system(size: 15, weight: .light))
            .foregroundStyle(palette.textTertiary.color)
            .padding(.horizontal, 3)
            .padding(.bottom, 12)
            Text(template.title).font(palette.duetFont(13.5, .semibold)).foregroundStyle(palette.textPrimary.color).lineLimit(1)
            Text(template.words)
                .font(palette.duetFont(12.5))
                .foregroundStyle(palette.textSecondary.color)
                .lineLimit(3)
                .multilineTextAlignment(.leading)
                .padding(.top, 2)
            Spacer(minLength: 0)
        }
        .padding(12)
        .frame(width: 164, alignment: .leading)
        .frame(minHeight: 112)
        .background(palette.attentionSurface.color, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(palette.attentionBorder.color, lineWidth: 0.7) }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// What to make, in the person's words. It goes to the conversation as their
/// own message.
struct DuetPageRequestSheet: View {
    @Environment(\.themePalette) private var palette
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var session: Session
    let chat: Chat
    let sent: () -> Void
    @State private var kind: DuetPageKind
    @State private var words: String
    @State private var sending = false
    @FocusState private var focused: Bool

    init(chat: Chat, request: DuetPageRequest, sent: @escaping () -> Void) {
        self.chat = chat
        self.sent = sent
        _kind = State(initialValue: request.kind)
        _words = State(initialValue: request.words)
    }

    private var ready: Bool { !sending && !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ZStack {
                Text("Ask \(chat.name)").font(palette.duetFont(17, .semibold)).foregroundStyle(palette.textPrimary.color)
                    .lineLimit(1).padding(.horizontal, 52)
                    .accessibilityAddTraits(.isHeader)
                HStack {
                    DuetRoundButton(symbol: "xmark", label: "Close", identifier: "duet-request-close") { dismiss() }
                    Spacer()
                }
            }
            HStack(spacing: 8) {
                ForEach(DuetPageAsk.kinds, id: \.self) { item in
                    Button {
                        Haptics.selection()
                        withAnimation(.snappy(duration: 0.2)) { kind = item }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: item.symbol).font(.system(size: 13))
                            Text(item.word).font(palette.duetFont(14, .semibold)).lineLimit(1).minimumScaleFactor(0.8)
                        }
                        .foregroundStyle((item == kind ? palette.primaryInk : palette.textPrimary).color)
                        .padding(.horizontal, 13)
                        .frame(minHeight: 38)
                        .background { if item == kind { Capsule().fill(palette.primaryFill.color) } }
                        .overlay { if item != kind { Capsule().strokeBorder(palette.hairline.color, lineWidth: 1) } }
                        .contentShape(Capsule())
                    }
                    .buttonStyle(DuetPress())
                    .accessibilityAddTraits(item == kind ? .isSelected : [])
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(text: $words, axis: .vertical) { Text("What should it show?").foregroundColor(palette.placeholder.color) }
                    .font(palette.duetFont(16))
                    .foregroundStyle(palette.textPrimary.color)
                    .lineLimit(2...7)
                    .focused($focused)
                    .padding(.vertical, 12)
                    .accessibilityIdentifier("duet-request-words")
                Button { send() } label: {
                    ZStack {
                        if sending { ProgressView().tint(Color.white) } else { Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold)) }
                    }
                    .foregroundStyle(Color.white)
                    .frame(width: 36, height: 36)
                    .background(palette.unreadDot.color.opacity(ready || sending ? 1 : 0.4), in: Circle())
                    .frame(width: 44, height: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(DuetPress())
                .disabled(!ready)
                .accessibilityLabel(Text("Send"))
                .accessibilityIdentifier("duet-request-send")
            }
            .padding(.leading, 16)
            .padding(.trailing, 4)
            .background(palette.inset.color, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            Spacer(minLength: 0)
        }
        .padding(Duet.edge)
        .background(palette.bg.color.ignoresSafeArea())
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .onAppear { focused = true }
    }

    private func send() {
        sending = true
        Task {
            let went = await DuetPageAsk.send(kind, words, to: chat, session)
            sending = false
            // a refusal is said by the app, and the words stay here
            guard went else { return }
            dismiss()
            sent()
        }
    }
}

// MARK: - Readers

enum DuetOpenedPage: Identifiable {
    case page(PublishedPageSummary)
    case file(ThreadFile, String)

    var id: String {
        switch self {
        case let .page(page): LibraryEntry.page(page).id
        case let .file(file, _): LibraryEntry.file(file).id
        }
    }
}

enum DuetFileCopy {
    /// A folder of its own for one reader, or one share: what is written
    /// there is removed with it (`clear`), never left in the temporary files.
    static func folder() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("duet-pages/\(UUID().uuidString)", isDirectory: true)
    }

    /// A private copy to read, share or export.
    static func write(_ data: Data, _ file: ThreadFile, in folder: URL) throws -> URL {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(PageCapRules.fileName(file.name) ?? "file")
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }

    static func clear(_ folder: URL) { try? FileManager.default.removeItem(at: folder) }
}

/// A delivered file: a text in the Markdown editor, whose copy can be
/// exported; anything else in Quick Look.
///
/// The words the person changes are a copy: the delivered file is never
/// written. They are kept above the reader (`drafts`) at each change, so the
/// close button and a pull down both leave them there for the next opening,
/// until the person discards them. What the reader wrote in the temporary
/// files goes when it closes.
struct DuetFileReader: View {
    @Environment(\.themePalette) private var palette
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var session: Session
    let file: ThreadFile
    let threadId: String
    /// The place's model, which keeps the drafts between two openings.
    let drafts: DuetPagesModel
    @State private var text: String?
    /// The file as delivered, once read.
    @State private var original: String?
    @State private var preview: URL?
    @State private var sharing: IdentifiedURL?
    @State private var failure: String?
    @State private var folder = DuetFileCopy.folder()

    private var key: String { LibraryEntry.file(file).id }
    private var edited: Bool { text != nil && original != nil && text != original }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                DuetRoundButton(symbol: "xmark", label: "Close", identifier: "duet-reader-close") { dismiss() }
                Text(verbatim: file.name)
                    .font(palette.duetFont(16, .semibold))
                    .foregroundStyle(palette.textPrimary.color)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: .infinity)
                    .accessibilityAddTraits(.isHeader)
                if edited {
                    // back to the file as delivered: the one way out of a kept draft
                    DuetRoundButton(symbol: "arrow.uturn.backward", label: "Discard changes", identifier: "duet-reader-discard") {
                        withAnimation(.snappy(duration: 0.2)) { text = original }
                    }
                    .transition(.scale(scale: 0.7).combined(with: .opacity))
                }
                DuetRoundButton(symbol: "square.and.arrow.up", label: text == nil ? "Share…" : "Export a copy", identifier: "duet-reader-export") { export() }
                    .disabled(text == nil && preview == nil)
                    .opacity(text == nil && preview == nil ? 0.4 : 1)
            }
            .padding(.horizontal, Duet.edge)
            .padding(.vertical, 8)
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(palette.bg.color.ignoresSafeArea())
        .themedSheet(item: $sharing) { ProfileShareSheet(items: [$0.url]) }
        .task { await load() }
        // every change is kept at once: no way of closing the reader loses it
        .onValueChange(of: text) { words in
            guard let words, let original else { return }
            drafts.drafts[key] = words == original ? nil : words
        }
        .onDisappear { DuetFileCopy.clear(folder) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("duet-reader")
    }

    @ViewBuilder private var content: some View {
        if let failure {
            DuetPlaceNote(title: Text("This file could not be read"), words: Text(verbatim: failure), action: ("Check again", { Task { await load() } }),
                          identifier: "duet-reader-failed") { DuetPageArt() }
                .padding(Duet.edge)
        } else if let text = Binding($text) {
            ScrollView {
                MarkdownEditor(text: text, minHeight: 420, accessibilityLabel: file.name, identifier: "duet-reader-text").padding(Duet.edge)
            }
            .scrollDismissesKeyboard(.interactively)
        } else if let preview {
            ProfileQuickLook(url: preview).ignoresSafeArea(edges: .bottom)
        } else {
            ProgressView().tint(palette.textSecondary.color)
        }
    }

    private func load() async {
        guard text == nil, preview == nil else { return }
        failure = nil
        guard let client = session.profileClient else {
            failure = String(localized: "This computer is offline.")
            return
        }
        do {
            let data = try await client.threadFileData(threadId: threadId, fileId: file.id, preview: false)
            try Task.checkCancellation()
            if ThreadFileRules.canEditCopy(file), let words = String(data: data, encoding: .utf8) {
                original = words
                // the person's own words first, when they changed this text before
                text = drafts.drafts[key] ?? words
            } else {
                preview = try DuetFileCopy.write(data, file, in: folder)
            }
        } catch is CancellationError {
        } catch { failure = error.localizedDescription }
    }

    private func export() {
        if let text {
            do { sharing = IdentifiedURL(url: try DuetFileCopy.write(Data(text.utf8), file, in: folder)) } catch { session.actionError = error.localizedDescription }
        } else if let preview {
            sharing = IdentifiedURL(url: preview)
        }
    }
}

/// What the place opens over itself.
struct DuetPagesSheets: ViewModifier {
    @EnvironmentObject private var session: Session
    let chat: Chat
    @Binding var request: DuetPageRequest?
    @Binding var opened: DuetOpenedPage?
    @Binding var sharingPage: PublishedPageSummary?
    @Binding var sharing: IdentifiedURL?
    let policy: PagesPolicy
    let zoom: Namespace.ID
    /// Keeps what the reader's text was changed to.
    let drafts: DuetPagesModel
    let replace: (PublishedPageSummary) -> Void
    let sent: () -> Void

    func body(content: Content) -> some View {
        content
            .themedSheet(item: $request) { DuetPageRequestSheet(chat: chat, request: $0, sent: sent).environmentObject(session) }
            .themedSheet(item: $sharing) { ProfileShareSheet(items: [$0.url]) }
            .themedSheet(item: $sharingPage) { page in
                if let version = PageViewRules.versionToShow(page: page, asked: nil) {
                    PageShareSheet(page: page, version: version, policy: policy, onChange: replace).environmentObject(session)
                }
            }
            .themedFullScreenCover(item: $opened) { item in
                Group {
                    switch item {
                    case let .page(page): PageFullScreen(pageId: page.id, title: page.title, onChange: replace)
                    case let .file(file, owner): DuetFileReader(file: file, threadId: owner, drafts: drafts)
                    }
                }
                .environmentObject(session)
                .modifier(CardZoomNavigation(sourceID: item.id, namespace: zoom))
            }
    }
}
