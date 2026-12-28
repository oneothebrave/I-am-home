import CoreLocation
import CoreMotion
import UIKit

private enum GuardianActivityEvidence {
    case coreMotion(String)
    case pedometer(Int)
    case location(distanceMeters: Double, requiredMeters: Double)
    case visit

    var source: String {
        switch self {
        case .coreMotion: return "coreMotion"
        case .pedometer: return "pedometer"
        case .location: return "location"
        case .visit: return "visit"
        }
    }

    var title: String {
        switch self {
        case .coreMotion(let kind):
            return GuardianL10n.format(en: "Detected %@ activity", zh: "检测到%@活动", kind)
        case .pedometer:
            return GuardianL10n.text(en: "Continuous steps detected", zh: "检测到连续步数")
        case .location:
            return GuardianL10n.text(en: "Trusted location movement detected", zh: "检测到可信位置移动")
        case .visit:
            return GuardianL10n.text(en: "Place stay change detected", zh: "检测到地点停留变化")
        }
    }

    var detail: String {
        switch self {
        case .coreMotion(let kind):
            return GuardianL10n.format(
                en: "Motion & Fitness detected %@; inactivity timer reset.",
                zh: "运动与健身识别到%@，已重新计算停留时间。",
                kind
            )
        case .pedometer(let steps):
            return GuardianL10n.format(
                en: "Pedometer recorded %d new steps; inactivity timer reset.",
                zh: "计步器累计新增 %d 步，已重新计算停留时间。",
                steps
            )
        case .location(let distance, let required):
            return GuardianL10n.format(
                en: "Confirmed movement of ~%d m (exceeds %d m accuracy threshold).",
                zh: "定位确认移动约 %d 米，超过当前精度所需的 %d 米。",
                Int(distance.rounded()),
                Int(required.rounded())
            )
        case .visit:
            return GuardianL10n.text(
                en: "System recorded a place departure; inactivity timer reset.",
                zh: "系统记录到一次地点离开，已重新计算停留时间。"
            )
        }
    }
}

final class GuardianLocationService: NSObject, CLLocationManagerDelegate {
    private typealias LocationRequest = (Result<CLLocation, Error>) -> Void
    private let manager = CLLocationManager()
    private let activityManager = CMMotionActivityManager()
    private let pedometer = CMPedometer()
    private let store: GuardianEventStore
    private var geofencesById: [String: GuardianGeofence] = [:]
    private var homeRegionStates: [String: CLRegionState] = [:]
    private var previousLocation: CLLocation?
    // Keep a stationary anchor: successive small steps must accumulate into displacement.
    private var movementAnchor: CLLocation?
    private var locationRequest: LocationRequest?
    private var locationRequestTimeout: DispatchWorkItem?
    private var oneShotLocationPending = false
    private var oneShotLocationObservers: [(Bool) -> Void] = []
    private var inactivityTimer: Timer?
    private var riskTimer: Timer?
    private var activeWindowBoundaryTimer: Timer?
    private var monitoringRetry: DispatchWorkItem?
    private var lastAcceptedPedometerSteps = 0
    private var lastActivityRecordAt: Date?
    private var isRestoringMotionHistory = false
    private var restorationInProgress = false
    private var restorationLocationPending = false
    private var restorationSucceeded = true
    private var restorationObservers: [(Bool) -> Void] = []
    private var restorationBackgroundTask: UIBackgroundTaskIdentifier = .invalid
    private var isReceivingStandardLocations = false
    private var isReceivingMotion = false
    private var cachedLocationServicesEnabled = true
    private(set) var isMonitoring = false
    var onEvent: ((GuardianEvent) -> Void)?
    var onError: ((Error) -> Void)?
    var onLocationRecovered: (() -> Void)?
    var onBackgroundCheckNeeded: ((Date?) -> Void)?

    static func isTransientLocationError(_ error: Error) -> Bool {
        let nsError = error as NSError
        return nsError.domain == kCLErrorDomain &&
            nsError.code == CLError.Code.locationUnknown.rawValue
    }
    var authorization: CLAuthorizationStatus { manager.authorizationStatus }
    var accuracyAuthorization: CLAccuracyAuthorization { manager.accuracyAuthorization }

    init(store: GuardianEventStore) {
        self.store = store
        super.init()
        movementAnchor = store.movementAnchor?.location
        geofencesById = Dictionary(uniqueKeysWithValues: store.geofences.map { ($0.id, $0) })
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.distanceFilter = 50
        manager.pausesLocationUpdatesAutomatically = true
        manager.allowsBackgroundLocationUpdates = hasBackgroundMode
        manager.showsBackgroundLocationIndicator = false
        if let cachedLocation = manager.location,
           GuardianLocationPolicy.accepts(cachedLocation) {
            previousLocation = cachedLocation
        }
        UIDevice.current.isBatteryMonitoringEnabled = true
        for notification in [UIDevice.batteryLevelDidChangeNotification,
                             UIDevice.batteryStateDidChangeNotification,
                             UIApplication.backgroundRefreshStatusDidChangeNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(handleRiskSignal),
                name: notification, object: nil)
        }
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleSignificantTimeChange),
            name: UIApplication.significantTimeChangeNotification,
            object: nil
        )
        refreshLocationServicesEnabled(reevaluateIfChanged: false)
    }

    private func refreshLocationServicesEnabled(reevaluateIfChanged: Bool = true) {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let enabled = CLLocationManager.locationServicesEnabled()
            DispatchQueue.main.async {
                guard let self else { return }
                let changed = self.cachedLocationServicesEnabled != enabled
                self.cachedLocationServicesEnabled = enabled
                if changed && reevaluateIfChanged && self.store.enabled {
                    self.evaluateRisks(at: Date())
                }
            }
        }
    }

    deinit {
        riskTimer?.invalidate()
        monitoringRetry?.cancel()
        NotificationCenter.default.removeObserver(self)
    }

    private var hasBackgroundMode: Bool {
        (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("location") == true
    }

    private var homeGeofences: [GuardianGeofence] {
        store.geofences.filter { $0.kind == "home" }
    }

    func requestPermissions() throws {
        guard Bundle.main.object(forInfoDictionaryKey: "NSLocationWhenInUseUsageDescription") != nil,
              Bundle.main.object(forInfoDictionaryKey: "NSLocationAlwaysAndWhenInUseUsageDescription") != nil else { throw GuardianCoreError.missingPermissions }
        if authorization == .notDetermined { manager.requestWhenInUseAuthorization() }
        else if authorization == .authorizedWhenInUse { manager.requestAlwaysAuthorization() }
    }

    func requestMotionPermission() throws {
        guard Bundle.main.object(forInfoDictionaryKey: "NSMotionUsageDescription") != nil else {
            throw GuardianCoreError.missingPermissions
        }
        let now = Date()
        if CMMotionActivityManager.isActivityAvailable() {
            activityManager.queryActivityStarting(from: now.addingTimeInterval(-1), to: now, to: .main) { _, _ in }
        } else if CMPedometer.isStepCountingAvailable() {
            pedometer.queryPedometerData(from: now.addingTimeInterval(-1), to: now) { _, _ in }
        } else {
            throw GuardianCoreError.unavailable
        }
    }

    func start(
        geofences: [GuardianGeofence],
        noMotionThresholdMinutes: Int,
        activeWindow: GuardianActiveWindow,
        notificationContacts: [GuardianNotificationContact],
        monitoringPolicy: GuardianMonitoringPolicy,
        resumePaused: Bool = false
    ) throws {
        guard authorization == .authorizedAlways else { throw GuardianCoreError.missingPermissions }
        guard accuracyAuthorization == .fullAccuracy else { throw GuardianCoreError.missingPreciseLocation }
        guard hasBackgroundMode else { throw GuardianCoreError.missingBackgroundMode }
        guard CLLocationManager.significantLocationChangeMonitoringAvailable(), CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { throw GuardianCoreError.unavailable }
        guard !geofences.isEmpty else { throw GuardianCoreError.invalidConfiguration }
        try validateSupported(geofences)
        try monitoringPolicy.validate()
        if monitoringPolicy.mode == .standard {
            try validateStandardMode(geofences: geofences, contacts: notificationContacts)
        }
        try store.configure(
            enabled: true,
            geofences: geofences,
            noMotionThresholdMinutes: noMotionThresholdMinutes,
            activeWindow: activeWindow,
            notificationContacts: notificationContacts,
            monitoringPolicy: monitoringPolicy,
            userPaused: resumePaused ? false : nil
        )
        restore()
    }

    func stop() throws {
        // Persist the stop before cancelling an in-flight fix; its completion must
        // not create a location-failure alert as a side effect of an intentional pause.
        try store.configure(enabled: false, geofences: store.geofences, userPaused: true)
        riskTimer?.invalidate()
        riskTimer = nil
        stopMonitoring()
        try store.setMovementAnchor(nil)
        try store.setInactivity(GuardianInactivityState())
        scheduleBackgroundCheck(after: Date())
    }

    func setGeofences(_ geofences: [GuardianGeofence]) throws {
        try validateSupported(geofences)
        if store.monitoringPolicy.mode == .standard && !geofences.contains(where: { $0.kind == "home" }) {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(
                    en: "Live Mode requires a Home place. Switch back to Test Mode first.",
                    zh: "正式模式下不能移除唯一的“家”地点，请先切回测试模式。"
                )
            )
        }
        try store.configure(enabled: store.enabled, geofences: geofences)
        geofencesById = Dictionary(uniqueKeysWithValues: geofences.map { ($0.id, $0) })
        if store.enabled { restore() }
    }

    func setNoMotionThresholdMinutes(_ value: Int) throws {
        var policy = store.monitoringPolicy
        policy.noMotionThresholdMinutes = value
        guard let window = store.activeWindow else { throw GuardianCoreError.invalidConfiguration }
        try setMonitoringPolicy(policy, activeWindow: window)
    }

    func clearLocalData() throws {
        // Disable and erase atomically before cancellation invokes any callbacks.
        try store.clearLocalData()
        riskTimer?.invalidate()
        riskTimer = nil
        stopMonitoring()
        geofencesById = [:]
        lastActivityRecordAt = nil
        finishRestoration(success: false)
    }

    func beginDataDeletion() throws {
        try store.beginDataDeletion()
        riskTimer?.invalidate()
        riskTimer = nil
        stopMonitoring()
        finishRestoration(success: false)
    }

    private func validateStandardMode(geofences: [GuardianGeofence],
                                      contacts: [GuardianNotificationContact]) throws {
        guard geofences.contains(where: { $0.kind == "home" }) else {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(en: "Please add a real Home place first.", zh: "请先添加真实的“家”地点。")
            )
        }
        guard !contacts.isEmpty else {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(en: "Please add at least one family contact first.", zh: "请先添加至少一位家人联系方式。")
            )
        }
        guard CLLocationManager.locationServicesEnabled(), authorization == .authorizedAlways else {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(en: "Please set Location permission to Always Allow first.", zh: "请先把定位权限设为“始终允许”。")
            )
        }
        guard accuracyAuthorization == .fullAccuracy else {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(en: "Please enable Precise Location first.", zh: "请先开启精确位置。")
            )
        }
        guard UIApplication.shared.backgroundRefreshStatus == .available, hasBackgroundMode else {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(en: "Please enable Background App Refresh first.", zh: "请先开启后台 App 刷新。")
            )
        }
    }

    func setMonitoringPolicy(_ policy: GuardianMonitoringPolicy,
                             activeWindow: GuardianActiveWindow) throws {
        try policy.validate()
        if policy.mode == .standard && store.monitoringPolicy.mode != .standard {
            try validateStandardMode(geofences: store.geofences, contacts: store.notificationContacts)
            if store.enabled {
                let registered = manager.monitoredRegions.compactMap { $0 as? CLCircularRegion }
                guard store.geofences.allSatisfy({ fence in registered.contains(where: fence.matches) }) else {
                    throw GuardianCoreError.standardModeRequirementsNotMet(
                        GuardianL10n.text(
                            en: "Monitored places have not finished syncing with system geofences. Please try again.",
                            zh: "守护地点尚未完成系统围栏注册，请稍后重试。"
                        )
                    )
                }
            }
        }
        let changed = policy != store.monitoringPolicy || activeWindow != store.activeWindow
        try store.setMonitoringPolicy(policy, activeWindow: activeWindow)
        guard changed else { return }
        if store.enabled { restore(forceMotionHistoryReplay: true) }
        scheduleBackgroundCheck(after: Date())
    }

    func setActiveWindow(_ value: GuardianActiveWindow) throws {
        let changed = try store.setActiveWindow(value)
        guard store.enabled else { return }
        synchronizeActiveWindow(at: Date(), resetActivePeriod: changed)
        scheduleBackgroundCheck(after: Date())
    }

    func setNotificationContacts(_ contacts: [GuardianNotificationContact]) throws {
        if store.monitoringPolicy.mode == .standard && contacts.isEmpty {
            throw GuardianCoreError.standardModeRequirementsNotMet(
                GuardianL10n.text(
                    en: "Live Mode requires at least one family contact. Switch back to Test Mode first.",
                    zh: "正式模式下至少需要保留一位家人，请先切回测试模式。"
                )
            )
        }
        try store.setNotificationContacts(contacts)
    }

    func requestCurrentLocation(completion: @escaping (Result<CLLocation, Error>) -> Void) throws {
        guard CLLocationManager.locationServicesEnabled() else { throw GuardianCoreError.unavailable }
        guard authorization == .authorizedWhenInUse || authorization == .authorizedAlways else {
            throw GuardianCoreError.missingPermissions
        }
        guard accuracyAuthorization == .fullAccuracy else { throw GuardianCoreError.missingPreciseLocation }
        guard locationRequest == nil else { throw GuardianCoreError.locationRequestInProgress }

        locationRequest = completion
        beginOneShotLocation(highAccuracy: true)
    }

    private func validateSupported(_ fences: [GuardianGeofence]) throws {
        try GuardianGeofence.validate(fences)
        guard fences.allSatisfy({ $0.radiusMeters <= manager.maximumRegionMonitoringDistance }) else { throw GuardianCoreError.invalidConfiguration }
    }

    func restore(
        forceMotionHistoryReplay: Bool = false,
        completion: ((Bool) -> Void)? = nil
    ) {
        if let completion { restorationObservers.append(completion) }
        if store.dataDeletionPending {
            stopMonitoring()
            finishRestoration(success: false)
            return
        }
        guard reconcileClock(at: Date()) else {
            finishRestoration(success: false)
            return
        }
        if store.enabled && riskTimer == nil {
            riskTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
                self?.evaluateRisks(at: Date())
            }
        }
        guard store.enabled, authorization == .authorizedAlways,
              accuracyAuthorization == .fullAccuracy, hasBackgroundMode else {
            restorationSucceeded = false
            stopMonitoring()
            evaluateRisks(at: Date())
            finishRestoration(success: false)
            return
        }

        geofencesById = Dictionary(uniqueKeysWithValues: store.geofences.map { ($0.id, $0) })
        reconcileMonitoredRegions()
        manager.startMonitoringSignificantLocationChanges()
        manager.startMonitoringVisits()
        isMonitoring = true

        if restorationInProgress {
            if forceMotionHistoryReplay, store.inactivity.homePresence == .away {
                startMotionUpdates(forceHistoryReplay: true)
            }
            scheduleBackgroundCheck(after: Date())
            return
        }

        restorationInProgress = true
        restorationSucceeded = true
        restorationLocationPending = true
        beginRestorationBackgroundTaskIfNeeded()
        synchronizeActiveWindow(at: Date())
        if forceMotionHistoryReplay, store.inactivity.homePresence == .away {
            startMotionUpdates(forceHistoryReplay: true)
        }
        beginOneShotLocation(highAccuracy: false) { [weak self] success in
            guard let self else { return }
            self.restorationLocationPending = false
            self.restorationSucceeded = self.restorationSucceeded && success
            self.finishRestorationIfReady()
        }
        finishRestorationIfReady()
    }

    func performReliabilityCheck(completion: @escaping (Bool) -> Void) {
        restore(forceMotionHistoryReplay: true, completion: completion)
    }

    private func reconcileMonitoredRegions() {
        let desired = Dictionary(uniqueKeysWithValues: store.geofences.map { ($0.id, $0) })
        let existing = manager.monitoredRegions.compactMap { $0 as? CLCircularRegion }
        var reusableIds = Set<String>()

        for region in existing {
            if let fence = desired[region.identifier], fence.matches(region) {
                reusableIds.insert(region.identifier)
            } else {
                manager.stopMonitoring(for: region)
            }
        }
        for fence in store.geofences where !reusableIds.contains(fence.id) {
            manager.startMonitoring(for: fence.region())
        }

        let homeIds = Set(homeGeofences.map(\.id))
        homeRegionStates = homeRegionStates.filter { homeIds.contains($0.key) }
        for region in manager.monitoredRegions {
            if homeIds.contains(region.identifier) { manager.requestState(for: region) }
        }
        for fence in homeGeofences where !manager.monitoredRegions.contains(where: { $0.identifier == fence.id }) {
            manager.requestState(for: fence.region())
        }
    }

    private func stopMonitoring() {
        monitoringRetry?.cancel()
        monitoringRetry = nil
        activeWindowBoundaryTimer?.invalidate()
        activeWindowBoundaryTimer = nil
        if oneShotLocationPending {
            finishOneShotLocation(.failure(GuardianCoreError.unavailable))
        }
        stopAwayTracking()
        manager.stopMonitoringSignificantLocationChanges()
        manager.stopMonitoringVisits()
        manager.monitoredRegions.forEach { manager.stopMonitoring(for: $0) }
        isMonitoring = false
        previousLocation = nil
        movementAnchor = nil
        homeRegionStates = [:]
        onBackgroundCheckNeeded?(nil)
    }

    private func startAwayTracking() {
        guard isMonitoring, !homeGeofences.isEmpty, isWithinActiveWindow(at: Date()) else { return }
        if !isReceivingStandardLocations {
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 10
            manager.pausesLocationUpdatesAutomatically = false
            manager.startUpdatingLocation()
            isReceivingStandardLocations = true
        }
        startMotionUpdates()
        if inactivityTimer == nil {
            inactivityTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
                self?.evaluateInactivity(at: Date())
            }
        }
    }

    private func stopAwayTracking() {
        inactivityTimer?.invalidate()
        inactivityTimer = nil
        if isReceivingStandardLocations {
            manager.stopUpdatingLocation()
            isReceivingStandardLocations = false
        }
        manager.pausesLocationUpdatesAutomatically = true
        activityManager.stopActivityUpdates()
        pedometer.stopUpdates()
        isReceivingMotion = false
        if isRestoringMotionHistory {
            isRestoringMotionHistory = false
            finishMotionHistory(success: false)
        }
        lastAcceptedPedometerSteps = 0
    }

    private func startMotionUpdates(forceHistoryReplay: Bool = false) {
        let shouldStartLiveUpdates = !isReceivingMotion
        if shouldStartLiveUpdates {
            isReceivingMotion = true
            if CMMotionActivityManager.isActivityAvailable() {
                activityManager.startActivityUpdates(to: .main) { [weak self] activity in
                    guard let activity else { return }
                    self?.handleMotionActivity(activity)
                }
            }
            if CMPedometer.isStepCountingAvailable() {
                lastAcceptedPedometerSteps = 0
                pedometer.startUpdates(from: Date()) { [weak self] data, _ in
                    guard let self, let data else { return }
                    DispatchQueue.main.async {
                        let steps = data.numberOfSteps.intValue
                        guard GuardianLocationPolicy.indicatesPedometerMovement(
                            totalSteps: steps,
                            lastAcceptedSteps: self.lastAcceptedPedometerSteps
                        ) else { return }
                        let delta = steps - self.lastAcceptedPedometerSteps
                        self.lastAcceptedPedometerSteps = steps
                        self.observeMovement(at: data.endDate, evidence: .pedometer(delta))
                    }
                }
            }
        }
        guard shouldStartLiveUpdates || forceHistoryReplay else { return }
        replayMotionHistory()
    }

    private func replayMotionHistory() {
        guard !isRestoringMotionHistory else { return }
        let now = Date()
        guard CMMotionActivityManager.isActivityAvailable() else {
            finishMotionHistory(success: true)
            return
        }
        let start = [store.inactivity.awaySince, store.inactivity.lastMovementAt, store.activeInactivityIncidentAt]
            .compactMap { $0 }
            .max()
            .map { max($0, now.addingTimeInterval(-7 * 24 * 60 * 60)) } ?? now
        guard start < now else {
            finishMotionHistory(success: true)
            return
        }
        isRestoringMotionHistory = true
        activityManager.queryActivityStarting(from: start, to: now, to: .main) { [weak self] activities, error in
            guard let self else { return }
            guard self.isReceivingMotion else {
                self.isRestoringMotionHistory = false
                self.finishMotionHistory(success: false)
                return
            }
            activities?.sorted(by: { $0.startDate < $1.startDate }).forEach {
                self.handleMotionActivity($0)
            }
            self.isRestoringMotionHistory = false
            self.finishMotionHistory(success: error == nil)
        }
    }

    private func handleMotionActivity(_ activity: CMMotionActivity) {
        guard activity.confidence != .low,
              activity.walking || activity.running || activity.cycling || activity.automotive else { return }
        let kind = activity.walking
            ? GuardianL10n.text(en: "walking", zh: "步行")
            : activity.running
                ? GuardianL10n.text(en: "running", zh: "跑步")
                : activity.cycling
                    ? GuardianL10n.text(en: "cycling", zh: "骑行")
                    : GuardianL10n.text(en: "driving", zh: "乘车")
        observeMovement(at: activity.startDate, evidence: .coreMotion(kind))
    }

    private func isWithinActiveWindow(at date: Date) -> Bool {
        store.activeWindow?.contains(date) == true
    }

    private func synchronizeActiveWindow(at date: Date, resetActivePeriod: Bool = false,
                                         trustedLocationAt: Date? = nil) {
        defer { evaluateRisks(at: date, trustedLocationAt: trustedLocationAt,
                              deferLocation: restorationLocationPending) }
        scheduleNextActiveWindowBoundary(after: date)
        guard isMonitoring, let activeWindow = store.activeWindow,
              activeWindow.contains(date),
              let periodStart = activeWindow.periodStart(containing: date)
        else {
            var state = store.inactivity
            state.suspendAwayTracking()
            if state != store.inactivity { _ = persist(state) }
            if state.homePresence == .away && store.hasUnresolvedInactivityIncident {
                inactivityTimer?.invalidate()
                inactivityTimer = nil
                if isReceivingStandardLocations {
                    manager.stopUpdatingLocation()
                    isReceivingStandardLocations = false
                }
                manager.pausesLocationUpdatesAutomatically = true
                startMotionUpdates()
            } else {
                stopAwayTracking()
            }
            scheduleBackgroundCheck(after: date)
            return
        }

        var state = store.inactivity
        if resetActivePeriod { state.suspendAwayTracking() }
        state.resumeAwayTracking(noEarlierThan: resetActivePeriod ? date : periodStart)
        if state != store.inactivity, !persist(state) { return }
        if state.homePresence == .away { startAwayTracking() }
        else { stopAwayTracking() }
        scheduleBackgroundCheck(after: date)
    }

    private func scheduleNextActiveWindowBoundary(after date: Date) {
        activeWindowBoundaryTimer?.invalidate()
        activeWindowBoundaryTimer = nil
        guard isMonitoring, let boundary = store.activeWindow?.nextBoundary(after: date) else { return }
        let timer = Timer(fire: boundary, interval: 0, repeats: false) { [weak self] _ in
            self?.synchronizeActiveWindow(at: Date())
        }
        RunLoop.main.add(timer, forMode: .common)
        activeWindowBoundaryTimer = timer
    }

    private func scheduleBackgroundCheck(after date: Date) {
        guard store.enabled else {
            onBackgroundCheckNeeded?(nil)
            return
        }
        let boundary = store.activeWindow?.nextBoundary(after: date)
        let inactivityDue = isMonitoring && isWithinActiveWindow(at: date)
            ? store.inactivity.nextEvaluationDate(thresholdMinutes: store.noMotionThresholdMinutes)
            : nil
        let locationDue = store.riskState.nextEvaluationDate(policy: store.monitoringPolicy, after: date)
        // An opportunistic battery recheck, not a guaranteed periodic background timer.
        onBackgroundCheckNeeded?([boundary, inactivityDue, locationDue, date.addingTimeInterval(15 * 60)]
            .compactMap { $0 }.min())
    }

    private func beginOneShotLocation(
        highAccuracy: Bool,
        observer: ((Bool) -> Void)? = nil
    ) {
        if let observer { oneShotLocationObservers.append(observer) }
        if highAccuracy { manager.desiredAccuracy = kCLLocationAccuracyBest }
        guard !oneShotLocationPending else { return }

        oneShotLocationPending = true
        let timeout = DispatchWorkItem { [weak self] in
            self?.finishOneShotLocation(.failure(GuardianCoreError.locationTimedOut))
        }
        locationRequestTimeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: timeout)
        manager.requestLocation()
    }

    private func finishOneShotLocation(_ result: Result<CLLocation, Error>) {
        guard oneShotLocationPending else { return }
        oneShotLocationPending = false
        locationRequestTimeout?.cancel()
        locationRequestTimeout = nil
        manager.desiredAccuracy = isReceivingStandardLocations ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters

        let request = locationRequest
        locationRequest = nil
        let observers = oneShotLocationObservers
        oneShotLocationObservers = []
        request?(result)
        let success = (try? result.get()) != nil
        if !success { evaluateRisks(at: Date(), locationFailed: true) }
        observers.forEach { $0(success) }
    }

    private func finishMotionHistory(success: Bool) {
        if restorationInProgress { restorationSucceeded = restorationSucceeded && success }
        finishRestorationIfReady()
    }

    private func finishRestorationIfReady() {
        guard restorationInProgress, !restorationLocationPending, !isRestoringMotionHistory else {
            return
        }
        evaluateInactivity(at: Date())
        evaluateRisks(at: Date())
        scheduleBackgroundCheck(after: Date())
        finishRestoration(success: restorationSucceeded)
    }

    private func finishRestoration(success: Bool) {
        restorationInProgress = false
        restorationLocationPending = false
        endRestorationBackgroundTask()
        if success && isMonitoring && store.riskState.locationReason == nil {
            onLocationRecovered?()
        }
        let observers = restorationObservers
        restorationObservers = []
        observers.forEach { $0(success) }
    }

    private func beginRestorationBackgroundTaskIfNeeded() {
        guard restorationBackgroundTask == .invalid,
              UIApplication.shared.applicationState == .background else { return }
        restorationBackgroundTask = UIApplication.shared.beginBackgroundTask(
            withName: "Restore on-device guardian"
        ) { [weak self] in
            DispatchQueue.main.async {
                self?.endRestorationBackgroundTask()
            }
        }
    }

    private func endRestorationBackgroundTask() {
        guard restorationBackgroundTask != .invalid else { return }
        let identifier = restorationBackgroundTask
        restorationBackgroundTask = .invalid
        UIApplication.shared.endBackgroundTask(identifier)
    }

    private func updateHomePresence(
        outsideHome: Bool,
        at date: Date,
        trustedLocation: CLLocation? = nil,
        emitReturnEvent: Bool = true
    ) {
        guard reconcileClock(at: Date()) else { return }
        guard !homeGeofences.isEmpty else { return }
        if let trustedLocation {
            guard store.inactivity.lastTrustedLocationAt.map({ trustedLocation.timestamp >= $0 }) ?? true
            else { return }
        }
        var state = store.inactivity
        let returnedHome = !outsideHome && state.homePresence == .away
        if let trustedLocation {
            state.observeTrustedLocation(outsideHome: outsideHome, at: trustedLocation.timestamp)
        } else {
            state.observeRegionPresence(outsideHome: outsideHome, at: date)
        }
        guard persist(state) else { return }
        if returnedHome && emitReturnEvent {
            let isTrustedGPS = trustedLocation != nil
            let event = GuardianEvent(
                type: .returnHome,
                title: GuardianL10n.text(en: "Returned to Home Area", zh: "回到家的范围"),
                description: isTrustedGPS
                    ? GuardianL10n.text(en: "Location confirmed return within the Home area.", zh: "定位已确认回到家的守护范围。")
                    : GuardianL10n.text(en: "Geofence reported entry into the Home area.", zh: "围栏提示已进入家的守护范围。"),
                timestamp: trustedLocation?.timestamp ?? date,
                source: isTrustedGPS ? "location" : "geofence",
                location: trustedLocation,
                locationLabel: GuardianL10n.text(en: "Within Home area", zh: "家的范围内"),
                isTest: store.monitoringPolicy.mode == .test
            )
            onEvent?(event)
        }
        synchronizeActiveWindow(at: Date(), trustedLocationAt: trustedLocation?.timestamp)
        scheduleBackgroundCheck(after: Date())
    }

    @discardableResult
    private func observeMovement(
        at date: Date,
        evidence: GuardianActivityEvidence,
        location: CLLocation? = nil
    ) -> Bool {
        let now = Date()
        guard date <= now.addingTimeInterval(5), reconcileClock(at: now) else { return false }
        let withinWindow = isWithinActiveWindow(at: now)
        guard withinWindow || store.hasUnresolvedInactivityIncident else {
            synchronizeActiveWindow(at: now)
            return false
        }
        var state = store.inactivity
        if state.alertEmittedAt == nil { state.alertEmittedAt = store.activeInactivityIncidentAt }
        let resolvedAlert = state.observeMovement(at: date)
        guard state != store.inactivity else { return false }
        if evidence.source != "location", let previousLocation,
           GuardianLocationPolicy.accepts(previousLocation) {
            movementAnchor = previousLocation
            do { try store.setMovementAnchor(GuardianMovementAnchor(previousLocation)) }
            catch { onError?(error) }
        }
        let shouldRecord = resolvedAlert || (withinWindow && !isRestoringMotionHistory &&
            (lastActivityRecordAt.map { date.timeIntervalSince($0) >= 5 * 60 } ?? true))
        if shouldRecord {
            let event = GuardianEvent(
                type: .motionDetected,
                title: resolvedAlert
                    ? GuardianL10n.text(en: "Activity Detected Again", zh: "重新检测到活动")
                    : evidence.title,
                description: evidence.detail,
                timestamp: date,
                source: evidence.source,
                location: location,
                batteryLevel: UIDevice.current.batteryLevel,
                locationLabel: GuardianL10n.text(en: "Away from home", zh: "家外"),
                isTest: store.monitoringPolicy.mode == .test
            )
            guard persist(state, with: event) else { return false }
            lastActivityRecordAt = date
            onEvent?(event)
            if !withinWindow && resolvedAlert { synchronizeActiveWindow(at: Date()) }
            else { scheduleBackgroundCheck(after: Date()) }
            return resolvedAlert
        }
        guard persist(state) else { return false }
        scheduleBackgroundCheck(after: Date())
        return false
    }

    private func evaluateInactivity(at date: Date) {
        guard reconcileClock(at: date) else { return }
        guard isMonitoring, !homeGeofences.isEmpty else { return }
        guard isWithinActiveWindow(at: date) else {
            synchronizeActiveWindow(at: date)
            return
        }
        guard !isRestoringMotionHistory, !restorationLocationPending else { return }
        guard !store.hasUnresolvedInactivityIncident else { return }
        var state = store.inactivity
        guard state.evaluate(at: date, thresholdMinutes: store.noMotionThresholdMinutes) else { return }
        let minutes = store.noMotionThresholdMinutes
        let riskLocation = recentTrustedLocation(at: date)
        let riskPlace = riskLocation.flatMap { guardianPlaceName(for: $0) }
            ?? GuardianL10n.text(en: "Outside monitored places", zh: "守护地点外")
        let event = GuardianEvent(
            type: .noMotionForLongTime,
            title: GuardianL10n.text(en: "Prolonged Inactivity Away From Home", zh: "在家外长时间没有明显移动"),
            description: GuardianL10n.format(
                en: "No significant movement detected away from home for about %d minutes. Family should check in soon.",
                zh: "手机在家以外已连续约%d分钟没有检测到明显活动，建议家人尽快联系确认。",
                minutes
            ),
            timestamp: date,
            source: "motion",
            location: riskLocation,
            batteryLevel: UIDevice.current.batteryLevel,
            locationLabel: riskPlace,
            isTest: store.monitoringPolicy.mode == .test
        )
        var criticalMessages = GuardianCriticalMessageOperation.prepare(
            for: event,
            contacts: store.notificationContacts,
            thresholdMinutes: minutes
        )
        for index in criticalMessages.indices {
            criticalMessages[index].detectionContext = UIApplication.shared.applicationState == .background ? "background" :
                (restorationInProgress ? "restoration" : "foreground")
        }
        guard persist(state, with: event, criticalMessages: criticalMessages) else { return }
        onEvent?(event)
        scheduleBackgroundCheck(after: date)
    }

    private func recentTrustedLocation(at date: Date) -> CLLocation? {
        guard let location = previousLocation,
              abs(date.timeIntervalSince(location.timestamp)) <= 15 * 60,
              location.horizontalAccuracy.isFinite,
              (0...100).contains(location.horizontalAccuracy) else { return nil }
        return location
    }

    @objc private func handleRiskSignal() {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { [weak self] in self?.handleRiskSignal() }
            return
        }
        evaluateRisks(at: Date())
    }

    @discardableResult
    private func evaluateRisks(at date: Date, trustedLocationAt: Date? = nil,
                               locationFailed: Bool = false, deferLocation: Bool = false) -> Bool {
        guard store.enabled else { return true }
        let blocker: GuardianLocationRiskReason?
        if !cachedLocationServicesEnabled { blocker = .locationServicesDisabled }
        else if authorization != .authorizedAlways { blocker = .locationPermissionDisabled }
        else if accuracyAuthorization != .fullAccuracy { blocker = .preciseLocationDisabled }
        else if UIApplication.shared.backgroundRefreshStatus != .available { blocker = .backgroundRefreshDisabled }
        else { blocker = nil }
        // Let a restore's fresh-fix attempt finish before judging an old GPS timestamp.
        if (deferLocation || restorationLocationPending) && blocker == nil &&
            trustedLocationAt == nil && !locationFailed { return true }
        let level = UIDevice.current.batteryLevel
        let battery = level.isFinite && (0...1).contains(level) ? Int((level * 100).rounded()) : nil
        let charging: Bool?
        switch UIDevice.current.batteryState {
        case .charging, .full: charging = true
        case .unplugged: charging = false
        default: charging = nil
        }
        let check = GuardianRiskCheck(date: date, enabled: store.enabled,
            homePresence: store.inactivity.homePresence,
            expectsLocation: store.inactivity.homePresence != .home && isWithinActiveWindow(at: date),
            locationBlocker: blocker, batteryLevel: battery, isCharging: charging,
            trustedLocationAt: trustedLocationAt, locationFailed: locationFailed,
            activePeriodStart: store.activeWindow?.periodStart(containing: date))
        do {
            let context = restorationInProgress ? "restoration" :
                (UIApplication.shared.applicationState == .background ? "background" : "foreground")
            let events = try store.evaluateRisks(check, detectionContext: context)
            events.forEach { onEvent?($0) }
            scheduleBackgroundCheck(after: date)
            return true
        } catch {
            onError?(error)
            return false
        }
    }

    private func guardianPlaceName(for location: CLLocation) -> String? {
        store.geofences
            .filter { $0.kind != "home" }
            .map { fence in
                (fence, CLLocation(latitude: fence.center.latitude, longitude: fence.center.longitude)
                    .distance(from: location))
            }
            .filter { fence, distance in
                distance <= fence.radiusMeters + max(0, location.horizontalAccuracy)
            }
            .min(by: { $0.1 < $1.1 })?
            .0.name
    }

    @discardableResult
    private func persist(_ state: GuardianInactivityState) -> Bool {
        do {
            try store.setInactivity(state)
            return true
        } catch {
            onError?(error)
            return false
        }
    }

    private func persist(
        _ state: GuardianInactivityState,
        with event: GuardianEvent,
        criticalMessages: [GuardianCriticalMessageOperation] = []
    ) -> Bool {
        do {
            try store.append(event, updatingInactivity: state, criticalMessages: criticalMessages)
            return true
        } catch {
            onError?(error)
            return false
        }
    }

    private func homePosition(for location: CLLocation) -> Bool? {
        let homes = homeGeofences
        guard !homes.isEmpty else { return nil }
        let distances = homes.map { home in
            CLLocation(latitude: home.center.latitude, longitude: home.center.longitude).distance(from: location)
        }
        if zip(homes, distances).contains(where: { home, distance in distance + max(0, location.horizontalAccuracy) <= home.radiusMeters }) {
            return false
        }
        let uncertainty = max(0, location.horizontalAccuracy)
        if zip(homes, distances).allSatisfy({ home, distance in distance > home.radiusMeters + uncertainty }) {
            return true
        }
        return nil
    }

    private func reconcileRegionStates(at date: Date) {
        // Fresh GPS wins over delayed/cached region state replies during restoration.
        if let location = previousLocation, GuardianLocationPolicy.accepts(location),
           let outside = homePosition(for: location) {
            updateHomePresence(outsideHome: outside, at: location.timestamp,
                               trustedLocation: location)
            return
        }
        let homeIds = Set(homeGeofences.map(\.id))
        guard !homeIds.isEmpty else { return }
        if homeIds.contains(where: { homeRegionStates[$0] == .inside }) {
            updateHomePresence(outsideHome: false, at: date, trustedLocation: nil)
        } else if homeIds.allSatisfy({ homeRegionStates[$0] == .outside }) {
            updateHomePresence(outsideHome: true, at: date, trustedLocation: nil)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        refreshLocationServicesEnabled(reevaluateIfChanged: true)
        if locationRequest != nil && authorization != .authorizedWhenInUse && authorization != .authorizedAlways {
            finishOneShotLocation(.failure(GuardianCoreError.missingPermissions))
        }
        restore()
    }

    @objc private func handleSignificantTimeChange() {
        guard Thread.isMainThread else {
            DispatchQueue.main.async { [weak self] in self?.handleSignificantTimeChange() }
            return
        }
        restore(forceMotionHistoryReplay: true)
    }

    private func reconcileClock(at date: Date) -> Bool {
        do {
            _ = try store.reconcileClock(at: date)
            previousLocation = GuardianLocationPolicy.chronologicalAnchor(previousLocation, now: date)
            movementAnchor = GuardianLocationPolicy.chronologicalAnchor(movementAnchor, now: date)
            if lastActivityRecordAt.map({ $0 > date.addingTimeInterval(5) }) == true {
                lastActivityRecordAt = nil
            }
            return true
        } catch {
            onError?(error)
            return false
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let wasExplicitRequest = locationRequest != nil
        if oneShotLocationPending { finishOneShotLocation(.failure(error)) }
        evaluateRisks(at: Date(), locationFailed: true)
        if wasExplicitRequest || Self.isTransientLocationError(error) { return }
        onError?(error)
    }

    func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?, withError error: Error) {
        guard store.enabled else { return }
        onError?(error)
        monitoringRetry?.cancel()
        let retry = DispatchWorkItem { [weak self] in self?.restore(forceMotionHistoryReplay: true) }
        monitoringRetry = retry
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: retry)
        onBackgroundCheckNeeded?(Date().addingTimeInterval(5 * 60))
    }

    func locationManager(_ manager: CLLocationManager, didDetermineState state: CLRegionState, for region: CLRegion) {
        guard isMonitoring, geofencesById[region.identifier]?.kind == "home" else { return }
        homeRegionStates[region.identifier] = state
        reconcileRegionStates(at: Date())
    }

    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        guard isMonitoring, let fence = geofencesById[region.identifier] else { return }
        if fence.kind == "home" {
            homeRegionStates[fence.id] = .inside
            updateHomePresence(outsideHome: false, at: Date(), trustedLocation: nil, emitReturnEvent: false)
        }
        let type: GuardianEventType = fence.kind == "home" ? .returnHome : fence.kind == "work" ? .enterWorkArea : .enterWaypoint
        emit(type, fence: fence, title: GuardianL10n.format(en: "Entered %@", zh: "进入%@", fence.name))
    }

    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        guard isMonitoring, let fence = geofencesById[region.identifier] else { return }
        if fence.kind == "home" {
            homeRegionStates[fence.id] = .outside
            reconcileRegionStates(at: Date())
        }
        let type: GuardianEventType = fence.kind == "home" ? .leaveHome : fence.kind == "work" ? .exitWorkArea : .exitWaypoint
        emit(type, fence: fence, title: GuardianL10n.format(en: "Left %@", zh: "离开%@", fence.name))
    }

    func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        guard isMonitoring else {
            restore(forceMotionHistoryReplay: true)
            return
        }
        // An arrival describes a stationary visit, not new movement at delivery time.
        let date = visit.departureDate
        if date != .distantFuture && date <= Date() {
            _ = observeMovement(at: date, evidence: .visit)
        }
        restore(forceMotionHistoryReplay: true)
    }

    func locationManagerDidPauseLocationUpdates(_ manager: CLLocationManager) {
        guard isMonitoring, store.inactivity.homePresence == .away,
              isWithinActiveWindow(at: Date()) else { return }
        isReceivingStandardLocations = false
        startAwayTracking()
    }

    func locationManagerDidResumeLocationUpdates(_ manager: CLLocationManager) {
        guard isMonitoring else { return }
        isReceivingStandardLocations = true
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard reconcileClock(at: Date()) else { return }
        let accepted = locations.filter { GuardianLocationPolicy.accepts($0) }
        var recoveredWithoutError = false
        if isMonitoring {
            for location in accepted.sorted(by: { $0.timestamp < $1.timestamp }) {
                guard previousLocation.map({ location.timestamp > $0.timestamp }) ?? true else { continue }
                var fixSucceeded = true
                let assessment = GuardianLocationPolicy.movementAssessment(
                    from: movementAnchor,
                    to: location
                )
                let moved = assessment?.indicatesMovement == true
                if movementAnchor == nil || moved ||
                    (movementAnchor!.horizontalAccuracy > 25 && location.horizontalAccuracy <= 15) {
                    movementAnchor = location
                    do { try store.setMovementAnchor(GuardianMovementAnchor(location)) }
                    catch { fixSucceeded = false; onError?(error) }
                }
                previousLocation = location
                if let outsideHome = homePosition(for: location) {
                    updateHomePresence(outsideHome: outsideHome, at: location.timestamp,
                                       trustedLocation: location)
                }
                // Apply the fix and home/away result together before judging either risk.
                // Geofence callbacks never renew the trusted GPS timestamp.
                if !evaluateRisks(at: Date(), trustedLocationAt: location.timestamp) {
                    fixSucceeded = false
                }
                if let assessment, assessment.indicatesMovement {
                    _ = observeMovement(
                        at: location.timestamp,
                        evidence: .location(
                            distanceMeters: assessment.distanceMeters,
                            requiredMeters: assessment.requiredDistanceMeters
                        ),
                        location: location
                    )
                }
                let event = GuardianEvent(
                    type: .locationUpdated,
                    title: GuardianL10n.text(en: "Location Updated", zh: "更新当前位置"),
                    description: GuardianL10n.text(
                        en: "Received a valid location fix and updated place status.",
                        zh: "收到有效位置，地点判断已更新。"
                    ),
                    timestamp: location.timestamp,
                    source: "location",
                    location: location,
                    batteryLevel: UIDevice.current.batteryLevel,
                    isTest: store.monitoringPolicy.mode == .test
                )
                onEvent?(event)
                evaluateInactivity(at: Date())
                if fixSucceeded && store.riskState.locationReason == nil {
                    recoveredWithoutError = true
                }
            }
        }
        if oneShotLocationPending {
            let best = accepted.sorted {
                $0.horizontalAccuracy == $1.horizontalAccuracy
                    ? $0.timestamp > $1.timestamp
                    : $0.horizontalAccuracy < $1.horizontalAccuracy
            }.first
            if best != nil && store.riskState.locationReason == nil {
                recoveredWithoutError = true
            }
            finishOneShotLocation(
                best.map { .success($0) }
                    ?? .failure(GuardianCoreError.invalidLocationSample)
            )
        }
        if recoveredWithoutError {
            onLocationRecovered?()
        }
    }

    private func emit(_ type: GuardianEventType, fence: GuardianGeofence, title: String) {
        // A boundary event identifies a region, not an exact GPS fix at its center.
        onEvent?(GuardianEvent(
            type: type,
            title: title,
            description: GuardianL10n.format(en: "Monitored boundary event: %@.", zh: "%@的守护范围。", title),
            timestamp: Date(),
            source: "geofence",
            batteryLevel: UIDevice.current.batteryLevel,
            geofenceId: fence.id,
            locationLabel: GuardianL10n.format(en: "Near %@", zh: "%@附近", fence.name),
            isTest: store.monitoringPolicy.mode == .test
        ))
        evaluateRisks(at: Date())
    }

}
