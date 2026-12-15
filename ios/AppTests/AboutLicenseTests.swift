import XCTest
@testable import Sagax

final class AboutLicenseTests: XCTestCase {
    func testTheFooterFollowsTheAppLanguageAndFallsBackToTheSystem() {
        let english = "© 2026 Pulsatrix Technologies inc. Sagax is source available under the PolyForm Noncommercial License 1.0.0 with Pulsatrix terms. Code from the original project keeps the Apache License 2.0, and third-party components keep their own licenses. Store distribution of Sagax or derivatives requires prior written permission."
        let french = "© 2026 Pulsatrix Technologies inc. Sagax est à code source disponible, sous licence PolyForm Noncommercial 1.0.0 avec les conditions de Pulsatrix. Le code du projet d’origine reste sous licence Apache 2.0, et les composants de tiers gardent leur propre licence. Il faut une permission écrite préalable pour distribuer Sagax ou ses dérivés en boutique."

        let defaults = UserDefaults.standard
        let previousLanguage = defaults.object(forKey: PrefKey.language)
        defer { defaults.set(previousLanguage, forKey: PrefKey.language) }

        for (language, expected) in [(AppLanguage.english, english), (.french, french)] {
            defaults.set(language.rawValue, forKey: PrefKey.language)
            XCTAssertEqual(AboutLicense.footer, expected, language.rawValue)
        }

        defaults.set(AppLanguage.system.rawValue, forKey: PrefKey.language)
        XCTAssertEqual(AboutLicense.footer, Bundle.main.localizedString(forKey: english, value: english, table: nil))
    }
}
