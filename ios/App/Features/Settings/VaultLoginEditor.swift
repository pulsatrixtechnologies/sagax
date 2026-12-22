import CompanionCore
import SwiftUI

/// The same form edits a personal login on iPhone and in the iPad Vault.
struct VaultLoginEditor: View {
    enum Target: Identifiable {
        case new
        case edit(VaultItemPublic)

        var item: VaultItemPublic? {
            if case let .edit(item) = self { return item }
            return nil
        }

        var id: String { item?.id ?? "new" }
    }

    @EnvironmentObject private var session: Session
    @Environment(\.dismiss) private var dismiss
    let target: Target
    @State private var draft: VaultLoginDraft
    @State private var saving = false
    @State private var error: String?

    init(target: Target) {
        self.target = target
        _draft = State(initialValue: VaultLoginDraft(item: target.item))
    }

    private var editableSecrets: Bool { target.item?.source != "1password" }
    private var keep: String { target.item == nil ? "" : String(localized: "vault.settings.keepBlank") }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center) {
                Text(target.item.map { String(format: String(localized: "vault.edit.title"), $0.name) } ?? String(localized: "vault.new.login"))
                    .font(.headline).foregroundStyle(Theme.textPrimary).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark").foregroundStyle(Theme.textPrimary).frame(width: 44, height: 44)
                }.accessibilityLabel(Text("Close"))
            }.padding(.horizontal, 20)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    field("vault.field.website") {
                        ForEach(draft.sites.indices, id: \.self) { index in
                            // the same stroked field as the others (VaultItemForm.tsx)
                            HStack {
                                if index == 0 { Image(systemName: "key").foregroundStyle(Theme.textSecondary) }
                                TextField("vault.field.websitePlaceholder", text: $draft.sites[index])
                                    .keyboardType(.URL)
                                    .accessibilityLabel(index == 0
                                        ? Text("vault.field.website")
                                        : Text(verbatim: String(format: String(localized: "vault.field.websiteMore"), String(index + 1))))
                            }
                            .modifier(VaultLoginInput())
                        }
                        Button { draft.sites.append("") } label: {
                            Label("vault.field.addWebsite", systemImage: "plus")
                        }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                    }
                    if editableSecrets {
                        field("vault.field.username", optional: true) {
                            TextField("vault.field.usernamePlaceholder", text: $draft.username)
                                .keyboardType(.emailAddress).modifier(VaultLoginInput())
                                .accessibilityLabel(Text("vault.field.username"))
                        }
                        field("vault.field.password") {
                            SecureField(keep, text: $draft.password).modifier(VaultLoginInput()).accessibilityLabel(Text("vault.field.password"))
                            if target.item == nil { hint("vault.field.passwordAfterSave") }
                        }
                    }
                    Label("vault.login.canUse", systemImage: "info.circle")
                        .font(.footnote).foregroundStyle(Theme.textSecondary)
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.inset, in: RoundedRectangle(cornerRadius: 10))
                    field("vault.field.name", optional: true) {
                        TextField("", text: $draft.name).modifier(VaultLoginInput()).accessibilityLabel(Text("vault.field.name"))
                        if target.item == nil { hint("vault.field.nameHint") }
                    }
                    if editableSecrets {
                        field("vault.field.totp", optional: true) {
                            SecureField(target.item == nil ? String(localized: "vault.field.totpPlaceholder") : keep, text: $draft.totpSeed)
                                .accessibilityLabel(Text("vault.field.totp"))
                                .modifier(VaultLoginInput())
                        }
                    }
                    field("vault.field.notes", optional: true) {
                        TextField(keep, text: $draft.notes, axis: .vertical)
                            .accessibilityLabel(Text("vault.field.notes"))
                            .lineLimit(3...8).modifier(VaultLoginInput())
                        hint("vault.field.notesHint")
                    }
                    if let error { Text(verbatim: error).font(.footnote).foregroundStyle(Theme.danger) }
                }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(20)
            }
            HStack {
                Spacer()
                Button("vault.save.login") { Task { await save() } }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                    .disabled(saving || draft.savedName.isEmpty || session.settingsClient == nil)
            }
            .padding(.horizontal, 20).padding(.vertical, 12)
        }
        .background(Theme.bg)
        .disabled(saving)
        .interactiveDismissDisabled(saving)
    }

    private func field<Content: View>(_ label: LocalizedStringKey, optional: Bool = false, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                Text(label).foregroundStyle(Theme.textPrimary)
                if optional { Text("vault.field.optional").foregroundStyle(Theme.textSecondary) }
            }.font(.subheadline)
            content()
        }
        .accessibilityElement(children: .contain)
    }

    private func hint(_ key: LocalizedStringKey) -> some View {
        Text(key).font(.footnote).foregroundStyle(Theme.textSecondary)
    }

    private func save() async {
        guard !saving, !draft.savedName.isEmpty, let client = session.settingsClient else { return }
        saving = true
        defer { saving = false }
        do {
            try await client.saveVaultLogin(draft, editing: target.item)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}


private struct VaultLoginInput: ViewModifier {
    func body(content: Content) -> some View {
        content
            .textFieldStyle(.plain)
            .foregroundStyle(Theme.textPrimary)
            .padding(9)
            .background(Theme.inset, in: RoundedRectangle(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).stroke(Theme.hairline) }
    }
}
