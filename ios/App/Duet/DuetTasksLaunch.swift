// Opens the Tasks place alone, for a UI test and a screen pass, while no bar
// leads to it: `-demo -duetPlace tasks`. With `-duetTasks <state>` the page
// draws made-up tasks instead of the demo's: older, empty, loading, offline or
// failed. DEBUG only. The SwiftUI preview uses the same tasks.
import CompanionCore
import SwiftUI

struct DuetTasksLaunch: View {
    #if DEBUG
    @EnvironmentObject private var session: Session
    @State private var folded = false

    private static func argument(_ name: String) -> String? {
        let all = ProcessInfo.processInfo.arguments
        guard let index = all.firstIndex(of: name), index + 1 < all.count else { return nil }
        return all[index + 1]
    }

    private static let requested = argument("-duetPlace") == "tasks"
    private static let state = argument("-duetTasks")

    var body: some View {
        if Self.requested, !session.state.bots.isEmpty {
            NavigationStack {
                DuetTasksPage(session: session, folded: $folded, fixture: Self.state.map { DuetTasksFixture.named($0) })
            }
        }
    }
    #else
    var body: some View { EmptyView() }
    #endif
}

#if DEBUG
extension DuetTasksFixture {
    static func named(_ name: String, now: Date = Date()) -> DuetTasksFixture {
        switch name {
        case "empty": return DuetTasksFixture()
        case "loading": return DuetTasksFixture(phase: .loading)
        case "offline": return DuetTasksFixture(phase: .offline)
        case "failed": return DuetTasksFixture(phase: .failed)
        default: return older(now)
        }
    }

    /// Nothing lately, several things that have waited for days.
    private static func older(_ now: Date) -> DuetTasksFixture {
        let t = DemoLaunch.language.pick
        func ago(_ days: Double) -> Double { (now.timeIntervalSince1970 - days * 86_400) * 1000 }
        func todo(_ id: String, _ title: String, _ state: BotTodoState, _ note: String, _ days: Double) -> BotTodo {
            BotTodo(id: "task_fixture_\(id)", botId: "demo-atlas", threadId: "fixture-\(id)", title: title, state: state, note: note,
                    history: [BotTodoEvent(state: .doing, at: ago(days + 1), by: .bot), BotTodoEvent(state: state, at: ago(days), by: .bot)],
                    createdAt: ago(days + 1), updatedAt: ago(days))
        }
        return DuetTasksFixture(
            todos: [
                todo("hours", t("Keep the launch checklist up to date with every team", "Tenir la liste de lancement à jour avec chaque équipe"), .waiting,
                     t("Should I add the two new steps from the design review?", "Est-ce que j'ajoute les deux nouvelles étapes de la revue de design?"), 3),
                todo("plan", t("Write the training plan for the new members", "Rédiger le plan de formation des nouveaux membres"), .waiting,
                     t("Your plan is ready to read before I share it with the team.", "Ton plan est prêt à relire avant que je le partage avec l'équipe."), 3.2),
                todo("room", t("Book a room for the launch review", "Réserver une salle pour la revue de lancement"), .waiting,
                     t("Thursday or Friday?", "Jeudi ou vendredi?"), 5),
                todo("notes", t("Collect the feedback on the beta", "Rassembler les commentaires sur la bêta"), .done, t("Eleven comments.", "Onze commentaires."), 12),
            ],
            live: [DuetLiveWork(botId: "demo-atlas", threadId: "fixture-agenda", title: t("Prepare Monday's agenda before the product meeting", "Préparer l'ordre du jour de lundi avant la rencontre produit"),
                                kind: .toReview, line: t("The agenda for Monday is ready.", "L'ordre du jour de lundi est prêt."), at: ago(8))],
            documents: [
                DuetTaskDocument(id: "fixture-page-1", title: t("Training plan, new members", "Plan de formation, nouveaux membres"), threadId: "fixture-plan", at: ago(3.2)),
                DuetTaskDocument(id: "fixture-page-2", title: t("Product meeting, Monday at 1 PM", "Rencontre produit, lundi à 13 h"), threadId: "fixture-agenda", at: ago(8)),
            ],
            suggestion: (t("Confirm Sam's access to the design files", "Confirmer l'accès de Sam aux fichiers de design"),
                         t("Sam asked for the design files this morning", "Sam a demandé les fichiers de design ce matin"))
        )
    }
}

#Preview("Duet tasks") {
    NavigationStack { DuetTasksPage(session: SessionHub.session, fixture: .named("older")) }
        .environment(\.themePalette, .duet(.dark, .large))
        .environmentObject(SessionHub.session)
        .preferredColorScheme(.dark)
}
#endif
