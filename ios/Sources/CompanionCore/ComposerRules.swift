import Foundation
#if canImport(JavaScriptCore)
import JavaScriptCore
#endif

/// The same bundled rules as the desktop. Keep each runtime private and
/// serialize access, including conversion of its result to Foundation.
final class ComposerRules: @unchecked Sendable {
    private let lock = NSLock()
    #if canImport(JavaScriptCore)
    private let rules: JSValue?
    #endif

    init(_ name: String) {
        #if canImport(JavaScriptCore)
        guard let url = Bundle.module.url(forResource: name, withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8),
              let context = JSContext() else { rules = nil; return }
        if name == "paste" {
            let valid: @convention(block) (String) -> Bool = { address in
                guard let url = URLComponents(string: address),
                      let host = url.host, !host.isEmpty, url.user == nil, url.password == nil,
                      (url.port ?? 0) <= 65535 else { return false }
                return true
            }
            context.setObject(valid, forKeyedSubscript: "validWebAddress" as NSString)
        }
        context.evaluateScript(source, withSourceURL: url)
        rules = context.objectForKeyedSubscript("rules")
        #endif
    }

    func call(_ method: String, _ arguments: [Any]) -> Any? {
        #if canImport(JavaScriptCore)
        lock.lock()
        defer { lock.unlock() }
        guard let rules, let context = rules.context else { return nil }
        let value = rules.invokeMethod(method, withArguments: arguments)
        if context.exception != nil {
            context.exception = nil
            return nil
        }
        return value?.toObject()
        #else
        return nil
        #endif
    }
}
