import Foundation
import CoreFoundation
import Messages
import UIKit

struct GuardianNotificationContact: Codable, Equatable {
    let id: String
    let name: String
    let phoneNumber: String
    let priority: Int

    init(dictionary: [String: Any]) throws {
        guard let id = dictionary["id"] as? String, !id.isEmpty,
              let name = dictionary["name"] as? String,
              !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let rawPhone = dictionary["phone"] as? String,
              let priority = dictionary["priority"] as? NSNumber,
              priority.doubleValue == Double(priority.intValue),
              CFGetTypeID(priority) != CFBooleanGetTypeID(),
              (1...3).contains(priority.intValue)
        else { throw GuardianCoreError.invalidConfiguration }
        let phone = Self.normalizedPhone(rawPhone)
        guard Self.isValidPhone(phone) else { throw GuardianCoreError.invalidConfiguration }
        self.id = id
        self.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        self.phoneNumber = phone
        self.priority = priority.intValue
    }

    static func validate(_ contacts: [GuardianNotificationContact]) throws {
        guard contacts.count <= 3,
              Set(contacts.map(\.id)).count == contacts.count,
              Set(contacts.map(\.phoneNumber)).count == contacts.count,
              Set(contacts.map(\.priority)).count == contacts.count
        else { throw GuardianCoreError.invalidConfiguration }
    }

    func toDictionary() -> [String: Any] {
        ["id": id, "name": name, "phoneNumber": phoneNumber, "priority": priority]
    }

    var applePhoneNumber: String { phoneNumber.filter { $0.isASCII && $0.isNumber } }

    private static func normalizedPhone(_ value: String) -> String {
        value.filter { $0 == "+" || ($0.isASCII && $0.isNumber) }
    }

    private static func isValidPhone(_ value: String) -> Bool {
        let digits = value.filter { $0.isASCII && $0.isNumber }
        return (7...15).contains(digits.count) && value.dropFirst().allSatisfy { $0.isASCII && $0.isNumber }
    }
}

enum GuardianCriticalMessageStatus: String, Codable {
    case prepared
    case sending
    case retryScheduled
    case accepted
    case failed
    case restricted
    case expired
    case cancelled

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let rawValue = try container.decode(String.self)
        // v4 used "sent" before the UI distinguished system acceptance from delivery.
        if rawValue == "sent" { self = .accepted }
        else if let value = Self(rawValue: rawValue) { self = value }
        else { throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unknown Critical Messaging status") }
    }
}

enum GuardianCriticalMessageAuthorizationStatus: String, Codable {
    case unknown
    case approved
    case denied
    case unavailable
}

struct GuardianCriticalMessageAuthorization: Codable, Equatable {
    let contactId: String
    let phoneNumber: String
    var status: GuardianCriticalMessageAuthorizationStatus
    var checkedAt: Date

    func toDictionary() -> [String: Any] {
        [
            "contactId": contactId,
            "phoneNumber": phoneNumber,
            "status": status.rawValue,
            "checkedAt": GuardianCriticalMessageOperation.dateString(checkedAt)
        ]
    }
}

enum GuardianCriticalMessagingPolicy {
    static let validityInterval: TimeInterval = 30 * 60
    static let retryDelays: [TimeInterval] = [60, 5 * 60]
    static let cooldownInterval: TimeInterval = 10 * 60
    static let sendingLease: TimeInterval = 2 * 60
    static let maximumAttempts = 1 + retryDelays.count

    static var dictionary: [String: Any] {
        [
            "validityMinutes": Int(validityInterval / 60),
            "maximumAttempts": maximumAttempts,
            "retryDelaysSeconds": retryDelays.map(Int.init),
            "cooldownMinutes": Int(cooldownInterval / 60)
        ]
    }

    static func retryDate(after attemptCount: Int, now: Date) -> Date? {
        let delayIndex = attemptCount - 1
        guard retryDelays.indices.contains(delayIndex) else { return nil }
        return now.addingTimeInterval(retryDelays[delayIndex])
    }
}

struct GuardianCriticalMessageOperation: Codable, Equatable {
    let id: String
    let eventId: String
    let contactId: String
    let contactName: String
    let phoneNumber: String
    let messageText: String
    let createdAt: Date
    var status: GuardianCriticalMessageStatus
    var statusUpdatedAt: Date
    var authorizationStatus: GuardianCriticalMessageAuthorizationStatus
    var attemptCount: Int
    var lastAttemptAt: Date?
    var nextAttemptAt: Date?
    var expiresAt: Date
    var cooldownUntil: Date?
    var acceptedAt: Date?
    var resolvedAt: Date?
    var lastErrorCode: String?
    var lastError: String?
    // Legacy Shortcut fields remain readable so an upgrade never corrupts v4 data.
    var shortcutAttemptPending: Bool?
    var shortcutAttemptedAt: Date?
    var shortcutOpenSucceeded: Bool?
    var shortcutAttemptError: String?
    var detectionContext: String?
    var isTest: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, eventId, contactId, contactName, phoneNumber, messageText, createdAt, status
        case statusUpdatedAt, authorizationStatus, attemptCount, lastAttemptAt, nextAttemptAt
        case expiresAt, cooldownUntil, acceptedAt, sentAt, resolvedAt, lastErrorCode, lastError
        case shortcutAttemptPending, shortcutAttemptedAt, shortcutOpenSucceeded
        case shortcutAttemptError, detectionContext
        case isTest
    }

    init(
        id: String,
        eventId: String,
        contactId: String,
        contactName: String,
        phoneNumber: String,
        messageText: String,
        createdAt: Date,
        status: GuardianCriticalMessageStatus = .prepared,
        shortcutAttemptPending: Bool? = false
    ) {
        self.id = id
        self.eventId = eventId
        self.contactId = contactId
        self.contactName = contactName
        self.phoneNumber = phoneNumber
        self.messageText = messageText
        self.createdAt = createdAt
        self.status = status
        statusUpdatedAt = createdAt
        authorizationStatus = .unknown
        attemptCount = 0
        nextAttemptAt = createdAt
        expiresAt = createdAt.addingTimeInterval(GuardianCriticalMessagingPolicy.validityInterval)
        self.shortcutAttemptPending = shortcutAttemptPending
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        eventId = try container.decode(String.self, forKey: .eventId)
        contactId = try container.decode(String.self, forKey: .contactId)
        contactName = try container.decode(String.self, forKey: .contactName)
        phoneNumber = try container.decode(String.self, forKey: .phoneNumber)
        messageText = try container.decode(String.self, forKey: .messageText)
        createdAt = try container.decode(Date.self, forKey: .createdAt)
        status = try container.decodeIfPresent(GuardianCriticalMessageStatus.self, forKey: .status) ?? .prepared
        statusUpdatedAt = try container.decodeIfPresent(Date.self, forKey: .statusUpdatedAt) ?? createdAt
        authorizationStatus = try container.decodeIfPresent(
            GuardianCriticalMessageAuthorizationStatus.self,
            forKey: .authorizationStatus
        ) ?? .unknown
        attemptCount = try container.decodeIfPresent(Int.self, forKey: .attemptCount) ?? 0
        lastAttemptAt = try container.decodeIfPresent(Date.self, forKey: .lastAttemptAt)
        nextAttemptAt = try container.decodeIfPresent(Date.self, forKey: .nextAttemptAt)
        expiresAt = try container.decodeIfPresent(Date.self, forKey: .expiresAt)
            ?? createdAt.addingTimeInterval(GuardianCriticalMessagingPolicy.validityInterval)
        cooldownUntil = try container.decodeIfPresent(Date.self, forKey: .cooldownUntil)
        acceptedAt = try container.decodeIfPresent(Date.self, forKey: .acceptedAt)
            ?? container.decodeIfPresent(Date.self, forKey: .sentAt)
        resolvedAt = try container.decodeIfPresent(Date.self, forKey: .resolvedAt)
        lastErrorCode = try container.decodeIfPresent(String.self, forKey: .lastErrorCode)
        lastError = try container.decodeIfPresent(String.self, forKey: .lastError)
        shortcutAttemptPending = try container.decodeIfPresent(Bool.self, forKey: .shortcutAttemptPending)
        shortcutAttemptedAt = try container.decodeIfPresent(Date.self, forKey: .shortcutAttemptedAt)
        shortcutOpenSucceeded = try container.decodeIfPresent(Bool.self, forKey: .shortcutOpenSucceeded)
        shortcutAttemptError = try container.decodeIfPresent(String.self, forKey: .shortcutAttemptError)
        detectionContext = try container.decodeIfPresent(String.self, forKey: .detectionContext)
        isTest = try container.decodeIfPresent(Bool.self, forKey: .isTest)
        if nextAttemptAt == nil && status == .prepared { nextAttemptAt = createdAt }
        if acceptedAt != nil { status = .accepted }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(eventId, forKey: .eventId)
        try container.encode(contactId, forKey: .contactId)
        try container.encode(contactName, forKey: .contactName)
        try container.encode(phoneNumber, forKey: .phoneNumber)
        try container.encode(messageText, forKey: .messageText)
        try container.encode(createdAt, forKey: .createdAt)
        try container.encode(status, forKey: .status)
        try container.encode(statusUpdatedAt, forKey: .statusUpdatedAt)
        try container.encode(authorizationStatus, forKey: .authorizationStatus)
        try container.encode(attemptCount, forKey: .attemptCount)
        try container.encodeIfPresent(lastAttemptAt, forKey: .lastAttemptAt)
        try container.encodeIfPresent(nextAttemptAt, forKey: .nextAttemptAt)
        try container.encode(expiresAt, forKey: .expiresAt)
        try container.encodeIfPresent(cooldownUntil, forKey: .cooldownUntil)
        try container.encodeIfPresent(acceptedAt, forKey: .acceptedAt)
        try container.encodeIfPresent(resolvedAt, forKey: .resolvedAt)
        try container.encodeIfPresent(lastErrorCode, forKey: .lastErrorCode)
        try container.encodeIfPresent(lastError, forKey: .lastError)
        try container.encodeIfPresent(shortcutAttemptPending, forKey: .shortcutAttemptPending)
        try container.encodeIfPresent(shortcutAttemptedAt, forKey: .shortcutAttemptedAt)
        try container.encodeIfPresent(shortcutOpenSucceeded, forKey: .shortcutOpenSucceeded)
        try container.encodeIfPresent(shortcutAttemptError, forKey: .shortcutAttemptError)
        try container.encodeIfPresent(detectionContext, forKey: .detectionContext)
        try container.encodeIfPresent(isTest, forKey: .isTest)
    }

    static func prepare(
        for event: GuardianEvent,
        contacts: [GuardianNotificationContact],
        thresholdMinutes: Int
    ) -> [GuardianCriticalMessageOperation] {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: GuardianL10n.isChinese ? "zh_CN" : "en_US")
        formatter.dateFormat = GuardianL10n.isChinese ? "M月d日 HH:mm" : "MMM d, h:mm a"
        var details = [
            GuardianL10n.format(en: "Time: %@", zh: "时间：%@", formatter.string(from: event.timestamp)),
            GuardianL10n.format(en: "Location: %@", zh: "位置：%@", locationDescription(for: event))
        ]
        if let battery = event.batteryLevel {
            details.append(GuardianL10n.format(en: "Battery: %d%%", zh: "电量：%d%%", battery))
        }
        let summary = event.type == .noMotionForLongTime
            ? GuardianL10n.format(
                en: "No significant movement was detected away from home for about %d minutes.",
                zh: "检测到被守护人的手机在家外已连续约%d分钟没有明显活动。",
                thresholdMinutes
            )
            : event.description
        let prefix = event.isTest == true
            ? GuardianL10n.text(en: "[I Am Home · Test, Not a Real Alert] ", zh: "【到家了么·测试，不代表真实求助】")
            : GuardianL10n.text(en: "[I Am Home] ", zh: "【到家了么】")
        let message = GuardianL10n.isChinese
            ? "\(prefix)\(summary)\(details.joined(separator: "，"))。请联系确认。"
            : "\(prefix)\(summary) \(details.joined(separator: "; ")). Please check in."
        return contacts.sorted(by: { $0.priority < $1.priority }).map { contact in
            var operation = GuardianCriticalMessageOperation(
                id: "\(event.id):\(contact.id)",
                eventId: event.id,
                contactId: contact.id,
                contactName: contact.name,
                phoneNumber: contact.phoneNumber,
                messageText: message,
                createdAt: event.timestamp
            )
            operation.isTest = event.isTest == true
            if operation.isTest == true {
                operation.status = .restricted
                operation.nextAttemptAt = nil
                operation.lastErrorCode = "testMode"
                operation.lastError = GuardianL10n.text(
                    en: "Test alerts are saved on this device only and are never sent automatically.",
                    zh: "测试告警仅保存在本机，不会自动发送短信。"
                )
            }
            return operation
        }
    }

    private static func locationDescription(for event: GuardianEvent) -> String {
        let genericLabels = Set([
            "家外", "守护地点外", "位置未知",
            "Away from home", "Outside monitored places", "Location unknown"
        ])
        let namedPlace = event.locationLabel.flatMap {
            genericLabels.contains($0) ? nil : $0
        }
        guard let location = event.location else {
            return namedPlace ?? GuardianL10n.text(en: "Exact location unavailable", zh: "具体位置暂无法确认")
        }
        let coordinate = String(
            format: GuardianL10n.text(en: "Lat %.5f, Lon %.5f", zh: "纬度 %.5f，经度 %.5f"),
            locale: Locale(identifier: "en_US_POSIX"),
            location.latitude,
            location.longitude
        )
        let accuracy = location.accuracy.map {
            GuardianL10n.format(en: ", accuracy ~%d m", zh: "，精度约 %d 米", Int($0.rounded()))
        } ?? ""
        if let namedPlace {
            return GuardianL10n.isChinese
                ? "\(namedPlace)（\(coordinate)\(accuracy)）"
                : "\(namedPlace) (\(coordinate)\(accuracy))"
        }
        return "\(coordinate)\(accuracy)"
    }

    static func dateString(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    func toDictionary() -> [String: Any] {
        var payload: [String: Any] = [
            "id": id,
            "eventId": eventId,
            "contactId": contactId,
            "contactName": contactName,
            "phoneNumber": phoneNumber,
            "messageText": messageText,
            "createdAt": Self.dateString(createdAt),
            "status": status.rawValue,
            "statusUpdatedAt": Self.dateString(statusUpdatedAt),
            "authorizationStatus": authorizationStatus.rawValue,
            "attemptCount": attemptCount,
            "expiresAt": Self.dateString(expiresAt),
            "shortcutAttemptPending": shortcutAttemptPending == true
        ]
        payload["isTest"] = isTest == true
        if let lastAttemptAt { payload["lastAttemptAt"] = Self.dateString(lastAttemptAt) }
        if let nextAttemptAt { payload["nextAttemptAt"] = Self.dateString(nextAttemptAt) }
        if let cooldownUntil { payload["cooldownUntil"] = Self.dateString(cooldownUntil) }
        if let acceptedAt {
            payload["acceptedAt"] = Self.dateString(acceptedAt)
            payload["sentAt"] = Self.dateString(acceptedAt)
        }
        if let resolvedAt { payload["resolvedAt"] = Self.dateString(resolvedAt) }
        if let lastErrorCode { payload["lastErrorCode"] = lastErrorCode }
        if let lastError { payload["lastError"] = lastError }
        if let shortcutAttemptedAt { payload["shortcutAttemptedAt"] = Self.dateString(shortcutAttemptedAt) }
        if let shortcutOpenSucceeded { payload["shortcutOpenSucceeded"] = shortcutOpenSucceeded }
        if let shortcutAttemptError { payload["shortcutAttemptError"] = shortcutAttemptError }
        if let detectionContext { payload["detectionContext"] = detectionContext }
        return payload
    }
}

// Only transport errors are send failures. A result-write error must propagate
// without a second completion that could schedule a duplicate SMS.
enum GuardianCriticalMessageAttempt {
    @MainActor
    static func perform(
        send: () async throws -> Bool,
        complete: (Result<Bool, Error>) throws -> Void
    ) async throws {
        let result: Result<Bool, Error>
        do { result = .success(try await send()) }
        catch { result = .failure(error) }
        try complete(result)
    }
}

enum GuardianCriticalMessagingCapability {
    static var apiAvailable: Bool {
        if #available(iOS 18.2, *) { return true }
        return false
    }

    // Keep this false until the App ID, provisioning profile, and target all include
    // com.apple.developer.messages.critical-messaging.
    static var enabledForBuild: Bool {
        Bundle.main.object(forInfoDictionaryKey: "GuardianCriticalMessagingEnabled") as? Bool == true
    }
}

@available(iOS 18.2, *)
final class GuardianCriticalMessagingGateway {
    private let messenger = MSCriticalSMSMessenger()

    func requestAuthorization(for contacts: [GuardianNotificationContact]) async throws -> [String: String] {
        let recipients = contacts.map { MSRecipient(phoneNumber: $0.applePhoneNumber) }
        let result = try await messenger.requestAuthorization(for: recipients)
        return Dictionary(uniqueKeysWithValues: result.map { recipient, status in
            (recipient.phoneNumber, Self.authorizationLabel(status))
        })
    }

    func checkAuthorization(for contacts: [GuardianNotificationContact]) async throws -> [String: String] {
        let recipients = contacts.map { MSRecipient(phoneNumber: $0.applePhoneNumber) }
        let result = try await messenger.checkAuthorizationStatus(for: recipients)
        return Dictionary(uniqueKeysWithValues: result.map { recipient, status in
            (recipient.phoneNumber, Self.authorizationLabel(status))
        })
    }

    func send(_ operation: GuardianCriticalMessageOperation) async throws -> Bool {
        guard operation.isTest != true else {
            throw GuardianCoreError.criticalMessagingUnavailable(
                GuardianL10n.text(en: "Test alerts cannot be sent through the Critical Messaging gateway.", zh: "测试告警禁止通过关键短信网关发送。")
            )
        }
        guard GuardianCriticalMessagingCapability.enabledForBuild else {
            throw GuardianCoreError.criticalMessagingUnavailable(
                GuardianL10n.text(en: "Apple Critical Messaging is not enabled in this build.", zh: "工程尚未启用 Apple 关键短信能力。")
            )
        }
        return try await messenger.send(
            MSCriticalMessage(messageText: operation.messageText),
            to: MSRecipient(phoneNumber: operation.phoneNumber.filter { $0.isASCII && $0.isNumber })
        )
    }

    private static func authorizationLabel(_ status: MSCriticalMessagingAuthorizationStatus) -> String {
        switch status {
        case .unknown: return "unknown"
        case .denied: return "denied"
        case .approved: return "approved"
        @unknown default: return "unknown"
        }
    }
}

final class GuardianCriticalMessagingCoordinator {
    private let store: GuardianEventStore
    private var processingTask: Task<Void, Never>?
    private var generation = 0
    var onUpdate: (() -> Void)?
    var onNextActionDate: ((Date?) -> Void)?

    init(store: GuardianEventStore) {
        self.store = store
    }

    func cancelPendingWork() {
        generation += 1
        processingTask?.cancel()
        processingTask = nil
        onNextActionDate?(nil)
    }

    func process(reason: String) async {
        let epoch = generation
        if let processingTask {
            await processingTask.value
            return
        }
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            await self.runProcess(reason: reason)
        }
        processingTask = task
        await task.value
        if epoch == generation { processingTask = nil }
    }

    func requestAuthorization() async throws {
        guard !store.dataDeletionPending else { throw GuardianCoreError.invalidConfiguration }
        let epoch = generation
        guard GuardianCriticalMessagingCapability.apiAvailable else {
            throw GuardianCoreError.criticalMessagingUnavailable(
                GuardianL10n.text(en: "Apple Critical Messaging is not supported on this iOS version.", zh: "当前 iOS 版本不支持 Apple 关键短信。")
            )
        }
        guard GuardianCriticalMessagingCapability.enabledForBuild else {
            throw GuardianCoreError.criticalMessagingUnavailable(
                GuardianL10n.text(en: "Apple Critical Messaging is not enabled in this build.", zh: "工程尚未启用 Apple 关键短信能力。")
            )
        }
        let contacts = store.notificationContacts
        guard !contacts.isEmpty else {
            throw GuardianCoreError.criticalMessagingUnavailable(
                GuardianL10n.text(en: "Please add at least one family contact first.", zh: "请先添加至少一位家人。")
            )
        }
        guard #available(iOS 18.2, *) else { return }
        let result = try await GuardianCriticalMessagingGateway().requestAuthorization(for: contacts)
        guard epoch == generation else { return }
        try store.updateCriticalMessagingAuthorizations(result)
        onUpdate?()
        await process(reason: "authorization-request")
    }

    func refreshAuthorization() async throws {
        guard !store.dataDeletionPending else { return }
        let epoch = generation
        guard GuardianCriticalMessagingCapability.apiAvailable,
              GuardianCriticalMessagingCapability.enabledForBuild,
              !store.notificationContacts.isEmpty,
              #available(iOS 18.2, *) else { return }
        let result = try await GuardianCriticalMessagingGateway().checkAuthorization(
            for: store.notificationContacts
        )
        guard epoch == generation else { return }
        try store.updateCriticalMessagingAuthorizations(result)
        onUpdate?()
    }

    var readiness: String {
        guard store.monitoringPolicy.mode == .standard else { return "testMode" }
        guard !store.notificationContacts.isEmpty else { return "noRecipients" }
        guard GuardianCriticalMessagingCapability.apiAvailable else { return "apiUnavailable" }
        guard GuardianCriticalMessagingCapability.enabledForBuild else { return "buildNotConfigured" }
        let byContact = Dictionary(uniqueKeysWithValues: store.criticalMessagingAuthorizations.map {
            ($0.contactId, $0.status)
        })
        let statuses = store.notificationContacts.map { byContact[$0.id] ?? .unknown }
        if statuses.contains(.denied) { return "authorizationDenied" }
        if statuses.allSatisfy({ $0 == .approved }) { return "ready" }
        return "authorizationRequired"
    }

    @MainActor
    private func runProcess(reason: String) async {
        let epoch = generation
        guard !Task.isCancelled, !store.dataDeletionPending else { return }
        do {
            _ = try store.reconcileCriticalMessages()
            guard store.monitoringPolicy.mode == .standard else {
                try store.setCriticalMessagingUnavailable(code: "testMode",
                    message: GuardianL10n.text(
                        en: "Test alerts are saved on this device only and are never sent automatically.",
                        zh: "测试告警仅保存在本机，不会自动发送短信。"
                    ))
                publishSchedule()
                return
            }
            guard !store.criticalMessageOperations.isEmpty else {
                publishSchedule()
                return
            }
            guard GuardianCriticalMessagingCapability.apiAvailable else {
                try store.setCriticalMessagingUnavailable(
                    code: "apiUnavailable",
                    message: GuardianL10n.text(
                        en: "Apple Critical Messaging is not supported on this iOS version.",
                        zh: "当前 iOS 版本不支持 Apple 关键短信。"
                    )
                )
                publishSchedule()
                return
            }
            guard GuardianCriticalMessagingCapability.enabledForBuild else {
                try store.setCriticalMessagingUnavailable(
                    code: "buildNotConfigured",
                    message: GuardianL10n.text(
                        en: "Apple Critical Messaging is not enabled in this build; alert content is saved on this device.",
                        zh: "工程尚未启用 Apple 关键短信；告警内容已保存在本机。"
                    )
                )
                publishSchedule()
                return
            }
            guard #available(iOS 18.2, *) else { return }
            let gateway = GuardianCriticalMessagingGateway()
            let authorization = try await gateway.checkAuthorization(for: store.notificationContacts)
            guard epoch == generation, !Task.isCancelled else { return }
            try store.updateCriticalMessagingAuthorizations(authorization)

            // Apple only supports send(_:to:) while the app is backgrounded.
            guard UIApplication.shared.applicationState == .background else {
                publishSchedule()
                return
            }

            for candidate in store.readyCriticalMessageOperations() {
                guard epoch == generation, !Task.isCancelled else { return }
                guard let operation = try store.beginCriticalMessageAttempt(id: candidate.id) else { continue }
                try await GuardianCriticalMessageAttempt.perform(send: {
                    try await gateway.send(operation)
                }, complete: { result in
                    guard epoch == generation, !Task.isCancelled else { return }
                    switch result {
                    case .success(let accepted):
                        try store.completeCriticalMessageAttempt(
                            id: operation.id, accepted: accepted,
                            errorCode: accepted ? nil : "sendRejected",
                            errorMessage: accepted ? nil : GuardianL10n.text(
                                en: "The system did not accept this Critical Messaging request.",
                                zh: "系统没有接受这次关键短信发送请求。"
                            ),
                            retryable: !accepted)
                    case .failure(let error):
                        let classification = Self.classify(error)
                        try store.completeCriticalMessageAttempt(
                            id: operation.id, accepted: false,
                            errorCode: classification.code, errorMessage: classification.message,
                            retryable: classification.retryable)
                    }
                })
            }
            publishSchedule()
        } catch {
            guard epoch == generation, !Task.isCancelled else { return }
            NSLog("Critical Messaging processing failed (%@): %@", reason, GuardianCoreError.safeSummary(for: error))
            onUpdate?()
            publishSchedule()
        }
    }

    @MainActor
    private func publishSchedule() {
        onUpdate?()
        onNextActionDate?(store.nextCriticalMessageActionDate())
    }

    private static func classify(_ error: Error) -> (code: String, message: String, retryable: Bool) {
        guard #available(iOS 18.2, *), let messagingError = error as? MSCriticalMessagingError else {
            return (
                "unknown",
                GuardianL10n.format(
                    en: "Critical Messaging send failed (%@).",
                    zh: "关键短信发送失败（%@）。",
                    GuardianCoreError.safeSummary(for: error)
                ),
                true
            )
        }
        switch messagingError {
        case .notAuthorized:
            return (
                "notAuthorized",
                GuardianL10n.text(
                    en: "This family contact has not authorized Apple Critical Messaging.",
                    zh: "这位家人尚未授权接收 Apple 关键短信。"
                ),
                false
            )
        case .notSupported:
            return (
                "notSupported",
                GuardianL10n.text(
                    en: "This device or state does not support sending Apple Critical Messaging.",
                    zh: "当前设备或运行状态不支持发送 Apple 关键短信。"
                ),
                false
            )
        case .invalidAuthenticationRequest:
            return (
                "invalidAuthorization",
                GuardianL10n.text(
                    en: "Recipient authorization for Critical Messaging is invalid and must be re-requested.",
                    zh: "关键短信收件人授权无效，需要重新设置。"
                ),
                false
            )
        case .sendFailed:
            return (
                "sendFailed",
                GuardianL10n.text(
                    en: "Sending failed due to cellular network, SIM, phone number, or system rate limits.",
                    zh: "蜂窝网络、SIM 卡、号码或系统频率限制导致发送失败。"
                ),
                true
            )
        case .unknown:
            return (
                "unknown",
                GuardianL10n.text(
                    en: "Apple Critical Messaging returned an unknown error.",
                    zh: "Apple 关键短信返回未知错误。"
                ),
                true
            )
        @unknown default:
            return (
                "unknown",
                GuardianL10n.text(
                    en: "Apple Critical Messaging returned an unknown error.",
                    zh: "Apple 关键短信返回未知错误。"
                ),
                true
            )
        }
    }
}
