import Foundation
import CoreFoundation
import CoreLocation
import CoreMotion
import UserNotifications
import UIKit
import React

@objc(GuardianNative)
final class GuardianNativeModule: RCTEventEmitter {
    private var observing = false
    private var runtime: GuardianRuntime { GuardianRuntime.shared }
    private let storageProtectionQueue = DispatchQueue(label: "com.llingrui.iamhome.storage-protection")

    @objc(checkLocalStorage:resolver:rejecter:)
    func checkLocalStorage(_ request: [String: Any], resolver resolve: @escaping RCTPromiseResolveBlock,
                           rejecter reject: @escaping RCTPromiseRejectBlock) {
        let access: GuardianStorageIntegrity.Access
        do { access = try GuardianStorageIntegrity.Access(request) }
        catch {
            reject(
                "STORAGE_INTEGRITY_ERROR",
                GuardianL10n.bundleString(
                    "storage.invalid_check_request",
                    en: "Invalid local storage verification request.",
                    zh: "本机存储检查请求无效。"
                ),
                nil
            )
            return
        }
        let check: (Bool) -> Void = { authorized in
            self.storageProtectionQueue.async {
                do {
                    try GuardianStorageIntegrity.check(access, deletionAuthorized: authorized)
                    resolve("checked-v2")
                } catch is GuardianStorageIntegrity.IntegrityError {
                    reject(
                        "STORAGE_INTEGRITY_ERROR",
                        GuardianL10n.bundleString(
                            "storage.integrity_error",
                            en: "Local storage files are missing, corrupted, or inconsistent. Read or save could not be confirmed.",
                            zh: "本机存储文件缺失、损坏或不一致，未确认读取或保存成功。"
                        ),
                        nil
                    )
                } catch {
                    reject(
                        "STORAGE_PROTECTION_ERROR",
                        GuardianL10n.bundleString(
                            "storage.protection_error",
                            en: "Device data protection check did not complete. Unlock your iPhone and try again.",
                            zh: "本机数据保护检查未完成，请解锁设备后重试。"
                        ),
                        nil
                    )
                }
            }
        }
        if access.operation == .deletion {
            // A JS flag alone cannot bypass integrity checks. The user-confirmed
            // native deletion intent must already be durable before a repair write.
            DispatchQueue.main.async { check((try? self.runtime.requireStore().dataDeletionPending) == true) }
        } else {
            // Ordinary checks never bootstrap GuardianRuntime or request permissions.
            check(false)
        }
    }

    override static func requiresMainQueueSetup() -> Bool { true }
    override func constantsToExport() -> [AnyHashable: Any]! {
        [
            "appLanguage": GuardianL10n.appLanguage,
            "localeIdentifier": Locale.current.identifier
        ]
    }
    override func supportedEvents() -> [String] {
        ["GuardianEvent", "GuardianError", "GuardianMessagingUpdate", "GuardianLayoutMetrics"]
    }

    override func startObserving() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.observing = true
            self.runtime.onEvent = { [weak self] event in
                guard let self, self.observing else { return }
                self.sendEvent(withName: "GuardianEvent", body: event.toDictionary())
            }
            self.runtime.onError = { [weak self] error in
                guard let self, self.observing else { return }
                self.sendEvent(withName: "GuardianError", body: ["message": GuardianCoreError.safeSummary(for: error)])
            }
            self.runtime.onMessagingUpdate = { [weak self] in
                guard let self, self.observing else { return }
                self.sendEvent(withName: "GuardianMessagingUpdate", body: [:])
            }
            GuardianLayoutMetricsCenter.shared.onUpdate = { [weak self] snapshot in
                guard let self, self.observing else { return }
                self.sendEvent(withName: "GuardianLayoutMetrics", body: snapshot.toDictionary())
            }
        }
    }

    override func stopObserving() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.observing = false
            GuardianLayoutMetricsCenter.shared.onUpdate = nil
        }
    }

    @objc(getLayoutMetrics:rejecter:)
    func getLayoutMetrics(
        resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            if let rootView = self.activeWindowRootView() {
                GuardianLayoutMetricsCenter.shared.attach(to: rootView)
                GuardianLayoutMetricsCenter.shared.refresh(from: rootView)
            }
            resolve(GuardianLayoutMetricsCenter.shared.current.toDictionary())
        }
    }

    private func perform(_ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock,
                         operation: @escaping (GuardianRuntime) throws -> Any?) {
        DispatchQueue.main.async {
            do { resolve(try operation(self.runtime)) }
            catch {
                self.runtime.remember(error)
                reject("GUARDIAN_ERROR", GuardianCoreError.safeSummary(for: error), nil)
            }
        }
    }

    @objc(getPendingEvents:rejecter:)
    func getPendingEvents(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.flush()
            return try runtime.requireStore().pendingEvents.map { $0.toDictionary() }
        }
    }

    @objc(acknowledgeEvents:resolver:rejecter:)
    func acknowledgeEvents(ids: [String], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in try runtime.requireStore().acknowledge(Set(ids)); return nil }
    }

    @objc(getCurrentStatus:rejecter:)
    func getCurrentStatus(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            let store = try runtime.requireStore()
            return ["isGuardianOn": store.enabled, "isMonitoring": runtime.service?.isMonitoring ?? false,
                    "isGuardianPaused": store.userPaused,
                    "isInActiveWindow": store.enabled && store.activeWindow?.contains(Date()) == true,
                    "pendingEventCount": store.pendingEvents.count,
                    "dataDeletionPending": store.dataDeletionPending,
                    "monitoringMode": store.monitoringPolicy.mode.rawValue,
                    "riskHealth": store.riskState.dictionary,
                    "lastError": runtime.lastError.map { GuardianCoreError.safeSummary(for: $0) } ?? "",
                    "reliability": runtime.reliabilityDiagnostics] as [String: Any]
        }
    }

    @objc(startGuardian:resumePaused:resolver:rejecter:)
    func startGuardian(config: [String: Any], resumePaused: Bool, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            guard let raw = config["geofences"] as? [[String: Any]],
                  let rawContacts = config["contacts"] as? [[String: Any]],
                  let schedule = config["schedule"] as? [String: Any],
                  let threshold = schedule["noMotionThresholdMinutes"] as? NSNumber
            else { throw GuardianCoreError.invalidConfiguration }
            try runtime.requireService().start(
                geofences: raw.map { try GuardianGeofence(dictionary: $0) },
                noMotionThresholdMinutes: threshold.intValue,
                activeWindow: try GuardianActiveWindow(dictionary: schedule),
                notificationContacts: rawContacts.map { try GuardianNotificationContact(dictionary: $0) },
                monitoringPolicy: try GuardianMonitoringPolicy(dictionary: schedule),
                resumePaused: resumePaused
            )
            runtime.clearLastError()
            return nil
        }
    }

    @objc(stopGuardian:rejecter:)
    func stopGuardian(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().stop()
            runtime.clearLastError()
            return nil
        }
    }

    // The user confirms this destructive action in JS before invoking the bridge.
    // It cannot revoke an SMS already accepted by iOS or system permissions.
    @objc(clearLocalData:rejecter:)
    func clearLocalData(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.clearLocalData()
            return nil
        }
    }

    @objc(beginDataDeletion:rejecter:)
    func beginDataDeletion(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.beginDataDeletion()
            return nil
        }
    }

    @objc(setGeofences:resolver:rejecter:)
    func setGeofences(rawGeofences: [[String: Any]], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().setGeofences(rawGeofences.map { try GuardianGeofence(dictionary: $0) })
            runtime.clearLastError()
            return nil
        }
    }

    @objc(setNoMotionThresholdMinutes:resolver:rejecter:)
    func setNoMotionThresholdMinutes(value: NSNumber, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            guard value.doubleValue == Double(value.intValue),
                  CFGetTypeID(value) != CFBooleanGetTypeID()
            else { throw GuardianCoreError.invalidConfiguration }
            try runtime.requireService().setNoMotionThresholdMinutes(value.intValue)
            runtime.clearLastError()
            return nil
        }
    }

    @objc(setActiveWindow:resolver:rejecter:)
    func setActiveWindow(schedule: [String: Any], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().setActiveWindow(try GuardianActiveWindow(dictionary: schedule))
            runtime.clearLastError()
            return nil
        }
    }

    @objc(setMonitoringPolicy:resolver:rejecter:)
    func setMonitoringPolicy(schedule: [String: Any], resolver resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().setMonitoringPolicy(
                GuardianMonitoringPolicy(dictionary: schedule),
                activeWindow: GuardianActiveWindow(dictionary: schedule))
            runtime.processCriticalMessages(reason: "policy-change")
            runtime.clearLastError()
            return nil
        }
    }

    @objc(setNotificationContacts:resolver:rejecter:)
    func setNotificationContacts(rawContacts: [[String: Any]], resolver resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().setNotificationContacts(
                rawContacts.map { try GuardianNotificationContact(dictionary: $0) }
            )
            runtime.clearLastError()
            return nil
        }
    }

    @objc(getCriticalMessagingPreparation:rejecter:)
    func getCriticalMessagingPreparation(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            let store = try runtime.requireStore()
            _ = try store.reconcileCriticalMessages()
            return [
                "apiAvailable": GuardianCriticalMessagingCapability.apiAvailable,
                "buildConfigured": GuardianCriticalMessagingCapability.enabledForBuild,
                "automaticSendingEnabled": GuardianCriticalMessagingCapability.apiAvailable &&
                    GuardianCriticalMessagingCapability.enabledForBuild &&
                    store.monitoringPolicy.mode == .standard,
                "requiresBackgroundExecution": true,
                "readiness": runtime.messagingCoordinator?.readiness ?? "unavailable",
                "recipients": store.notificationContacts.sorted(by: { $0.priority < $1.priority }).map { $0.toDictionary() },
                "authorizations": store.criticalMessagingAuthorizations.map { $0.toDictionary() },
                "policy": GuardianCriticalMessagingPolicy.dictionary,
                "operations": store.criticalMessageOperations.map { $0.toDictionary() }
            ] as [String: Any]
        }
    }

    @objc(requestCriticalMessagingAuthorization:rejecter:)
    func requestCriticalMessagingAuthorization(
        resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            Task { @MainActor in
                do {
                    try await self.runtime.requestCriticalMessagingAuthorization()
                    resolve(nil)
                } catch {
                    self.runtime.remember(error)
                    reject("CRITICAL_MESSAGING_ERROR", GuardianCoreError.safeSummary(for: error), nil)
                }
            }
        }
    }

    @objc(refreshCriticalMessagingAuthorization:rejecter:)
    func refreshCriticalMessagingAuthorization(
        resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            Task { @MainActor in
                do {
                    try await self.runtime.refreshCriticalMessagingAuthorization()
                    resolve(nil)
                } catch {
                    self.runtime.remember(error)
                    reject("CRITICAL_MESSAGING_ERROR", GuardianCoreError.safeSummary(for: error), nil)
                }
            }
        }
    }

    @objc(getCurrentLocation:rejecter:)
    func getCurrentLocation(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            do {
                try self.runtime.requireService().requestCurrentLocation { result in
                    switch result {
                    case .success(let location):
                        let formatter = ISO8601DateFormatter()
                        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                        resolve([
                            "latitude": location.coordinate.latitude,
                            "longitude": location.coordinate.longitude,
                            "accuracy": location.horizontalAccuracy,
                            "timestamp": formatter.string(from: location.timestamp)
                        ])
                    case .failure(let error):
                        reject("LOCATION_ERROR", GuardianCoreError.safeSummary(for: error), nil)
                    }
                }
            } catch {
                reject("LOCATION_ERROR", GuardianCoreError.safeSummary(for: error), nil)
            }
        }
    }

    @objc(pickTime:title:resolver:rejecter:)
    func pickTime(
        _ initialTime: String,
        title: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        DispatchQueue.main.async {
            let parts = initialTime.split(separator: ":", omittingEmptySubsequences: false)
            guard parts.count == 2,
                  let hour = Int(parts[0]),
                  let minute = Int(parts[1]),
                  (0...23).contains(hour),
                  (0...59).contains(minute),
                  let initialDate = Calendar.autoupdatingCurrent.date(
                    bySettingHour: hour,
                    minute: minute,
                    second: 0,
                    of: Date()
                  ),
                  let presenter = self.activeViewController()
            else {
                reject(
                    "TIME_PICKER_ERROR",
                    GuardianL10n.bundleString("picker.open_failed", en: "Unable to open time picker.", zh: "无法打开时间选择器。"),
                    GuardianCoreError.invalidConfiguration
                )
                return
            }

            let controller = GuardianTimePickerViewController(
                heading: title,
                initialDate: initialDate
            )
            controller.onFinish = { [weak controller] date in
                controller?.dismiss(animated: true) {
                    guard let date else {
                        resolve(nil)
                        return
                    }
                    let components = Calendar.autoupdatingCurrent.dateComponents([.hour, .minute], from: date)
                    guard let hour = components.hour, let minute = components.minute else {
                        reject(
                            "TIME_PICKER_ERROR",
                            GuardianL10n.bundleString("picker.read_failed", en: "Unable to read selected time.", zh: "无法读取所选时间。"),
                            GuardianCoreError.invalidConfiguration
                        )
                        return
                    }
                    resolve(String(format: "%02d:%02d", hour, minute))
                }
            }
            controller.modalPresentationStyle = .pageSheet
            controller.isModalInPresentation = true
            if let sheet = controller.sheetPresentationController {
                sheet.detents = [.medium(), .large()]
                sheet.prefersGrabberVisible = true
                sheet.prefersEdgeAttachedInCompactHeight = true
                sheet.widthFollowsPreferredContentSizeWhenEdgeAttached = true
            }
            presenter.present(controller, animated: true)
        }
    }

    private func activeWindowRootView() -> UIView? {
        let scenes = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
        let ordered = scenes.filter { $0.activationState == .foregroundActive } +
            scenes.filter { $0.activationState == .foregroundInactive }
        let windows = ordered.flatMap(\.windows)
        let window = windows.first(where: \.isKeyWindow) ?? windows.first(where: { !$0.isHidden })
        return window?.rootViewController?.view
    }

    private func activeViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
        let ordered = scenes.filter { $0.activationState == .foregroundActive } +
            scenes.filter { $0.activationState == .foregroundInactive }
        let windows = ordered.flatMap(\.windows)
        guard let root = (windows.first(where: \.isKeyWindow) ?? windows.first(where: { !$0.isHidden }))?
            .rootViewController else { return nil }
        var current = root
        while true {
            if let presented = current.presentedViewController {
                current = presented
            } else if let navigation = current as? UINavigationController,
                      let visible = navigation.visibleViewController {
                current = visible
            } else if let tab = current as? UITabBarController,
                      let selected = tab.selectedViewController {
                current = selected
            } else {
                return current
            }
        }
    }

    @objc(sendSOS:rejecter:)
    func sendSOS(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.record(GuardianEvent(
                type: .sosSent,
                title: GuardianL10n.text(en: "Manual SOS Sent", zh: "主动求助"),
                description: GuardianL10n.text(
                    en: "SOS recorded on this device. Please contact family directly.",
                    zh: "已记录求助，请直接联系家人。"
                ),
                timestamp: Date(),
                source: "user"
            ))
            return nil
        }
    }

    // Request initiation is separate from reading the actual authorization state.
    @objc(requestPermissions:rejecter:)
    func requestPermissions(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().requestPermissions()
            return nil
        }
    }

    @objc(requestMotionPermission:rejecter:)
    func requestMotionPermission(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        perform(resolve, reject) { runtime in
            try runtime.requireService().requestMotionPermission()
            return nil
        }
    }

    @objc(getPermissions:rejecter:)
    func getPermissions(resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            DispatchQueue.main.async {
                do {
                    let authorization = try self.runtime.requireService().authorization
                    let location: String
                    switch authorization {
                    case .notDetermined: location = "notDetermined"
                    case .restricted: location = "restricted"
                    case .denied: location = "denied"
                    case .authorizedWhenInUse: location = "whenInUse"
                    case .authorizedAlways: location = "always"
                    @unknown default: location = "denied"
                    }
                    let locationAccuracy: String
                    if authorization == .authorizedWhenInUse || authorization == .authorizedAlways {
                        locationAccuracy = self.runtime.service?.accuracyAuthorization == .fullAccuracy ? "full" : "reduced"
                    } else {
                        locationAccuracy = "unknown"
                    }
                    let motion: String
                    switch CMPedometer.authorizationStatus() {
                    case .notDetermined: motion = "notDetermined"
                    case .restricted: motion = "restricted"
                    case .denied: motion = "denied"
                    case .authorized: motion = "authorized"
                    @unknown default: motion = "denied"
                    }
                    let notifications = settings.authorizationStatus == .notDetermined ? "notDetermined" : settings.authorizationStatus == .denied ? "denied" : "authorized"
                    let backgroundRefresh: String
                    switch UIApplication.shared.backgroundRefreshStatus {
                    case .available: backgroundRefresh = "available"
                    case .denied: backgroundRefresh = "denied"
                    case .restricted: backgroundRefresh = "restricted"
                    @unknown default: backgroundRefresh = "restricted"
                    }
                    resolve([
                        "location": location,
                        "locationAccuracy": locationAccuracy,
                        "motion": motion,
                        "notifications": notifications,
                        "backgroundRefresh": backgroundRefresh
                    ])
                } catch { reject("GUARDIAN_ERROR", GuardianCoreError.safeSummary(for: error), nil) }
            }
        }
    }
}

private final class GuardianTimePickerViewController: UIViewController {
    private let heading: String
    private let initialDate: Date
    private let picker = UIDatePicker()
    var onFinish: ((Date?) -> Void)?

    init(heading: String, initialDate: Date) {
        self.heading = heading
        self.initialDate = initialDate
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground

        let cancel = UIButton(type: .system)
        cancel.setTitle(
            GuardianL10n.bundleString("picker.cancel", en: "Cancel", zh: "取消"),
            for: .normal
        )
        cancel.titleLabel?.font = .preferredFont(forTextStyle: .body)
        cancel.addTarget(self, action: #selector(cancelSelection), for: .touchUpInside)

        let done = UIButton(type: .system)
        done.setTitle(
            GuardianL10n.bundleString("picker.done", en: "Done", zh: "完成"),
            for: .normal
        )
        done.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        done.addTarget(self, action: #selector(confirmSelection), for: .touchUpInside)

        let titleLabel = UILabel()
        titleLabel.font = .preferredFont(forTextStyle: .headline)
        titleLabel.text = heading
        titleLabel.textAlignment = .center

        let header = UIStackView(arrangedSubviews: [cancel, titleLabel, done])
        header.alignment = .center
        header.distribution = .equalCentering
        header.translatesAutoresizingMaskIntoConstraints = false

        picker.datePickerMode = .time
        picker.preferredDatePickerStyle = .wheels
        picker.date = initialDate
        picker.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(header)
        view.addSubview(picker)
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            header.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            cancel.widthAnchor.constraint(greaterThanOrEqualToConstant: 60),
            done.widthAnchor.constraint(greaterThanOrEqualToConstant: 60),
            picker.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 4),
            picker.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            picker.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            picker.bottomAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
        ])
    }

    @objc private func cancelSelection() {
        finish(with: nil)
    }

    @objc private func confirmSelection() {
        finish(with: picker.date)
    }

    private func finish(with date: Date?) {
        let completion = onFinish
        onFinish = nil
        completion?(date)
    }
}

struct GuardianLayoutRect: Equatable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    init(_ rect: CGRect) {
        x = rect.origin.x.isFinite ? Double(rect.origin.x) : 0
        y = rect.origin.y.isFinite ? Double(rect.origin.y) : 0
        width = rect.size.width.isFinite ? max(0, Double(rect.size.width)) : 0
        height = rect.size.height.isFinite ? max(0, Double(rect.size.height)) : 0
    }

    func toDictionary() -> [String: Any] {
        ["x": x, "y": y, "width": width, "height": height]
    }
}

struct GuardianLayoutInsets: Equatable {
    let top: Double
    let right: Double
    let bottom: Double
    let left: Double

    init(_ insets: UIEdgeInsets) {
        top = insets.top.isFinite ? max(0, Double(insets.top)) : 0
        right = insets.right.isFinite ? max(0, Double(insets.right)) : 0
        bottom = insets.bottom.isFinite ? max(0, Double(insets.bottom)) : 0
        left = insets.left.isFinite ? max(0, Double(insets.left)) : 0
    }

    func toDictionary() -> [String: Any] {
        ["top": top, "right": right, "bottom": bottom, "left": left]
    }
}

struct GuardianLayoutSnapshot: Equatable {
    let width: Double
    let height: Double
    let horizontalSizeClass: String
    let verticalSizeClass: String
    let safeAreaInsets: GuardianLayoutInsets
    let divisionRegions: [GuardianLayoutRect]
    let occlusionRegions: [GuardianLayoutRect]

    static let empty = GuardianLayoutSnapshot(
        width: 0,
        height: 0,
        horizontalSizeClass: "unspecified",
        verticalSizeClass: "unspecified",
        safeAreaInsets: GuardianLayoutInsets(.zero),
        divisionRegions: [],
        occlusionRegions: []
    )

    func toDictionary() -> [String: Any] {
        [
            "width": width,
            "height": height,
            "horizontalSizeClass": horizontalSizeClass,
            "verticalSizeClass": verticalSizeClass,
            "safeAreaInsets": safeAreaInsets.toDictionary(),
            "divisionRegions": divisionRegions.map { $0.toDictionary() },
            "occlusionRegions": occlusionRegions.map { $0.toDictionary() }
        ]
    }
}

final class GuardianLayoutMetricsCenter {
    static let shared = GuardianLayoutMetricsCenter()
    private(set) var current: GuardianLayoutSnapshot = .empty
    var onUpdate: ((GuardianLayoutSnapshot) -> Void)?
    private weak var observerView: GuardianLayoutMetricsObserverView?

    private init() {}

    func attach(to hostView: UIView) {
        assert(Thread.isMainThread)
        if let existing = observerView, existing.superview === hostView {
            refresh(from: existing)
            return
        }
        observerView?.removeFromSuperview()
        let observer = GuardianLayoutMetricsObserverView(frame: hostView.bounds)
        observer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        observer.isUserInteractionEnabled = false
        observer.backgroundColor = .clear
        observer.isAccessibilityElement = false
        observer.accessibilityElementsHidden = true
        hostView.addSubview(observer)
        observerView = observer
        refresh(from: observer)
    }

    func refresh(from view: UIView) {
        assert(Thread.isMainThread)
        let target = observerView?.superview === view ? observerView! : view
        let snapshot = Self.snapshot(for: target)
        guard snapshot != current else { return }
        current = snapshot
        onUpdate?(snapshot)
    }

    private static func sizeClassLabel(_ value: UIUserInterfaceSizeClass) -> String {
        switch value {
        case .compact: return "compact"
        case .regular: return "regular"
        case .unspecified: return "unspecified"
        @unknown default: return "unspecified"
        }
    }

    private static func snapshot(for view: UIView) -> GuardianLayoutSnapshot {
        let bounds = view.bounds
        var divisions: [GuardianLayoutRect] = []
        var occlusions: [GuardianLayoutRect] = []
        if #available(iOS 27.1, *) {
            // Querying reservedRegions inside layoutSubviews registers automatic observation
            // so UIKit re-lays out whenever the iPhone Duo folds, unfolds, or changes pose.
            divisions = view.reservedRegions(kind: .division)
                .filter { $0.isActive && !$0.frame.isEmpty }
                .map { GuardianLayoutRect($0.frame) }
            occlusions = view.reservedRegions(kind: .occlusion)
                .filter { $0.isActive && !$0.frame.isEmpty }
                .map { GuardianLayoutRect($0.frame) }
        }
        return GuardianLayoutSnapshot(
            width: bounds.width.isFinite ? max(0, Double(bounds.width)) : 0,
            height: bounds.height.isFinite ? max(0, Double(bounds.height)) : 0,
            horizontalSizeClass: sizeClassLabel(view.traitCollection.horizontalSizeClass),
            verticalSizeClass: sizeClassLabel(view.traitCollection.verticalSizeClass),
            safeAreaInsets: GuardianLayoutInsets(view.safeAreaInsets),
            divisionRegions: divisions,
            occlusionRegions: occlusions
        )
    }
}

private final class GuardianLayoutMetricsObserverView: UIView {
    override func layoutSubviews() {
        super.layoutSubviews()
        GuardianLayoutMetricsCenter.shared.refresh(from: self)
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        GuardianLayoutMetricsCenter.shared.refresh(from: self)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        GuardianLayoutMetricsCenter.shared.refresh(from: self)
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        GuardianLayoutMetricsCenter.shared.refresh(from: self)
    }
}
