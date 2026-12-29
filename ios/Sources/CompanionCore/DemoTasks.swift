// The demo's task list: what Atlas, the Primary Bot of the demo, does for the
// person, so the Tasks place shows every state on made-up data. In memory
// only, answered as server/routes/bot-task-list.ts does.
import Foundation

extension DemoServer {
    static func demoTasks(language: DemoLanguage, now: Date) -> [BotTodo] {
        let t = language.pick
        let base = (now.timeIntervalSince1970 * 1000).rounded()
        func ago(_ hours: Double) -> Double { base - hours * 3_600_000 }
        func task(_ id: String, _ title: String, _ state: BotTodoState, note: String?, created: Double, moved: Double) -> BotTodo {
            var history = [BotTodoEvent(state: .doing, at: ago(created), by: .bot)]
            if state != .doing { history.append(BotTodoEvent(state: state, at: ago(moved), by: .bot)) }
            return BotTodo(id: "task_demo_\(id)", botId: "demo-atlas", threadId: "demo-thread-atlas", title: title, state: state,
                           note: note, history: history, createdAt: ago(created), updatedAt: ago(moved))
        }
        return [
            task("weekly", t("Write the weekly plan for the team", "Rédiger le plan de la semaine pour l'équipe"), .doing,
                 note: t("The page is drafted. I'm checking the dates with Forge.", "La page est rédigée. Je vérifie les dates avec Forge."), created: 1.6, moved: 0.2),
            task("review", t("Book the launch review with everyone", "Réserver la revue de lancement avec tout le monde"), .waiting,
                 note: t("Is Thursday at 2 PM fine, or do you prefer Friday morning?", "Est-ce que jeudi à 14 h convient, ou préfères-tu vendredi matin?"), created: 80, moved: 74),
            task("notes", t("Collect the feedback on the beta", "Rassembler les commentaires sur la bêta"), .done,
                 note: t("Eleven comments, sorted by screen.", "Onze commentaires, classés par écran."), created: 210, moved: 190),
        ]
    }

    func taskList(method: String, parts: [String], json: [String: Any]) -> Response {
        // the demo's own clock: a task is older than the message that asks for it
        let at = stamp()
        lock.lock(); defer { lock.unlock() }
        guard bots.contains(where: { $0.id == parts[2] }) else { return refusal(status: 404) }
        func answer(_ body: some Encodable, status: Int = 200) -> Response {
            .init(status: status, body: (try? JSONEncoder().encode(body)) ?? Data("{}".utf8))
        }
        if parts.count == 4 {
            switch method {
            case "GET": return answer(["tasks": tasks.filter { $0.botId == parts[2] }])
            case "POST":
                guard let title = DuetTasks.title(from: json["title"] as? String ?? "") else { return refusal(status: 400) }
                let task = BotTodo(id: "task_demo_\(tasks.count)_\(UUID().uuidString.prefix(8))", botId: parts[2], title: title, state: .doing,
                                   history: [BotTodoEvent(state: .doing, at: at, by: .person)], createdAt: at, updatedAt: at)
                tasks.append(task)
                return answer(["task": task], status: 201)
            default: return refusal(status: 405)
            }
        }
        guard let index = tasks.firstIndex(where: { $0.id == parts[4] && $0.botId == parts[2] }) else { return refusal(status: 404) }
        if method == "DELETE" { return answer(["task": tasks.remove(at: index)]) }
        let next: BotTodoState
        switch (parts.count > 5 ? parts[5] : "", tasks[index].state) {
        case ("complete", _): next = .done
        case ("resume", .waiting), ("reopen", .done): next = .doing
        default: return refusal(status: 409)
        }
        if next != tasks[index].state {
            tasks[index].state = next
            tasks[index].updatedAt = at
            tasks[index].history = (tasks[index].history ?? []) + [BotTodoEvent(state: next, at: at, by: .person)]
        }
        return answer(["task": tasks[index]])
    }
}
