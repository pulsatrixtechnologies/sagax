// The CarPlay operations used by the scene. The same scene can be exercised
// with a head unit that delays, loses or refuses a completion.
import CarPlay

@MainActor
protocol CarTemplateInterface: AnyObject {
    var templates: [CPTemplate] { get }
    var presentedTemplate: CPTemplate? { get }
    func apply(_ change: CarTemplateChange, completion: @escaping @Sendable (Bool, Error?) -> Void)
}

enum CarTemplateChange {
    case root(CPTemplate)
    case push(CPTemplate)
    case popToRoot(animated: Bool)
    case present(CPTemplate)
    case dismiss(animated: Bool)

    /// A missing acknowledgment can only be recovered once the change is visible.
    @MainActor
    func isApplied(to car: any CarTemplateInterface) -> Bool {
        switch self {
        case let .root(template): car.templates.first === template
        case let .push(template): car.templates.contains { $0 === template }
        case .popToRoot: car.templates.count == 1
        case let .present(template): car.presentedTemplate === template
        case .dismiss: car.presentedTemplate == nil
        }
    }

    var name: String {
        switch self {
        case .root: "set root"
        case .push: "push"
        case .popToRoot: "pop to root"
        case .present: "present"
        case .dismiss: "dismiss"
        }
    }
}

extension CPInterfaceController: CarTemplateInterface {
    func apply(_ change: CarTemplateChange, completion: @escaping @Sendable (Bool, Error?) -> Void) {
        switch change {
        case let .root(template): setRootTemplate(template, animated: false, completion: completion)
        case let .push(template): pushTemplate(template, animated: true, completion: completion)
        case let .popToRoot(animated): popToRootTemplate(animated: animated, completion: completion)
        case let .present(template): presentTemplate(template, animated: true, completion: completion)
        case let .dismiss(animated): dismissTemplate(animated: animated, completion: completion)
        }
    }
}
