// The one door into Duet (#9616). Duet is a conversation with the person's
// Primary Bot, so nothing changes until there is one: the gate either wears
// the look at once or opens the page that asks who the bot is
// (DuetPrimaryPage.swift). The role is saved first, the look follows.
import Combine
import CompanionCore
import SwiftUI

@MainActor
final class DuetGate: ObservableObject {
    static let shared = DuetGate()

    enum Purpose: Equatable {
        /// Duet was picked and nobody holds the role.
        case activate
        /// Settings > Appearance > Primary Bot, Duet on.
        case change
        /// The Primary Bot went away while Duet was on.
        case replace
    }

    struct Request: Identifiable {
        let id = UUID()
        let purpose: Purpose
        /// Where the Duet card stands on the screen: the page opens out of it.
        var origin: CGRect?
        /// Wears the look, once the role is saved.
        let wear: () -> Void
    }

    /// The page on screen, if any.
    @Published private(set) var request: Request?
    /// The page saved the role and the look is worn: the home gives way to
    /// the conversation (Settings close, what was pushed leaves).
    let entered = PassthroughSubject<Void, Never>()
    /// The chosen bot is on its way to the header: its place there waits.
    @Published var travelling = false
    /// The thread the first screen shows, for the drawer's topics.
    @Published var openThread: String?
    /// Who is looking, as the server knows them; nil until it said so.
    @Published private(set) var viewerId: String?
    private var viewerOf: String?

    /// Reads who is looking (`PrimaryBotRules.viewerId`) when a connection opens.
    ///
    /// Until the server has said who that is, nobody is named: the Primary
    /// Bot the fleet shows is taken as the viewer's (`DuetRules.primary`).
    /// Naming the server's owner meanwhile made a person whose bots carry
    /// their own id (an organization, the demo) look like someone with no
    /// bot at all, and the page that asks for a Primary Bot took the screen.
    func load(_ session: Session) async {
        let connection = session.connection?.id
        if viewerOf != connection { viewerId = nil }
        let config = await session.configStatus()
        guard session.connection?.id == connection else { return }
        // a pairing that may not read the settings still knows its account
        guard config != nil || session.status == .live else { return }
        // ... once that account is read: before, it says nothing of the viewer
        if config == nil, session.account == nil {
            await session.loadAccount()
            guard session.connection?.id == connection else { return }
        }
        viewerId = config == nil ? session.roomViewer.actorId : PrimaryBotRules.viewerId(config: config)
        viewerOf = connection
    }

    func primary(_ session: Session) -> DuetPrimary {
        DuetRules.primary(
            in: session.state.bots,
            loaded: !session.state.bots.isEmpty || (session.status == .live && session.state.cursor != nil),
            viewerId: viewerId, last: DuetMemory.load(session.connection?.id))
    }

    /// Duet picked in Settings: worn at once with a Primary Bot, else the
    /// page asks for one first.
    func choose(_ session: Session, from origin: CGRect?, wear: @escaping () -> Void) {
        if case .ready = primary(session) { wear(); return }
        request = Request(purpose: .activate, origin: origin, wear: wear)
    }

    func change(_ session: Session) { request = Request(purpose: .change, wear: {}) }

    /// Duet is worn and its bot is gone: the page takes the screen.
    func follow(_ session: Session, worn: Bool) {
        guard worn, case .missing = primary(session) else {
            if request?.purpose == .replace, !travelling { request = nil }
            return
        }
        guard request == nil else { return }
        request = Request(purpose: .replace, wear: {})
    }

    func close() {
        request = nil
        travelling = false
    }
}

/// The Primary Bot Duet showed last on each connection: its face for an
/// offline launch, its name when it is gone.
enum DuetMemory {
    private static func key(_ connection: String) -> String { "companion.duet.primary.\(connection)" }

    static func load(_ connection: String?) -> Bot? {
        guard let connection, let data = UserDefaults.standard.data(forKey: key(connection)) else { return nil }
        return try? JSONDecoder().decode(Bot.self, from: data)
    }

    static func save(_ bot: Bot, _ connection: String?) {
        guard let connection, let data = try? JSONEncoder().encode(bot.brandLook) else { return }
        UserDefaults.standard.set(data, forKey: key(connection))
    }
}

/// Where the Duet card stands in the Appearance page. A class: a scroll
/// updates it without drawing the page again.
final class DuetCardPlace {
    var duet: CGRect?
}

struct DuetCardProbe: View {
    let cards: DuetCardPlace
    var body: some View {
        GeometryReader { geometry in
            let frame = geometry.frame(in: .global)
            Color.clear.onAppear { cards.duet = frame }.onValueChange(of: frame) { cards.duet = $0 }
        }
    }
}
