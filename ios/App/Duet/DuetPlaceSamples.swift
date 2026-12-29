// Opens Duet's Pages or Computer place on its own, for the interface tests
// and the screen passes: `-duetPlace pages|computer`, over the demo (`-demo`,
// its real local server) or, with `-duetPlaceState <state>`, over made-up
// rows: list, empty, loading, failed, offline. DEBUG only; a Release build
// adds nothing. Every name here is synthetic.
import CompanionCore
import SwiftUI

extension View {
    func duetPagesComputerPreview() -> some View {
        #if DEBUG && !STACK_MEASURE
        overlay { DuetPagesComputerPreview() }
        #else
        self
        #endif
    }
}

#if DEBUG
enum DuetPlaceSample {
    static func argument(_ name: String) -> String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: name), index + 1 < arguments.count else { return nil }
        return arguments[index + 1]
    }

    private static var french: Bool { Bundle.main.preferredLocalizations.first?.hasPrefix("fr") == true }
    private static func t(_ en: String, _ fr: String) -> String { french ? fr : en }

    /// Read as the server sends one: the app has no other way to make a bot.
    static let bot: Bot? = try? JSONDecoder().decode(Bot.self, from: Data("""
    {"id":"sample-atlas","threadId":"sample-thread","name":"Atlas","title":"","description":"","notifications":true,"color":"purple",
     "unread":false,"modelSelection":{"instanceId":"sample","model":"default"},"createdAt":0}
    """.utf8))

    @MainActor
    static func entries(now: Date = Date()) -> [LibraryEntry] {
        let at = now.timeIntervalSince1970 * 1000, hour = 3_600_000.0
        func page(_ id: String, _ title: String, _ ago: Double, pinned: Bool = false) -> LibraryEntry? {
            let json: [String: Any] = ["id": id, "title": title, "threadId": "sample-thread", "botId": "sample-atlas", "updatedAt": at - ago, "pinned": pinned]
            return (try? JSONSerialization.data(withJSONObject: json))
                .flatMap { try? JSONDecoder().decode(PublishedPageSummary.self, from: $0) }.map(LibraryEntry.page)
        }
        func file(_ id: String, _ name: String, _ ago: Double) -> LibraryEntry {
            .file(ThreadFile(id: id, source: .attachment, name: name, at: at - ago, threadId: "sample-thread"))
        }
        let rows = [
            page("sample-launch", t("Launch plan, second round", "Plan de lancement, 2e ronde"), 2 * hour, pinned: true),
            file("notes", t("Meeting notes.md", "Notes de la rencontre.md"), 5 * hour),
            page("sample-booking", t("Booking page for the shop", "Réservations de la boutique"), 26 * hour),
            file("poster", t("Open day poster.png", "Affiche portes ouvertes.png"), 50 * hour),
            page("sample-score", t("Team scores", "Pointage des équipes"), 98 * hour),
            file("budget", t("Budget, first draft.pdf", "Budget, première version.pdf"), 130 * hour),
            file("export", t("Contacts export.csv", "Export des contacts.csv"), 220 * hour),
            page("sample-menu", t("Winter menu", "Menu d'hiver"), 400 * hour),
        ].compactMap { $0 }
        for (index, row) in rows.enumerated() { DuetPictures.cache.setObject(picture(index, ThreadFilesView.name(row)), forKey: DuetPictures.key(row)) }
        return rows
    }

    /// A small document on white paper, drawn here.
    private static func picture(_ index: Int, _ title: String) -> UIImage {
        let size = CGSize(width: 384, height: 216)
        return UIGraphicsImageRenderer(size: size).image { context in
            let cg = context.cgContext
            UIColor.white.setFill()
            cg.fill(CGRect(origin: .zero, size: size))
            let inks: [UInt32] = [0x2F5BD0, 0x3B3B38, 0x2E7D5B, 0xC4694A, 0x5A4FCF, 0x3B3B38, 0x6B6A66, 0x9A6B2F]
            let ink = UIColor(Color(hex: inks[index % inks.count]))
            if index % 3 == 0 {
                ink.setFill()
                cg.fill(CGRect(x: 0, y: 0, width: size.width, height: 84))
            }
            (title as NSString).draw(in: CGRect(x: 22, y: 24, width: 340, height: 40), withAttributes: [
                .font: UIFont.systemFont(ofSize: 25, weight: .semibold), .foregroundColor: index % 3 == 0 ? UIColor.white : UIColor.black,
            ])
            UIColor(white: 0.78, alpha: 1).setFill()
            for line in 0..<4 { cg.fill(CGRect(x: 22, y: 106 + line * 21, width: [330, 292, 314, 180][line], height: 8)) }
        }
    }

    static func computers(now: Date = Date()) -> [DuetComputer] {
        let day = 86_400_000.0, at = now.timeIntervalSince1970 * 1000
        return [
            DuetComputer(id: "cloud", place: .cloud, state: .ready),
            DuetComputer(id: "desktop:studio", name: t("Studio computer", "Ordinateur du studio"), place: .desktop("studio"), state: .working, workers: ["Forge", "Pixel"], lastSeenAt: at),
            DuetComputer(id: "desktop:kitchen", name: t("Kitchen computer", "Ordinateur de la cuisine"), place: .desktop("kitchen"), state: .ready, lastSeenAt: at, hasScreen: false),
            DuetComputer(id: "desktop:travel", name: t("Travel laptop", "Portable de voyage"), place: .desktop("travel"), state: .paused, lastSeenAt: at - 17 * day),
            DuetComputer(id: "desktop:old", name: t("Old workshop computer", "Ancien ordinateur de l'atelier"), place: .desktop("old"), state: .paused, lastSeenAt: at - 40 * day),
        ]
    }

    static var asks: [DuetComputerAsk] {
        [DuetComputerAsk(botId: "sample-scout", botName: "Scout", threadId: "sample-scout-thread",
                         words: t("Publish version 2.4 to the store?", "Publier la version 2.4 dans la boutique ?"))]
    }

    static var turns: [DuetComputerAsk] {
        [DuetComputerAsk(botId: "sample-forge", botName: "Forge", threadId: "sample-forge-thread",
                         words: t("The shop's home page is ready", "La page d'accueil de la boutique est prête"), finished: true)]
    }

    @MainActor
    static func pages(_ state: String?) -> DuetPagesModel {
        switch state {
        case "list": DuetPagesModel(fixed: entries(), phase: .loaded)
        case "empty": DuetPagesModel(fixed: [], phase: .loaded)
        case "loading": DuetPagesModel(fixed: [], phase: .loading)
        case "failed": DuetPagesModel(fixed: [], phase: .failed)
        case "offline": DuetPagesModel(fixed: [], phase: .offline)
        default: DuetPagesModel()
        }
    }

    @MainActor
    static func computer(_ state: String?) -> DuetComputersModel {
        switch state {
        case "list": DuetComputersModel(rows: computers(), asks: asks, turns: turns)
        case "empty": DuetComputersModel(rows: [])
        case "loading": DuetComputersModel(rows: [], phase: .loading)
        case "failed": DuetComputersModel(rows: [], phase: .failed)
        case "offline": DuetComputersModel(rows: computers().map { row in
            var row = row
            row.state = .paused
            row.workers = []
            return row
        })
        default: DuetComputersModel()
        }
    }
}

private struct DuetPagesComputerPreview: View {
    @EnvironmentObject private var session: Session
    @State private var place = DuetPlaceSample.argument("-duetPlace")
    private let state = DuetPlaceSample.argument("-duetPlaceState")

    /// The place's header, with nothing behind its buttons.
    private var home: DuetHome {
        DuetHome(openDrawer: {}, openApp: { _ in }, account: { _ in }, openProfile: {}, openUpdates: {}, openConnections: {}, covered: { false })
    }

    /// The demo's Atlas delivered files and a page in its conversation.
    private var bot: Bot? {
        state != nil ? DuetPlaceSample.bot : session.state.bot("demo-atlas") ?? DuetGate.shared.primary(session).bot ?? session.state.bots.first
    }

    var body: some View {
        if let bot {
            switch place {
            case "pages":
                DuetPagesPage(chat: .bot(bot), threadId: bot.threadId, home: home, model: DuetPlaceSample.pages(state),
                              openConversation: { place = nil }, showInChat: { _ in place = nil })
            case "computer":
                DuetComputerPage(bot: bot, model: DuetPlaceSample.computer(state), close: { place = nil }) { _, _ in place = nil }
            default: EmptyView()
            }
        }
    }
}

@MainActor
private func sample(_ content: some View, _ scheme: ColorScheme) -> some View {
    content
        .environmentObject(Session())
        .environment(\.themePalette, SkinPalette.duet(scheme, .large))
        .preferredColorScheme(scheme)
}

struct DuetPlaces_Previews: PreviewProvider {
    static var previews: some View {
        ForEach([ColorScheme.dark, .light], id: \.self) { scheme in
            ForEach(["list", "empty", "failed"], id: \.self) { state in
                if let bot = DuetPlaceSample.bot {
                    sample(DuetPagesPage(chat: .bot(bot), threadId: "sample-thread", model: DuetPlaceSample.pages(state), openConversation: {}), scheme)
                        .previewDisplayName("Pages, \(state)")
                    sample(DuetComputerPage(bot: bot, model: DuetPlaceSample.computer(state), close: {}) { _, _ in }, scheme)
                        .previewDisplayName("Computer, \(state)")
                }
            }
        }
    }
}
#endif
