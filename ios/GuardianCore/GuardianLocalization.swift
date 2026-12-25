import Foundation

enum GuardianL10n {
    static var testLanguageOverride: String?

    static var appLanguage: String {
        if let override = testLanguageOverride {
            return override.hasPrefix("zh") ? "zh" : "en"
        }
        if let preferred = Bundle.main.preferredLocalizations.first,
           preferred != "Base" {
            return preferred.hasPrefix("zh") ? "zh" : "en"
        }
        if let system = Locale.preferredLanguages.first {
            return system.hasPrefix("zh") ? "zh" : "en"
        }
        return "en"
    }

    static var isChinese: Bool { appLanguage == "zh" }

    static func text(en: String, zh: String) -> String {
        isChinese ? zh : en
    }

    static func format(en: String, zh: String, _ args: CVarArg...) -> String {
        let template = isChinese ? zh : en
        let locale = Locale(identifier: isChinese ? "zh_CN" : "en_US")
        return String(format: template, locale: locale, arguments: args)
    }

    static func bundleString(_ key: String, en: String, zh: String) -> String {
        if testLanguageOverride == nil,
           let localized = Bundle.main.localizedString(forKey: key, value: nil, table: nil) as String?,
           localized != key {
            return localized
        }
        return text(en: en, zh: zh)
    }
}
