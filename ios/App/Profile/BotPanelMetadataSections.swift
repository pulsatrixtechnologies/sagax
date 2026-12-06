import CompanionCore
import SwiftUI

struct PhonePanelRemoteSessions: View {
    @EnvironmentObject private var session: Session
    @StateObject private var model: BotRemoteSessionsModel

    init(botId: String) {
        _model = StateObject(wrappedValue: BotRemoteSessionsModel(botId: botId))
    }

    var body: some View {
        BotPanelRemoteSessions(model: model)
            .task(id: session.connection?.id) { model.start(client: session.profileClient ?? session.settingsClient) }
            .onDisappear { model.stop() }
    }
}

struct BotPanelPackageOrigin: View {
    @EnvironmentObject private var session: Session
    @Environment(\.themePalette) private var themePalette
    let stamp: BotPackageOrigin
    @State private var withdrawn: BotPackageInstall?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let publisher = stamp.publisher?.name, !publisher.isEmpty {
                Text("From \(stamp.name) \(stamp.release) · \(publisher)")
            } else {
                Text("From \(stamp.name) \(stamp.release)")
            }
            if let withdrawn {
                let publisher = withdrawn.publisher.isEmpty ? stamp.publisher?.name ?? "" : withdrawn.publisher
                Text("Withdrawn by \(publisher)").foregroundStyle(Theme.warning)
            }
        }
        .font(.caption)
        .foregroundStyle(Theme.textSecondary)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 8))
        .task(id: stamp.installId) {
            withdrawn = nil
            guard let id = stamp.installId,
                  let installs = try? await session.settingsClient?.botPackageInstalls() else { return }
            withdrawn = installs.first { $0.installId == id && $0.status == "withdrawn" }
        }
    }
}

struct BotPanelPermissionRefusals: View {
    @EnvironmentObject private var session: Session
    @Environment(\.themePalette) private var themePalette
    @ObservedObject private var prefs = SidebarPrefsModel.shared
    let botId: String

    @State private var roles: BotPanelRoles?
    @State private var sending = false
    @State private var failure: String?
    @State private var selection: Int?

    var body: some View {
        Group {
            if let roles, let latest = roles.recentRefusals().first {
                card(roles, latest: latest)
            }
        }
        .task(id: session.connection?.id) {
            roles = try? await session.settingsClient?.botPanelRoles(botId: botId)
        }
    }

    private func card(_ roles: BotPanelRoles, latest: BotPanelRoles.Refusal) -> some View {
        let refusals = roles.recentRefusals()
        let pending = refusals.filter { $0.sentAt == nil }
        return VStack(alignment: .leading, spacing: 8) {
            Label("Permissions", systemImage: "exclamationmark.shield")
                .font(.subheadline)
                .foregroundStyle(Theme.textSecondary)
            VStack(alignment: .leading, spacing: 8) {
                refusalRow(latest)
                if refusals.count > 1 {
                    let others = refusals.count - 1
                    Text(others == 1 ? details("roles.refusal.others.one", String(others)) : details("roles.refusal.others.other", String(others)))
                        .foregroundStyle(Theme.textTertiary)
                }
                if !pending.isEmpty {
                    Button("Send to the admin", systemImage: "paperplane") { Task { await send(pending) } }
                        .disabled(sending)
                }
                if let failure { Text(verbatim: failure).foregroundStyle(Theme.danger) }
                DisclosureGroup("Roles of the last 7 days and history") {
                    ForEach(refusals) { refusal in
                        Divider()
                        refusalRow(refusal, fix: true)
                    }
                    if roles.nodes.count > 1 || !roles.edges.isEmpty { graph(roles) }
                }
            }
            .font(.caption)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private func refusalRow(_ refusal: BotPanelRoles.Refusal, fix: Bool = false) -> some View {
        let permission = refusal.permission
        let verb = AppStrings.localized("roles.verb.\(permission.operation.lowercased())")
        let object = permission.objectKey.map { AppStrings.localized("roles.object.\($0)") } ?? permission.function ?? permission.path
        let role = name(refusal.role)
        let label = refusal.role.slug.isEmpty ? details("roles.refusal.labelYou", verb, object)
            : details("roles.refusal.label", role, verb, object)
        return VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: label).foregroundStyle(Theme.textPrimary)
            // The one state has one placeholder ({when} only); passing the
            // count as well made the date render as 1 (#6399).
            Text(verbatim: refusal.count == 1
                ? details("roles.refusal.state.one", timestamp(refusal.lastAt))
                : details("roles.refusal.state.other", String(refusal.count), timestamp(refusal.lastAt)))
            if let sent = refusal.sentAt { Text(verbatim: details("roles.missing.sent", timestamp(sent))) }
            if fix {
                Text(verbatim: refusal.member.map { details("roles.missing.fixMember", $0) }
                     ?? details("roles.missing.fixRole", role))
            }
        }
        .foregroundStyle(Theme.textTertiary)
    }

    private func graph(_ roles: BotPanelRoles) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Roles this bot used").foregroundStyle(Theme.textPrimary)
                Spacer()
                Text("Last 7 days").foregroundStyle(Theme.textTertiary)
            }
            BotPanelRoleGraph(roles: roles, selection: $selection)
            if let selection, roles.edges.indices.contains(selection) {
                let edge = roles.edges[selection]
                let from = roles.nodes.first { $0.slug == edge.from }.map { name($0.role) } ?? ""
                let to = roles.nodes.first { $0.slug == edge.to }.map { name($0.role) } ?? ""
                history(edge, from: from, to: to)
            }
        }
        .padding(.top, 8)
    }

    private func history(_ edge: BotPanelRoles.Edge, from: String, to: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: details("roles.tab.historyTitle", from, to))
            if edge.history.isEmpty { Text("No detail kept for this change.") }
            ForEach(Array(edge.history.enumerated()), id: \.offset) { _, event in
                HStack {
                    Text(verbatim: AppStrings.localized("roles.tab.reason.\(event.reason ?? "journal")"))
                    Spacer()
                    Text(verbatim: timestamp(event.at))
                }
                if let refused = event.refusedTool {
                    Text(verbatim: details("roles.tab.refusedTool", toolName(refused)))
                } else if let tool = event.tool {
                    Text(verbatim: details("roles.tab.firstTool", toolName(tool)))
                }
                if prefs.showThreads, let id = event.threadId {
                    Button("Open the chat") { session.openChat(threadId: id) }
                }
            }
        }
        .padding(8)
        .foregroundStyle(Theme.textSecondary)
    }

    private func send(_ refusals: [BotPanelRoles.Refusal]) async {
        guard !sending, let client = session.settingsClient else { return }
        sending = true
        failure = nil
        defer { sending = false }
        do {
            for refusal in refusals {
                let sent = try await client.sendBotPermissionRefusal(botId: botId, id: refusal.id)
                if let offset = roles?.missing.firstIndex(where: { $0.id == refusal.id }) {
                    roles?.missing[offset].sentAt = sent
                }
            }
        } catch {
            failure = error.localizedDescription
        }
    }

    private func name(_ role: RoleRef) -> String {
        VisibleRoles.label(role, words: .app, opaque: VisibleRoles.appOpaque)
    }

    private func toolName(_ name: String) -> String {
        StepLabel.read(ToolActivity(name: name), words: .app).label
    }

    private func details(_ key: String, _ values: String...) -> String {
        String(format: AppStrings.localized(key), arguments: values)
    }

    private func timestamp(_ milliseconds: Double) -> String {
        var format = Date.FormatStyle()
            .month(.abbreviated).day().hour().minute()
        format.timeZone = TimeZone(identifier: "America/New_York") ?? .current
        return Date(timeIntervalSince1970: milliseconds / 1000).formatted(format)
    }
}


private struct BotPanelRoleGraph: View {
    @Environment(\.themePalette) private var themePalette
    let roles: BotPanelRoles
    @Binding var selection: Int?

    var body: some View {
        GeometryReader { proxy in
            let nodes = positions(width: proxy.size.width)
            ZStack(alignment: .topLeading) {
                ForEach(Array(roles.edges.enumerated()), id: \.offset) { index, edge in
                    if let from = nodes[edge.from], let to = nodes[edge.to] {
                        connection(index, edge: edge, from: from, to: to)
                    }
                }
                ForEach(roles.nodes, id: \.slug) { node in
                    if let point = nodes[node.slug] {
                        Text(verbatim: name(node))
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                            .frame(height: 24)
                            .frame(maxWidth: 100)
                            .background(Theme.cardRaised, in: Capsule())
                            .position(point)
                            .accessibilityValue(String(format: AppStrings.localized("roles.tab.calls"), String(node.calls)))
                    }
                }
            }
        }
        .frame(height: roles.nodes.count > 2 ? 206 : 76)
    }

    private func positions(width: CGFloat) -> [String: CGPoint] {
        let count = roles.nodes.count
        let xRadius = max(0, width / 2 - 48)
        return Dictionary(roles.nodes.enumerated().map { index, node in
            let angle = count == 2 ? Double.pi * Double(index) : -.pi / 2 + 2 * .pi * Double(index) / Double(count)
            return (node.slug, CGPoint(x: width / 2 + (count < 2 ? 0 : xRadius * cos(angle)),
                                       y: count < 3 ? 38 : 103 + 69 * sin(angle)))
        }, uniquingKeysWith: { first, _ in first })
    }

    private func connection(_ index: Int, edge: BotPanelRoles.Edge, from: CGPoint, to: CGPoint) -> some View {
        let dx = to.x - from.x
        let dy = to.y - from.y
        let length = max(1, hypot(dx, dy))
        let bend = roles.edges.contains { $0.from == edge.to && $0.to == edge.from } ? 16.0 : 6.0
        let middle = CGPoint(x: (from.x + to.x) / 2 - dy / length * bend,
                             y: (from.y + to.y) / 2 + dx / length * bend)
        let selected = index == selection
        let fromName = roles.nodes.first { $0.slug == edge.from }.map(name) ?? ""
        let toName = roles.nodes.first { $0.slug == edge.to }.map(name) ?? ""
        return ZStack(alignment: .topLeading) {
            Path { path in
                path.move(to: from)
                path.addQuadCurve(to: to, control: middle)
            }
            .stroke(selected ? Theme.accentText : Theme.textTertiary, lineWidth: selected ? 2 : 1)
            .accessibilityHidden(true)
            Button {
                selection = selected ? nil : index
            } label: {
                Text(edge.count.formatted())
                    .frame(width: 26, height: 26)
                    .background(Theme.cardRaised, in: Circle())
                    .padding(9)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(selected ? Theme.accentText : Theme.textPrimary)
            .position(middle)
            .accessibilityLabel(String(format: AppStrings.localized("roles.tab.edgeAria"), fromName, toName, String(edge.count)))
            .accessibilityAddTraits(selected ? .isSelected : [])
        }
    }

    private func name(_ node: BotPanelRoles.Node) -> String {
        VisibleRoles.label(node.role, words: .app, opaque: VisibleRoles.appOpaque)
    }
}
