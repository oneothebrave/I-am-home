import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getStatusTone } from './src/domain/guardianRules';
import { orderGuardianEvents } from './src/domain/guardianProjection';
import { isWithinGuardianWindow } from './src/domain/guardianSchedule';
import { standardModeBlocker } from './src/domain/monitoringPolicy';
import type { GuardianSchedule } from './src/domain/types';
import { parseGuardianConfig } from './src/domain/validation';
import { startGuardianPolicySync } from './src/native/guardianPolicySync';
import { buildGuardianSnapshot } from './src/domain/riskEngine';
import {
  parseCurrentLocationSample,
  type CurrentLocationSample,
} from './src/domain/validation';
import {
  getGuardianNative,
  subscribeToGuardianErrors,
  subscribeToGuardianEvents,
  subscribeToGuardianMessagingUpdates,
  type PermissionState,
} from './src/native/GuardianNative';
import {
  startGuardianControl,
  type GuardianControlState,
} from './src/native/guardianControl';
import { startGuardianEventSync } from './src/native/guardianEventSync';
import {
  parseCriticalMessagingPreparation,
  type CriticalMessagingPreparation,
} from './src/native/criticalMessaging';
import {
  startGuardianGeofenceSync,
  type GeofenceSyncStatus,
} from './src/native/guardianGeofenceSync';
import { useDuoLayout } from './src/native/layoutMetrics';
import { MyScreen } from './src/screens/MyScreen';
import { DataManagementScreen } from './src/screens/DataManagementScreen';
import { describeCurrentPlace, OverviewScreen } from './src/screens/OverviewScreen';
import { PlacesScreen, type NewCurrentLocationPlace } from './src/screens/PlacesScreen';
import { createGuardianStore } from './src/state/guardianStore';
import { useGuardian } from './src/state/useGuardian';
import { guardianRepository } from './src/storage/guardianRepository';
import { styles } from './src/styles/appStyles';
import { strings, useAppLocale } from './src/i18n';

const allowedPlaceRadii = new Set([150, 300, 500]);
const store = createGuardianStore(guardianRepository);
type TabKey = 'status' | 'places' | 'me';

function describeDeviceGuardian(
  control: GuardianControlState,
  permissions: PermissionState | undefined,
  geofenceSyncStatus: GeofenceSyncStatus,
  geofenceCount: number,
  hasHomeGeofence: boolean,
  isInActiveWindow: boolean,
  activeWindowLabel: string,
  isPaused: boolean,
  policyReady: boolean,
  hasStorageError: boolean,
  hasNativeError: boolean,
  nativeRiskActive: boolean,
) {
  const s = strings().app.deviceGuardian;
  if (isPaused) return s.paused;
  if (geofenceCount === 0) return s.noGeofences;
  if (!permissions || control.phase === 'unknown' || control.phase === 'checking')
    return s.checking;
  if (control.phase === 'starting') return s.starting;
  if (control.phase === 'stopping') return s.stopping;
  if (control.phase === 'error') return s.error(control.error);
  if (permissions.location !== 'always') return s.needAlwaysLocation;
  if (permissions.locationAccuracy !== 'full') return s.needPreciseLocation;
  if (permissions.backgroundRefresh !== 'available') return s.needBackgroundRefresh;
  if (geofenceSyncStatus === 'error') return s.geofenceSyncError;
  if (geofenceSyncStatus !== 'synced') return s.geofenceSyncPending;
  if (!policyReady) return s.policySyncing;
  if (hasStorageError) return s.storageError;
  if (nativeRiskActive) return s.nativeRiskActive;
  if (hasNativeError) return s.nativeError;
  if (control.nativeStatus?.isGuardianOn && control.nativeStatus.isMonitoring) {
    if (!hasHomeGeofence) return s.needHomePlace;
    if (!isInActiveWindow) return s.outsideWindow(activeWindowLabel);
    if (permissions.motion !== 'authorized') return s.recommendMotion;
    return s.activeMonitoring;
  }
  if (control.nativeStatus?.isGuardianOn) return s.restoringBackground;
  return s.autoStarting;
}

function App(): React.JSX.Element {
  const locale = useAppLocale();
  const s = strings();
  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'status', label: s.tabs.status },
    { key: 'places', label: s.tabs.places },
    { key: 'me', label: s.tabs.me },
  ];
  const duoLayout = useDuoLayout();
  const [activeTab, setActiveTab] = useState<TabKey>('status');
  const [now, setNow] = useState(Date.now());
  const [nativeError, setNativeError] = useState('');
  const [permissions, setPermissions] = useState<PermissionState>();
  const [geofenceSyncStatus, setGeofenceSyncStatus] = useState<GeofenceSyncStatus>('idle');
  const [guardianControlState, setGuardianControlState] = useState<GuardianControlState>({
    phase: 'unknown',
  });
  const [guardianTogglePending, setGuardianTogglePending] = useState(false);
  const [isMySubviewOpen, setIsMySubviewOpen] = useState(false);
  const [criticalMessaging, setCriticalMessaging] = useState<CriticalMessagingPreparation>();
  const [currentLocation, setCurrentLocation] = useState<CurrentLocationSample>();
  const [currentLocationState, setCurrentLocationState] = useState<
    'idle' | 'refreshing' | 'ready' | 'error'
  >('idle');
  const nativeSync = useRef<ReturnType<typeof startGuardianEventSync> | undefined>(undefined);
  const geofenceSync = useRef<ReturnType<typeof startGuardianGeofenceSync> | undefined>(undefined);
  const guardianControl = useRef<ReturnType<typeof startGuardianControl> | undefined>(undefined);
  const guardianToggleLock = useRef(false);
  const policySync = useRef<ReturnType<typeof startGuardianPolicySync> | undefined>(undefined);
  const [policyReady, setPolicyReady] = useState(false);
  const [clearingLocalData, setClearingLocalData] = useState(false);
  const [nativeDataChecked, setNativeDataChecked] = useState(false);
  const nativeDataCheckLock = useRef(false);
  const dataDeletionLock = useRef(false);
  const dataClearRequest = useRef(false);
  const dataEpoch = useRef(0);
  const policyChangeLock = useRef(false);
  const motionPermissionRequested = useRef(false);
  const currentLocationRequest = useRef<Promise<CurrentLocationSample> | undefined>(undefined);
  const state = useGuardian(store);
  const { config, isGuardianOn, isGuardianPaused, localEvents, mode } = state.data;
  const isHydrated = state.loadStatus === 'ready';
  const dataBlocked = clearingLocalData || Boolean(state.data.dataDeletionPending);
  const deviceDataReady = mode !== 'device' || nativeDataChecked;
  const canUseData = () => !dataDeletionLock.current && !store.getSnapshot().data.dataDeletionPending;
  const ensureDataAvailable = (epoch = dataEpoch.current) => {
    if (!canUseData() || epoch !== dataEpoch.current) throw new Error(strings().app.operationCancelledForClear);
  };
  const hasHomeGeofence = config.geofences.some((fence) => fence.kind === 'home');

  const refreshPermissions = async () => {
    if (!canUseData()) return false;
    const epoch = dataEpoch.current;
    try {
      const next = await getGuardianNative().getPermissions();
      if (epoch !== dataEpoch.current) return false;
      setPermissions(next);
      return true;
    } catch (error) {
      if (epoch !== dataEpoch.current) return false;
      setPermissions(undefined);
      setNativeError(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const refreshCriticalMessaging = async () => {
    if (!canUseData()) return false;
    const epoch = dataEpoch.current;
    try {
      const preparation = parseCriticalMessagingPreparation(
        await getGuardianNative().getCriticalMessagingPreparation(),
      );
      if (epoch !== dataEpoch.current) return false;
      setCriticalMessaging(preparation);
      return true;
    } catch (error) {
      if (epoch !== dataEpoch.current) return false;
      setCriticalMessaging(undefined);
      setNativeError(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const requestFreshCurrentLocation = () => {
    ensureDataAvailable();
    if (currentLocationRequest.current) return currentLocationRequest.current;
    const request = getGuardianNative().getCurrentLocation().then(parseCurrentLocationSample);
    currentLocationRequest.current = request;
    const clear = () => {
      if (currentLocationRequest.current === request) currentLocationRequest.current = undefined;
    };
    request.then(clear, clear);
    return request;
  };

  const refreshCurrentPlace = async (
    eventSync = nativeSync.current,
  ) => {
    if (!canUseData()) return false;
    const epoch = dataEpoch.current;
    setCurrentLocationState('refreshing');
    try {
      const sample = await requestFreshCurrentLocation();
      if (epoch !== dataEpoch.current) return false;
      setCurrentLocation(sample);
      setCurrentLocationState('ready');
      await eventSync?.retry();
      return true;
    } catch {
      if (epoch !== dataEpoch.current) return false;
      setCurrentLocationState('error');
      return false;
    }
  };

  const checkNativeData = async () => {
    if (!isHydrated || mode !== 'device' || dataBlocked || !canUseData() || nativeDataCheckLock.current) return;
    nativeDataCheckLock.current = true;
    setNativeError('');
    const epoch = dataEpoch.current;
    try {
      const status = await getGuardianNative().getCurrentStatus();
      if (epoch !== dataEpoch.current) return;
      if (status.dataDeletionPending) {
        store.requireDataDeletion();
        return;
      }
      // Native pause survives a failed JS write and must win before auto-start.
      if (status.isGuardianPaused) store.setPaused(true);
      setNativeDataChecked(true);
      setNativeError('');
    } catch (error) {
      if (epoch === dataEpoch.current) setNativeError(String(error));
    } finally {
      nativeDataCheckLock.current = false;
    }
  };

  useEffect(() => {
    void checkNativeData();
  }, [isHydrated, mode, dataBlocked]);

  useEffect(() => {
    if (!isHydrated || mode !== 'device') return;
    if (dataBlocked || !nativeDataChecked || !canUseData()) return;
    let cancelled = false;
    try {
      const native = getGuardianNative();
      const eventSync = startGuardianEventSync(
        native,
        (listener) =>
          subscribeToGuardianEvents(() => {
            listener();
            void refreshCriticalMessaging();
          }),
        store.importEvents,
        (error) => setNativeError(String(error)),
      );
      const fenceSync = startGuardianGeofenceSync(
        native,
        setGeofenceSyncStatus,
        (error) => setNativeError(error instanceof Error ? error.message : String(error)),
      );
      const control = startGuardianControl(
        native,
        (state) => {
          if (state.nativeStatus?.isGuardianPaused) store.setPaused(true);
          setGuardianControlState(state);
        },
        (enabled) => store.setEnabled(enabled),
        (error) => setNativeError(error instanceof Error ? error.message : String(error)),
      );
      nativeSync.current = eventSync;
      geofenceSync.current = fenceSync;
      guardianControl.current = control;
      const policies = startGuardianPolicySync(native);
      policySync.current = policies;
      setPolicyReady(false);
      fenceSync.update(store.getSnapshot().data.config.geofences);
      void (async () => {
        await fenceSync.flush();
        if (cancelled || !canUseData()) return;
        const initialConfig = store.getSnapshot().data.config;
        await native.setNotificationContacts(initialConfig.contacts);
        if (cancelled || !canUseData()) return;
        await policies.update(initialConfig.schedule);
        if (policySync.current !== policies) return;
        setPolicyReady(true);
        await eventSync.retry();
        await control.refresh();
      })().catch((error) => { if (!cancelled && canUseData()) setNativeError(String(error)); });
      void refreshPermissions();
      void refreshCriticalMessaging();
      if (store.getSnapshot().data.config.geofences.length > 0)
        void refreshCurrentPlace(eventSync);
      void control.refresh().catch(() => undefined);
      const removeErrors = subscribeToGuardianErrors((event) => {
        setNativeError(event.message);
        void control.refresh().catch(() => undefined);
      });
      const removeMessagingUpdates = subscribeToGuardianMessagingUpdates(() => {
        void refreshCriticalMessaging();
      });
      const appState = AppState.addEventListener('change', (value) => {
        if (value === 'active') {
          if (!canUseData()) return;
          setNow(Date.now());
          if (store.getSnapshot().saveStatus !== 'error') setNativeError('');
          void eventSync.retry();
          void refreshPermissions();
          void refreshCriticalMessaging();
          const latest = store.getSnapshot().data;
          if (!latest.isGuardianPaused && latest.config.geofences.length > 0) {
            void refreshCurrentPlace(eventSync).then((ok) => {
              if (ok && canUseData()) void control.refresh().catch(() => undefined);
            });
          }
          void control.refresh().catch(() => undefined);
        }
      });
      return () => {
        cancelled = true;
        eventSync.stop();
        fenceSync.stop();
        control.stop();
        policies.stop();
        removeErrors();
        removeMessagingUpdates();
        appState.remove();
        nativeSync.current = undefined;
        geofenceSync.current = undefined;
        guardianControl.current = undefined;
        policySync.current = undefined;
        setPolicyReady(false);
        setGeofenceSyncStatus('idle');
        setGuardianControlState({ phase: 'unknown' });
      };
    } catch (error) {
      setNativeError(String(error));
    }
  }, [isHydrated, mode, dataBlocked, nativeDataChecked]);

  useEffect(() => {
    if (isHydrated && mode === 'device' && !dataBlocked && canUseData())
      geofenceSync.current?.update(config.geofences);
  }, [config.geofences, isHydrated, mode, dataBlocked]);

  const changeSchedule = async (schedule: GuardianSchedule) => {
    ensureDataAvailable();
    const appStr = strings().app;
    if (policyChangeLock.current) throw new Error(appStr.savingRulesWait);
    policyChangeLock.current = true;
    try {
      const current = store.getSnapshot().data;
      const candidate = parseGuardianConfig({ ...current.config, schedule });
      if (current.mode === 'device') {
        if (!policyReady || !policySync.current) throw new Error(appStr.policyNotReady);
        if (schedule.monitoringMode === 'standard' &&
            current.config.schedule.monitoringMode !== 'standard') {
          const nextPermissions = await getGuardianNative().getPermissions();
          setPermissions(nextPermissions);
          const blocker = standardModeBlocker(candidate, nextPermissions, geofenceSyncStatus === 'synced');
          if (blocker) throw new Error(blocker);
          await getGuardianNative().setNotificationContacts(candidate.contacts);
        }
        await policySync.current.update(schedule);
      } else if (schedule.monitoringMode === 'standard') {
        throw new Error(appStr.needDeviceModeForStandard);
      }
      if (!store.updateConfig((value) => ({ ...value, schedule })))
        throw new Error(store.getSnapshot().error ?? appStr.saveRulesFailed);
      await store.flush();
      if (store.getSnapshot().saveStatus !== 'durable')
        throw new Error(appStr.rulesNotDurable);
      // Native has committed the policy. Persist its matching UI value before
      // optional status reads, whose failure must not leave the old mode displayed.
      if (current.mode === 'device') {
        await nativeSync.current?.retry();
        await guardianControl.current?.refresh();
        await refreshCriticalMessaging();
      }
    } finally {
      policyChangeLock.current = false;
    }
  };

  useEffect(() => {
    if (!isHydrated || mode !== 'device') return;
    if (dataBlocked || !nativeDataChecked || !canUseData()) return;
    void getGuardianNative()
      .setNotificationContacts(config.contacts)
      .then(refreshCriticalMessaging)
      .catch((error) => setNativeError(error instanceof Error ? error.message : String(error)));
  }, [config.contacts, isHydrated, mode, dataBlocked, nativeDataChecked]);

  useEffect(() => {
    if (
      !isHydrated ||
      mode !== 'device' ||
      permissions?.motion !== 'notDetermined' ||
      motionPermissionRequested.current ||
      !nativeDataChecked ||
      dataBlocked
    )
      return;
    motionPermissionRequested.current = true;
    void requestMotionPermission();
  }, [isHydrated, mode, permissions?.motion, dataBlocked, nativeDataChecked]);

  useEffect(() => {
    // Native events may arrive between the 30-second UI ticks. Compare them
    // with the current clock, not the previous render's time.
    setNow(Date.now());
  }, [localEvents]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      store.pruneHistory();
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const orderedEvents = useMemo(() => orderGuardianEvents(localEvents), [localEvents]);

  const snapshot = useMemo(
    () =>
      buildGuardianSnapshot(orderedEvents, {
        now,
        maxSafeAgeMinutes: config.schedule.noMotionThresholdMinutes,
      }),
    [config.schedule.noMotionThresholdMinutes, locale, orderedEvents, now],
  );

  const currentPlace = useMemo(
    () => describeCurrentPlace(snapshot, config.geofences, currentLocation, now),
    [snapshot, config.geofences, currentLocation, locale, now],
  );

  const refreshDiagnostics = async () => {
    ensureDataAvailable();
    const epoch = dataEpoch.current;
    let setupFailed = false;
    setNativeError('');
    if (!policyReady && policySync.current) {
      try {
        const current = store.getSnapshot().data.config;
        geofenceSync.current?.update(current.geofences);
        await geofenceSync.current?.flush();
        ensureDataAvailable(epoch);
        await getGuardianNative().setNotificationContacts(current.contacts);
        ensureDataAvailable(epoch);
        await policySync.current.update(current.schedule);
        ensureDataAvailable(epoch);
        setPolicyReady(true);
      } catch (error) {
        setupFailed = true;
        if (epoch === dataEpoch.current) setNativeError(String(error));
      }
    }
    ensureDataAvailable(epoch);
    const results = await Promise.all([
      refreshPermissions(),
      refreshCriticalMessaging(),
      refreshCurrentPlace(),
    ]);
    ensureDataAvailable(epoch);
    await (guardianControl.current?.refresh() ?? Promise.resolve());
    ensureDataAvailable(epoch);
    if (setupFailed || results.some((result) => result === false))
      throw new Error(strings().app.partialDiagnosticsError);
  };

  const hasStorageError = Boolean(state.error) || state.saveStatus === 'error';
  const hasNativeError = Boolean(nativeError) || Boolean(guardianControlState.nativeStatus?.lastError);
  const nativeRiskActive = Boolean(
    guardianControlState.nativeStatus?.riskHealth?.lowBatteryActive ||
      guardianControlState.nativeStatus?.riskHealth?.locationReason,
  );

  const deviceGuardianDescription = useMemo(
    () =>
      describeDeviceGuardian(
        guardianControlState,
        permissions,
        geofenceSyncStatus,
        config.geofences.length,
        hasHomeGeofence,
        isWithinGuardianWindow(config.schedule, new Date(now)),
        `${config.schedule.startTime}–${config.schedule.expectedReturnTime}`,
        isGuardianPaused,
        policyReady,
        hasStorageError,
        hasNativeError,
        nativeRiskActive,
      ),
    [
      config.geofences.length,
      config.schedule.expectedReturnTime,
      config.schedule.startTime,
      geofenceSyncStatus,
      guardianControlState,
      hasHomeGeofence,
      hasNativeError,
      hasStorageError,
      isGuardianPaused,
      locale,
      nativeRiskActive,
      now,
      permissions,
      policyReady,
    ],
  );

  const deviceGuardianConfirmed =
    !isGuardianPaused &&
    policyReady &&
    !hasStorageError &&
    !hasNativeError &&
    !nativeRiskActive &&
    guardianControlState.phase === 'monitoring' &&
    permissions?.location === 'always' &&
    permissions.locationAccuracy === 'full' &&
    permissions.backgroundRefresh === 'available' &&
    geofenceSyncStatus === 'synced' &&
    config.geofences.length > 0 &&
    hasHomeGeofence;

  const requestLocationPermissions = async () => {
    if (!canUseData()) return;
    const epoch = dataEpoch.current;
    try {
      setNativeError('');
      const native = getGuardianNative();
      const before = (await native.getPermissions()).location;
      await native.requestPermissions();
      for (let attempt = 0; attempt < 40; attempt++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 500));
        if (epoch !== dataEpoch.current) return;
        const next = await native.getPermissions();
        if (epoch !== dataEpoch.current) return;
        setPermissions(next);
        if (next.location !== before) {
          if (next.location === 'always' && next.locationAccuracy === 'full')
            void refreshCurrentPlace();
          return;
        }
      }
      setNativeError(strings().app.locationPermissionUnchanged);
    } catch (error) {
      setNativeError(error instanceof Error ? error.message : String(error));
    }
  };

  const requestMotionPermission = async () => {
    if (!canUseData()) return;
    const epoch = dataEpoch.current;
    try {
      setNativeError('');
      const native = getGuardianNative();
      await native.requestMotionPermission();
      for (let attempt = 0; attempt < 40; attempt++) {
        await new Promise<void>((resolve) => setTimeout(resolve, 500));
        if (epoch !== dataEpoch.current) return;
        const next = await native.getPermissions();
        if (epoch !== dataEpoch.current) return;
        setPermissions(next);
        if (next.motion !== 'notDetermined') return;
      }
      setNativeError(strings().app.motionPermissionUnchanged);
    } catch (error) {
      setNativeError(error instanceof Error ? error.message : String(error));
    }
  };

  const getCurrentLocation = async () => {
    ensureDataAvailable();
    const epoch = dataEpoch.current;
    const current = store.getSnapshot();
    if (current.loadStatus !== 'ready' || current.data.mode !== 'device')
      throw new Error(strings().app.deviceModeNotReady);
    const sample = await requestFreshCurrentLocation();
    if (epoch !== dataEpoch.current) throw new Error(strings().app.locationRequestCancelled);
    setCurrentLocation(sample);
    setCurrentLocationState('ready');
    return sample;
  };

  const saveCurrentLocation = async (
    place: NewCurrentLocationPlace,
    sample: CurrentLocationSample,
  ) => {
    ensureDataAvailable();
    const appStr = strings().app;
    const epoch = dataEpoch.current;
    const current = store.getSnapshot();
    if (current.loadStatus !== 'ready' || current.data.mode !== 'device')
      throw new Error(appStr.deviceModeNotReady);
    if (!allowedPlaceRadii.has(place.radiusMeters))
      throw new Error(appStr.allowedRadiusError);
    const nextGeofences = [
      ...current.data.config.geofences.filter((value) => value.id !== place.id),
      {
        ...place,
        center: {
          latitude: sample.latitude,
          longitude: sample.longitude,
          accuracy: sample.accuracy,
        },
      },
    ];
    const updated = store.updateConfig((value) => ({ ...value, geofences: nextGeofences }));
    if (!updated) throw new Error(store.getSnapshot().error ?? appStr.savePlaceFailed);
    await store.flush();
    ensureDataAvailable(epoch);
    if (store.getSnapshot().saveStatus !== 'durable')
      throw new Error(appStr.placeNotDurable);
    const sync = geofenceSync.current;
    if (!sync) throw new Error(appStr.geofenceSyncNotReady);
    sync.update(store.getSnapshot().data.config.geofences);
    try {
      await sync.flush();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(appStr.placeSavedSyncFailed(message));
    }
  };

  const retryGeofenceSync = async () => {
    if (!canUseData()) return;
    const sync = geofenceSync.current;
    if (!sync) {
      setNativeError(strings().app.geofenceSyncNotReady);
      return;
    }
    try {
      setNativeError('');
      sync.update(store.getSnapshot().data.config.geofences);
      await sync.flush();
    } catch (error) {
      setNativeError(error instanceof Error ? error.message : String(error));
    }
  };

  const setGuardianEnabled = async (enabled: boolean, resumePaused = false): Promise<boolean> => {
    if (!isHydrated || guardianToggleLock.current || !canUseData()) return false;
    const appStr = strings().app;
    if (mode === 'demo') {
      if (enabled && resumePaused) store.setPaused(false);
      store.setEnabled(enabled);
      return true;
    }
    const control = guardianControl.current;
    if (!control) {
      setNativeError(appStr.deviceGuardianNotReady);
      return false;
    }

    guardianToggleLock.current = true;
    setGuardianTogglePending(true);
    setNativeError('');
    try {
      const current = store.getSnapshot().data;
      if (enabled) {
        if (current.config.geofences.length === 0) {
          setActiveTab('places');
          throw new Error(appStr.needAtLeastOnePlace);
        }
        const nextPermissions = await getGuardianNative().getPermissions();
        setPermissions(nextPermissions);
        if (nextPermissions.location !== 'always') {
          setActiveTab('me');
          throw new Error(appStr.needAlwaysInMe);
        }
        if (nextPermissions.locationAccuracy !== 'full') {
          setActiveTab('me');
          throw new Error(appStr.needPreciseInSettings);
        }
        if (nextPermissions.backgroundRefresh !== 'available')
          throw new Error(appStr.needBackgroundInSettings);
        if (current.config.schedule.monitoringMode === 'standard') {
          const blocker = standardModeBlocker(current.config, nextPermissions, true);
          if (blocker) throw new Error(blocker);
        }
        await store.flush();
        const sync = geofenceSync.current;
        if (!sync) throw new Error(appStr.geofenceSyncNotReady);
        sync.update(current.config.geofences);
        await sync.flush();
      }
      await control.setEnabled(enabled, current.config, resumePaused);
      if (enabled && resumePaused) store.setPaused(false);
      await store.flush();
      return true;
    } catch (error) {
      setNativeError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      guardianToggleLock.current = false;
      setGuardianTogglePending(false);
    }
  };

  const pauseGuardian = async () => {
    if (!canUseData()) return;
    const appStr = strings().app;
    if (mode === 'demo') {
      store.setPaused(true);
      store.setEnabled(false);
      await store.flush();
      return;
    }
    if (guardianToggleLock.current) return;
    const control = guardianControl.current;
    if (!control) {
      setNativeError(appStr.deviceGuardianNotReady);
      return;
    }
    guardianToggleLock.current = true;
    setGuardianTogglePending(true);
    try {
      await control.setEnabled(false, store.getSnapshot().data.config);
      store.setPaused(true);
      await store.flush();
      setNativeError(store.getSnapshot().saveStatus === 'durable'
        ? '' : appStr.pausedSaveWarning);
    } catch (error) {
      setNativeError(error instanceof Error ? error.message : String(error));
    } finally {
      guardianToggleLock.current = false;
      setGuardianTogglePending(false);
    }
  };

  const resumeGuardian = async () => {
    if (!canUseData()) return;
    await setGuardianEnabled(true, true);
  };

  const confirmPauseGuardian = () => {
    const appStr = strings().app;
    return Alert.alert(appStr.confirmPauseTitle, appStr.confirmPauseBody, [
      { text: appStr.cancel, style: 'cancel' },
      { text: appStr.confirmPauseAction, style: 'destructive', onPress: () => void pauseGuardian() },
    ]);
  };

  const clearLocalData = async () => {
    if (dataClearRequest.current) return;
    const appStr = strings().app;
    if (guardianToggleLock.current || policyChangeLock.current)
      throw new Error(appStr.clearBusyError);
    dataClearRequest.current = true;
    dataDeletionLock.current = true;
    dataEpoch.current += 1;
    setClearingLocalData(true);
    setNativeDataChecked(false);
    const eventSync = nativeSync.current;
    const fences = geofenceSync.current;
    const control = guardianControl.current;
    const policies = policySync.current;
    eventSync?.stop();
    fences?.stop();
    control?.stop();
    policies?.stop();
    try {
      await store.clearLocalData(() => getGuardianNative().clearLocalData(), async () => {
        await Promise.all([eventSync?.flush(), fences?.flush().catch(() => undefined),
          control?.flush(), policies?.flush()]);
        await getGuardianNative().beginDataDeletion();
      });
      setCriticalMessaging(undefined);
      setPermissions(undefined);
      setCurrentLocation(undefined);
      currentLocationRequest.current = undefined;
      setCurrentLocationState('idle');
      setNativeError('');
      setIsMySubviewOpen(false);
      setActiveTab('places');
      dataDeletionLock.current = false;
      Alert.alert(appStr.clearedAlertTitle, appStr.clearedAlertBody);
    } finally {
      dataClearRequest.current = false;
      setClearingLocalData(false);
    }
  };

  useEffect(() => {
    if (
      !isHydrated ||
      mode !== 'device' ||
      !policyReady ||
      dataBlocked ||
      isGuardianPaused ||
      isGuardianOn ||
      guardianTogglePending ||
      guardianControlState.phase !== 'off' ||
      permissions?.location !== 'always' ||
      permissions.locationAccuracy !== 'full' ||
      permissions.backgroundRefresh !== 'available' ||
      geofenceSyncStatus !== 'synced' ||
      config.geofences.length === 0
    )
      return;
    void setGuardianEnabled(true);
  }, [
    config.geofences.length,
    geofenceSyncStatus,
    guardianControlState.phase,
    guardianTogglePending,
    isGuardianOn,
    isGuardianPaused,
    isHydrated,
    mode,
    permissions,
    policyReady,
    dataBlocked,
  ]);

  useEffect(() => {
    if (
      isHydrated &&
      mode === 'device' &&
      !dataBlocked &&
      isGuardianPaused &&
      guardianControlState.phase === 'monitoring' &&
      !guardianTogglePending
    )
      void pauseGuardian();
  }, [
    guardianControlState.phase,
    guardianTogglePending,
    isGuardianPaused,
    isHydrated,
    mode,
    dataBlocked,
  ]);

  const guardianBusy =
    guardianTogglePending ||
    ['unknown', 'checking', 'starting', 'stopping'].includes(guardianControlState.phase);
  const overviewGuardianReady =
    mode === 'demo' ? isGuardianOn && !isGuardianPaused : deviceGuardianConfirmed;
  const overviewToneStatus =
    !overviewGuardianReady || !isGuardianOn || isGuardianPaused
      ? 'unknown'
      : snapshot.status;
  const hasExplicitInsets =
    duoLayout.insets.top > 0 ||
    duoLayout.insets.right > 0 ||
    duoLayout.insets.bottom > 0 ||
    duoLayout.insets.left > 0;
  const isSideNav = duoLayout.navigationPlacement === 'side';
  const renderTabItems = (sideRail: boolean) =>
    tabs.map((tab) => (
      <TouchableOpacity
        accessibilityRole="tab"
        accessibilityState={{ selected: activeTab === tab.key }}
        activeOpacity={0.75}
        disabled={dataBlocked || !deviceDataReady || (!isHydrated && tab.key !== 'status')}
        key={tab.key}
        onPress={() => {
          if (tab.key !== 'me') setIsMySubviewOpen(false);
          setActiveTab(tab.key);
        }}
        style={sideRail ? styles.sideRailButton : styles.tabButton}
      >
        <View style={[styles.tabDot, activeTab === tab.key && styles.tabDotActive]} />
        <Text style={[styles.tabText, activeTab === tab.key && styles.tabTextActive]}>
          {tab.label}
        </Text>
      </TouchableOpacity>
    ));

  const shellContent = (
    <>
      <StatusBar barStyle="dark-content" backgroundColor="#F7F4ED" />
      <View style={[styles.shell, isSideNav && styles.shellHorizontal]}>
        {isSideNav && (
          <View style={[styles.sideRail, { width: duoLayout.sideRailWidth }]}>
            {renderTabItems(true)}
          </View>
        )}
        <View style={styles.mainColumn}>
          <ScrollView
            contentContainerStyle={[
              styles.container,
              { paddingHorizontal: duoLayout.contentPaddingHorizontal },
              duoLayout.contentMaxWidth !== undefined && styles.containerCentered,
              duoLayout.contentMaxWidth !== undefined && { maxWidth: duoLayout.contentMaxWidth },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {state.error && (
              <Text accessibilityRole="alert" style={styles.errorBanner}>
                {state.error}
              </Text>
            )}
            {!!nativeError && (
              <Text accessibilityRole="alert" style={styles.errorBanner}>
                {nativeError}
              </Text>
            )}
            {isHydrated && mode === 'device' && (
              <Text style={styles.settingHelpText} accessibilityRole="text">
                {config.schedule.monitoringMode === 'test'
                  ? s.app.modeTestBanner
                  : criticalMessaging?.automaticSendingEnabled
                    ? s.app.modeStandardLiveBanner
                    : s.app.modeStandardDryBanner}
              </Text>
            )}
            {state.loadStatus === 'error' && !dataBlocked && (
              <>
                <TouchableOpacity onPress={() => void store.retry()} style={styles.secondaryOutlineButton}>
                  <Text style={styles.secondaryOutlineButtonText}>{s.app.retryLoadButton}</Text>
                </TouchableOpacity>
                <DataManagementScreen onClear={clearLocalData} />
              </>
            )}
            {state.loadStatus === 'ready' &&
              (state.saveStatus === 'memory' || state.saveStatus === 'error') &&
              !dataBlocked && (
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => {
                    void store.retry().then(() => {
                      if (store.getSnapshot().saveStatus === 'durable') {
                        setNativeError((current) =>
                          current === s.app.pausedSaveWarning ? '' : current,
                        );
                      }
                    });
                  }}
                  style={styles.secondaryOutlineButton}
                >
                  <Text style={styles.secondaryOutlineButtonText}>{s.app.retrySaveButton}</Text>
                </TouchableOpacity>
              )}

            {dataBlocked && (
              <DataManagementScreen deletionPending busy={clearingLocalData} onClear={clearLocalData} />
            )}
            {isHydrated && !dataBlocked && !deviceDataReady && (
              <>
                <Text style={styles.settingHelpText}>{nativeError
                  ? s.app.nativeDataUnconfirmed
                  : s.app.nativeDataChecking}</Text>
                {!!nativeError && (
                  <>
                    <TouchableOpacity onPress={() => void checkNativeData()} style={styles.secondaryOutlineButton}>
                      <Text style={styles.secondaryOutlineButtonText}>{s.app.retryNativeDataButton}</Text>
                    </TouchableOpacity>
                    <DataManagementScreen onClear={clearLocalData} />
                  </>
                )}
              </>
            )}
            {!dataBlocked && deviceDataReady && activeTab === 'status' && (
              <OverviewScreen
                criticalMessaging={criticalMessaging}
                currentLocation={currentLocation}
                currentLocationState={currentLocationState}
                geofences={config.geofences}
                guardianReady={overviewGuardianReady}
                guardianStatus={
                  mode === 'demo' ? s.app.demoGuardianStatus : deviceGuardianDescription
                }
                isGuardianOn={isGuardianOn && !isGuardianPaused}
                layout={duoLayout}
                mode={mode}
                snapshot={snapshot}
                now={now}
                tone={getStatusTone(overviewToneStatus)}
              />
            )}

            {isHydrated && !dataBlocked && deviceDataReady && activeTab === 'places' && (
              <PlacesScreen
                geofences={config.geofences}
                geofenceSyncStatus={geofenceSyncStatus}
                guardianReady={overviewGuardianReady}
                isGuardianOn={isGuardianOn}
                isGuardianPaused={isGuardianPaused}
                layout={duoLayout}
                mode={mode}
                onActivateDeviceMode={() => store.activateDeviceMode()}
                onAdjustRadius={(id, radiusMeters) => {
                  if (!allowedPlaceRadii.has(radiusMeters)) {
                    setNativeError(s.app.allowedRadiusError);
                    return;
                  }
                  store.updateConfig((current) => ({
                    ...current,
                    geofences: current.geofences.map((fence) =>
                      fence.id === id ? { ...fence, radiusMeters } : fence,
                    ),
                  }));
                }}
                onGetCurrentLocation={getCurrentLocation}
                onOpenSettings={() => setActiveTab('me')}
                onRemoveGeofence={(id) => {
                  const remaining = config.geofences.filter((fence) => fence.id !== id);
                  if (
                    config.schedule.monitoringMode === 'standard' &&
                    !remaining.some((fence) => fence.kind === 'home')
                  ) {
                    setNativeError(s.app.cannotRemoveLastHomeInStandard);
                    return;
                  }
                  if (isGuardianOn && config.geofences.length === 1) {
                    setNativeError(s.app.pauseBeforeRemovingLastPlace);
                    setActiveTab('me');
                    return;
                  }
                  store.updateConfig((current) => ({
                    ...current,
                    geofences: current.geofences.filter((fence) => fence.id !== id),
                  }));
                }}
                onRetryGeofenceSync={retryGeofenceSync}
                onSaveCurrentLocation={saveCurrentLocation}
              />
            )}

            {isHydrated && !dataBlocked && deviceDataReady && activeTab === 'me' && (
              <MyScreen
                contacts={config.contacts}
                criticalMessaging={criticalMessaging}
                currentLocation={currentLocation}
                currentLocationState={currentLocationState}
                currentPlace={currentPlace}
                geofenceCount={config.geofences.length}
                geofenceSyncStatus={geofenceSyncStatus}
                guardianStatus={guardianControlState.nativeStatus}
                events={orderedEvents}
                layout={duoLayout}
                mode={mode}
                now={now}
                permissions={permissions}
                schedule={config.schedule}
                onAddContact={(contact) => {
                  store.updateConfig((current) => ({
                    ...current,
                    contacts: [
                      ...current.contacts,
                      { ...contact, priority: current.contacts.length + 1 },
                    ],
                  }));
                }}
                onChangeSchedule={changeSchedule}
                onClearLocalData={clearLocalData}
                onRefreshDiagnostics={refreshDiagnostics}
                onRefreshPermissions={async () => {
                  setNativeError('');
                  await refreshPermissions();
                }}
                onRemoveContact={(id) => {
                  const remaining = config.contacts.filter((contact) => contact.id !== id);
                  if (config.schedule.monitoringMode === 'standard' && remaining.length === 0) {
                    setNativeError(s.app.cannotRemoveLastContactInStandard);
                    return;
                  }
                  store.updateConfig((current) => ({
                    ...current,
                    contacts: current.contacts
                      .filter((contact) => contact.id !== id)
                      .sort((a, b) => a.priority - b.priority)
                      .map((contact, index) => ({ ...contact, priority: index + 1 })),
                  }));
                }}
                onRequestCriticalMessagingAuthorization={async () => {
                  setNativeError('');
                  await getGuardianNative().requestCriticalMessagingAuthorization();
                  await refreshCriticalMessaging();
                }}
                onRefreshCriticalMessagingAuthorization={async () => {
                  setNativeError('');
                  await getGuardianNative().refreshCriticalMessagingAuthorization();
                  await refreshCriticalMessaging();
                }}
                onRequestMotionPermission={requestMotionPermission}
                onRequestPermissions={requestLocationPermissions}
                onRetryGeofenceSync={retryGeofenceSync}
                onSectionOpenChange={setIsMySubviewOpen}
              />
            )}
          </ScrollView>

          {isHydrated &&
            !dataBlocked &&
            deviceDataReady &&
            activeTab === 'me' &&
            (!isMySubviewOpen || duoLayout.useMasterDetail) &&
            (isGuardianPaused || isGuardianOn) && (
              <View style={styles.myGuardianFooter}>
                <TouchableOpacity
                  accessibilityRole="button"
                  activeOpacity={0.65}
                  disabled={guardianBusy}
                  onPress={isGuardianPaused ? () => void resumeGuardian() : confirmPauseGuardian}
                  style={styles.myGuardianTextAction}
                >
                  <Text
                    style={[
                      styles.myGuardianText,
                      isGuardianPaused && styles.myGuardianResumeText,
                      guardianBusy && styles.myGuardianTextDisabled,
                    ]}
                  >
                    {guardianBusy
                      ? isGuardianPaused
                        ? s.app.resumingButton
                        : s.app.pausingButton
                      : isGuardianPaused
                        ? s.app.resumeButton
                        : s.app.pauseButton}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

          {!isSideNav && <View style={styles.tabBar}>{renderTabItems(false)}</View>}
        </View>
      </View>
    </>
  );

  if (hasExplicitInsets) {
    return (
      <View
        style={[
          styles.safeArea,
          {
            paddingTop: duoLayout.insets.top,
            paddingRight: duoLayout.insets.right,
            paddingBottom: duoLayout.insets.bottom,
            paddingLeft: duoLayout.insets.left,
          },
        ]}
      >
        {shellContent}
      </View>
    );
  }

  return <SafeAreaView style={styles.safeArea}>{shellContent}</SafeAreaView>;
}

export default App;
