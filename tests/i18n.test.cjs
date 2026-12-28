const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader } = require('./loadTs.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

const root = path.resolve(__dirname, '..');

function textContent(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(textContent).join(' ');
  const own = typeof node.props?.value === 'string' ? node.props.value : '';
  const placeholder = typeof node.props?.placeholder === 'string' ? node.props.placeholder : '';
  const children = Array.isArray(node.children) ? node.children.map(textContent).join(' ') : '';
  return [own, placeholder, children].filter(Boolean).join(' ');
}

function createEnglishMocks(extraNativeModules = {}) {
  const alerts = [];
  const shares = [];
  const openedUrls = [];
  return {
    alerts,
    shares,
    openedUrls,
    mocks: {
      '@react-native-async-storage/async-storage': {
        async getItem() { return null; },
        async setItem() {},
        async removeItem() {},
      },
      '../assets/guardian-shield.png': 'shield.png',
      './src/assets/guardian-shield.png': 'shield.png',
      'react-native': {
        Alert: { alert: (...args) => alerts.push(args) },
        AppState: {
          addEventListener: () => ({ remove() {} }),
        },
        Image: 'Image',
        Linking: {
          async openSettings() {},
          async openURL(url) { openedUrls.push(url); },
        },
        NativeEventEmitter: class {
          addListener() { return { remove() {} }; }
        },
        NativeModules: {
          GuardianNative: {
            getConstants: () => ({ appLanguage: 'en', localeIdentifier: 'en_US' }),
            async getLayoutMetrics() {
              return {
                width: 390,
                height: 844,
                horizontalSizeClass: 'compact',
                verticalSizeClass: 'regular',
                safeAreaInsets: { top: 47, right: 0, bottom: 34, left: 0 },
                divisionRegions: [],
                occlusionRegions: [],
              };
            },
            addListener() {},
            removeListeners() {},
          },
          ...extraNativeModules,
        },
        Platform: { OS: 'ios' },
        SafeAreaView: 'SafeAreaView',
        ScrollView: 'ScrollView',
        Share: {
          async share(payload) { shares.push(payload); },
        },
        StatusBar: 'StatusBar',
        StyleSheet: { create: (value) => value },
        Text: 'Text',
        TextInput: 'TextInput',
        TouchableOpacity: 'TouchableOpacity',
        View: 'View',
      },
    },
  };
}

test('system language detection maps zh* to zh and en / other locales to en', () => {
  const cases = [
    { nativeModules: { GuardianNative: { getConstants: () => ({ appLanguage: 'en' }) } }, expected: 'en' },
    { nativeModules: { GuardianNative: { getConstants: () => ({ appLanguage: 'zh' }) } }, expected: 'zh' },
    { nativeModules: { SettingsManager: { getConstants: () => ({ settings: { AppleLanguages: ['en-US', 'zh-Hans'] } }) } }, expected: 'en' },
    { nativeModules: { SettingsManager: { getConstants: () => ({ settings: { AppleLanguages: ['zh-Hant-TW', 'en-US'] } }) } }, expected: 'zh' },
    { nativeModules: { SettingsManager: { getConstants: () => ({ settings: { AppleLanguages: ['fr-FR'] } }) } }, expected: 'en' },
    { nativeModules: { I18nManager: { getConstants: () => ({ localeIdentifier: 'en_GB' }) } }, expected: 'en' },
    { nativeModules: { I18nManager: { getConstants: () => ({ localeIdentifier: 'zh_CN' }) } }, expected: 'zh' },
  ];

  for (const item of cases) {
    const load = createLoader({
      'react-native': {
        NativeModules: item.nativeModules,
      },
    });
    const i18n = load('src/i18n/index.ts');
    assert.equal(i18n.getAppLocale(), item.expected);
  }

  const loadParse = createLoader({});
  const { parseAppLocale } = loadParse('src/i18n/index.ts');
  assert.equal(parseAppLocale('zh-Hans-CN'), 'zh');
  assert.equal(parseAppLocale('zh_TW'), 'zh');
  assert.equal(parseAppLocale('en-US'), 'en');
  assert.equal(parseAppLocale('ja-JP'), 'en');
  assert.equal(parseAppLocale(''), undefined);
});

test('App and all screens render confirmed English UI copy without leaked Chinese characters', async () => {
  const { mocks } = createEnglishMocks();
  const load = createLoader(mocks);
  const App = load('App.tsx').default;
  const { createInitialStoredState } = load('src/storage/guardianSchema.ts');
  const { getStatusTone } = load('src/domain/guardianRules.ts');
  const { buildGuardianSnapshot } = load('src/domain/riskEngine.ts');
  const { OverviewScreen } = load('src/screens/OverviewScreen.tsx');
  const { PlacesScreen } = load('src/screens/PlacesScreen.tsx');
  const { MyScreen } = load('src/screens/MyScreen.tsx');
  const { FamilyScreen } = load('src/screens/FamilyScreen.tsx');
  const { RulesScreen } = load('src/screens/RulesScreen.tsx');
  const { FootprintsScreen } = load('src/screens/FootprintsScreen.tsx');
  const { DataManagementScreen } = load('src/screens/DataManagementScreen.tsx');

  const now = Date.parse('2026-10-15T12:00:00Z');
  const initial = createInitialStoredState(now, 'demo');
  const snapshot = buildGuardianSnapshot(initial.localEvents, { now });

  const renderText = async (element) => {
    let renderer;
    await act(async () => {
      renderer = create(element);
    });
    const text = textContent(renderer.toJSON());
    await act(async () => {
      renderer.unmount();
    });
    return text;
  };

  const appText = await renderText(React.createElement(App));
  assert.match(appText, /\bStatus\b/);
  assert.match(appText, /\bPlaces\b/);
  assert.match(appText, /\bSettings\b/);
  assert.doesNotMatch(appText, /[\u4e00-\u9fff]/);

  const overviewText = await renderText(
    React.createElement(OverviewScreen, {
      currentLocationState: 'ready',
      geofences: initial.config.geofences,
      guardianReady: true,
      guardianStatus: '',
      isGuardianOn: true,
      mode: 'device',
      now,
      snapshot,
      tone: getStatusTone(snapshot.status),
    }),
  );
  assert.match(overviewText, /AUTOMATIC MONITORING/);
  assert.doesNotMatch(overviewText, /[\u4e00-\u9fff]/);

  const placesText = await renderText(
    React.createElement(PlacesScreen, {
      geofences: initial.config.geofences,
      geofenceSyncStatus: 'synced',
      guardianReady: true,
      isGuardianOn: true,
      isGuardianPaused: false,
      mode: 'device',
      onActivateDeviceMode() {},
      onAdjustRadius() {},
      onGetCurrentLocation: async () => ({
        latitude: 30.27,
        longitude: 120.15,
        accuracy: 10,
        timestamp: new Date(now).toISOString(),
      }),
      onOpenSettings() {},
      onRemoveGeofence() {},
      onRetryGeofenceSync: async () => {},
      onSaveCurrentLocation: async () => {},
    }),
  );
  assert.match(placesText, /MONITORED PLACES/);
  assert.match(placesText, /Add Monitored Place/);
  assert.doesNotMatch(placesText, /[\u4e00-\u9fff]/);

  const myText = await renderText(
    React.createElement(MyScreen, {
      contacts: initial.config.contacts,
      events: initial.localEvents,
      geofenceCount: initial.config.geofences.length,
      geofenceSyncStatus: 'synced',
      now,
      onAddContact() {},
      onChangeSchedule() {},
      onClearLocalData: async () => {},
      onRefreshPermissions: async () => {},
      onRemoveContact() {},
      onRequestCriticalMessagingAuthorization: async () => {},
      onRefreshCriticalMessagingAuthorization: async () => {},
      onRequestMotionPermission: async () => {},
      onRequestPermissions: async () => {},
      onRetryGeofenceSync: async () => {},
      schedule: initial.config.schedule,
    }),
  );
  for (const label of [
    'Family Contacts',
    'Guardian Schedule',
    'Monitoring Mode',
    'Permissions',
    'Activity Log',
    'Diagnostics',
    'Data & Privacy',
  ]) {
    assert.equal(myText.includes(label), true, `Missing MyScreen label: ${label}`);
  }
  assert.doesNotMatch(myText, /[\u4e00-\u9fff]/);

  const familyText = await renderText(
    React.createElement(FamilyScreen, {
      contacts: initial.config.contacts,
      onAddContact() {},
      onInstallShortcut() {},
      onRemoveContact() {},
      onRequestCriticalMessagingAuthorization() {},
      onRefreshCriticalMessagingAuthorization() {},
      onSendTestNotification() {},
    }),
  );
  assert.match(familyText, /Family Contacts/);
  assert.match(familyText, /Apple Critical Messaging/);
  assert.match(familyText, /Manual Test SMS \(Shortcuts\)/);
  assert.doesNotMatch(familyText, /[\u4e00-\u9fff]/);

  const rulesText = await renderText(
    React.createElement(RulesScreen, {
      schedule: initial.config.schedule,
      onChangeSchedule() {},
    }),
  );
  assert.match(rulesText, /Guardian Rules/);
  assert.match(rulesText, /Test Mode/);
  assert.doesNotMatch(rulesText, /[\u4e00-\u9fff]/);

  const footprintsText = await renderText(
    React.createElement(FootprintsScreen, {
      events: initial.localEvents,
      now,
    }),
  );
  assert.match(footprintsText, /Activity Log Stays On-Device/);
  assert.doesNotMatch(footprintsText, /[\u4e00-\u9fff]/);

  const dataText = await renderText(
    React.createElement(DataManagementScreen, {
      onClear: async () => {},
    }),
  );
  assert.match(dataText, /Stored On This Device/);
  assert.match(dataText, /Erase All Local Data/);
  assert.doesNotMatch(dataText, /[\u4e00-\u9fff]/);
});

test('FootprintsScreen translates legacy Chinese events cleanly when running in English', async () => {
  const { mocks } = createEnglishMocks();
  const load = createLoader(mocks);
  const { FootprintsScreen } = load('src/screens/FootprintsScreen.tsx');
  const now = Date.parse('2026-10-15T12:00:00Z');

  let renderer;
  await act(async () => {
    renderer = create(
      React.createElement(FootprintsScreen, {
        events: [
          {
            id: 'legacy-1',
            type: 'RETURN_HOME',
            title: '回到家',
            description: '手机回到家的守护范围。',
            timestamp: new Date(now - 60_000).toISOString(),
            source: 'geofence',
            locationLabel: '家附近',
          },
          {
            id: 'legacy-2',
            type: 'MOTION_DETECTED',
            title: '检测到活动',
            description: '计步器检测到最近步数。',
            timestamp: new Date(now - 120_000).toISOString(),
            source: 'pedometer',
          },
        ],
        now,
      }),
    );
  });
  const text = textContent(renderer.toJSON());
  await act(async () => {
    renderer.unmount();
  });

  assert.match(text, /Returned home/);
  assert.match(text, /Near Home/);
  assert.match(text, /Activity detected/);
  assert.match(text, /Confirmed recent steps/);
  assert.doesNotMatch(text, /[\u4e00-\u9fff]/);
});

test('English FootprintsScreen and DiagnosticsScreen map built-in Chinese labels accurately while preserving custom Chinese place names', async () => {
  const { mocks } = createEnglishMocks();
  const load = createLoader(mocks);
  const { FootprintsScreen } = load('src/screens/FootprintsScreen.tsx');
  const { DiagnosticsScreen } = load('src/screens/DiagnosticsScreen.tsx');
  const now = Date.parse('2026-10-15T12:00:00Z');
  const events = [
    {
      id: 'home-area',
      type: 'RETURN_HOME',
      title: '回到家的范围',
      description: '定位已确认回到家的守护范围。',
      timestamp: new Date(now - 60_000).toISOString(),
      source: 'location',
      locationLabel: '家的范围内',
      location: { latitude: 30, longitude: 120, accuracy: 8 },
    },
    {
      id: 'away-motion',
      type: 'MOTION_DETECTED',
      title: '检测到连续步数',
      description: '计步器累计新增 12 步。',
      timestamp: new Date(now - 120_000).toISOString(),
      source: 'pedometer',
      locationLabel: '家外',
    },
    {
      id: 'custom-place',
      type: 'ENTER_WORK_AREA',
      title: '进入老家',
      description: '进入老家的守护范围。',
      timestamp: new Date(now - 180_000).toISOString(),
      source: 'geofence',
      locationLabel: '老家',
    },
    {
      id: 'custom-near-place',
      type: 'ENTER_WAYPOINT',
      title: '经过果园',
      description: '进入果园的守护范围。',
      timestamp: new Date(now - 240_000).toISOString(),
      source: 'geofence',
      locationLabel: '果园附近',
    },
    {
      id: 'outside-risk',
      type: 'NO_MOTION_FOR_LONG_TIME',
      title: '在家外长时间没有明显移动',
      description: '已长时间未移动。',
      timestamp: new Date(now - 300_000).toISOString(),
      source: 'motion',
      locationLabel: '守护地点外',
    },
  ];

  let footprintsRenderer;
  await act(async () => {
    footprintsRenderer = create(React.createElement(FootprintsScreen, { events, now }));
  });
  const footprintsText = textContent(footprintsRenderer.toJSON());
  await act(async () => { footprintsRenderer.unmount(); });

  assert.match(footprintsText, /Within Home area/);
  assert.match(footprintsText, /Away from home/);
  assert.match(footprintsText, /老家/);
  assert.match(footprintsText, /Near 果园/);
  assert.doesNotMatch(footprintsText, /Outside monitored places/);

  let diagnosticsRenderer;
  await act(async () => {
    diagnosticsRenderer = create(
      React.createElement(DiagnosticsScreen, {
        input: {
          mode: 'device',
          now,
          geofenceSyncStatus: 'synced',
          geofenceCount: 2,
          currentLocationState: 'ready',
          permissions: {
            location: 'always',
            locationAccuracy: 'full',
            motion: 'authorized',
            notifications: 'notDetermined',
            backgroundRefresh: 'available',
          },
          status: {
            isGuardianOn: true,
            isMonitoring: true,
            isInActiveWindow: true,
            pendingEventCount: 0,
            monitoringMode: 'test',
          },
          events,
        },
        async onRefresh() {},
      }),
    );
  });
  const diagnosticsText = textContent(diagnosticsRenderer.toJSON());
  await act(async () => { diagnosticsRenderer.unmount(); });

  assert.match(diagnosticsText, /Within Home area/);
  assert.match(diagnosticsText, /Away from home/);
  assert.match(diagnosticsText, /老家/);
  assert.match(diagnosticsText, /Near 果园/);
});

test('DiagnosticsScreen memoized timelines update immediately on runtime locale switch', async () => {
  const { mocks } = createEnglishMocks();
  const load = createLoader(mocks);
  const { setAppLocale } = load('src/i18n/index.ts');
  const { DiagnosticsScreen } = load('src/screens/DiagnosticsScreen.tsx');
  const now = Date.parse('2026-10-15T12:00:00Z');
  const input = {
    mode: 'device',
    now,
    geofenceSyncStatus: 'synced',
    geofenceCount: 1,
    currentLocationState: 'ready',
    permissions: {
      location: 'always',
      locationAccuracy: 'full',
      motion: 'authorized',
      notifications: 'notDetermined',
      backgroundRefresh: 'available',
    },
    status: {
      isGuardianOn: true,
      isMonitoring: true,
      isInActiveWindow: true,
      pendingEventCount: 0,
      monitoringMode: 'test',
      reliability: {
        lastRestoreAt: now - 30_000,
        lastRestoreSucceeded: true,
      },
    },
    events: [],
  };

  setAppLocale('zh');
  let renderer;
  try {
    await act(async () => {
      renderer = create(React.createElement(DiagnosticsScreen, { input, async onRefresh() {} }));
    });
    assert.match(textContent(renderer.toJSON()), /守护恢复成功/);
    await act(async () => {
      setAppLocale('en');
    });
    const after = textContent(renderer.toJSON());
    assert.match(after, /Native Monitoring Restored/);
    assert.doesNotMatch(after, /守护恢复成功/);
  } finally {
    setAppLocale(undefined);
    if (renderer) await act(async () => { renderer.unmount(); });
  }
});

test('English domain modules, diagnostics privacy allowlist, and Shortcut boundary work cleanly', () => {
  const { mocks } = createEnglishMocks();
  const load = createLoader(mocks);
  const { parseGuardianConfig } = load('src/domain/validation.ts');
  const { standardModeBlocker } = load('src/domain/monitoringPolicy.ts');
  const {
    SHORTCUT_NOTIFICATION_NAME,
    buildShortcutNotificationUrl,
    composeShortcutTestMessage,
  } = load('src/native/shortcutNotification.ts');
  const { buildGuardianDiagnosticReport } = load('src/screens/DiagnosticsScreen.tsx');

  assert.throws(() => parseGuardianConfig(null), /Invalid configuration format/);
  const blocker = standardModeBlocker(
    {
      geofences: [],
      contacts: [],
      schedule: {
        monitoringMode: 'standard',
        startTime: '07:00',
        expectedReturnTime: '18:00',
        noMotionThresholdMinutes: 120,
        locationLostThresholdMinutes: 120,
        escalationDelayMinutes: 10,
      },
    },
    undefined,
    false,
  );
  assert.match(blocker, /Home/);

  // Shortcut identifier stays unchanged so the signed iCloud shortcut keeps resolving.
  assert.equal(SHORTCUT_NOTIFICATION_NAME, '到家了么短信通知 V3');
  const testSms = composeShortcutTestMessage('Alex');
  assert.match(testSms, /^\[I Am Home\] Test Notification/);
  assert.match(testSms, /Alex,/);
  const shortcutUrl = buildShortcutNotificationUrl({ phone: '+14155550101', message: testSms });
  assert.ok(shortcutUrl.startsWith('shortcuts://run-shortcut?name='));

  const now = Date.parse('2026-10-15T12:00:00Z');
  const secret = 'PRIVATE_EN_SECRET_+14155550199';
  const report = buildGuardianDiagnosticReport({
    mode: 'device',
    now,
    geofenceSyncStatus: 'synced',
    geofenceCount: 1,
    currentLocationState: 'ready',
    currentLocation: {
      latitude: 37.7749,
      longitude: -122.4194,
      accuracy: 10,
      timestamp: new Date(now - 5000).toISOString(),
    },
    currentPlace: { label: secret, radius: secret },
    permissions: {
      location: 'PRIVATE_UNKNOWN',
      locationAccuracy: 'full',
      motion: 'authorized',
      notifications: 'notDetermined',
      backgroundRefresh: 'available',
    },
    status: {
      isGuardianOn: true,
      isMonitoring: true,
      isInActiveWindow: true,
      pendingEventCount: 0,
      monitoringMode: 'test',
      lastError: secret,
    },
    events: [],
    criticalMessaging: {
      apiAvailable: true,
      buildConfigured: false,
      automaticSendingEnabled: false,
      requiresBackgroundExecution: true,
      readiness: 'buildNotConfigured',
      recipients: [{ id: '1', name: secret, phoneNumber: secret, priority: 1 }],
      authorizations: [],
      policy: { validityMinutes: 30, maximumAttempts: 3, retryDelaysSeconds: [60], cooldownMinutes: 10 },
      operations: [],
    },
  });

  assert.match(report, /^I Am Home · Diagnostics Report/m);
  assert.match(report, /\[Monitoring Runtime\]/);
  assert.match(report, /Location: Unconfirmed/);
  assert.doesNotMatch(report, /PRIVATE_EN_SECRET|4155550199|37\.7749|-122\.4194/);
  assert.doesNotMatch(report, /[\u4e00-\u9fff]/);
});

test('iOS localized resources, Info.plist release gate base, and Xcode project wiring are intact', () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  const enInfo = read('ios/DaojiaShuoYisheng/en.lproj/InfoPlist.strings');
  const zhInfo = read('ios/DaojiaShuoYisheng/zh-Hans.lproj/InfoPlist.strings');
  assert.match(enInfo, /"CFBundleDisplayName"\s*=\s*"I Am Home";/);
  assert.match(zhInfo, /"CFBundleDisplayName"\s*=\s*"到家了么";/);
  for (const key of [
    'NSLocationWhenInUseUsageDescription',
    'NSLocationAlwaysAndWhenInUseUsageDescription',
    'NSMotionUsageDescription',
    'NSCriticalMessagingUsageDescription',
  ]) {
    assert.ok(enInfo.includes(key), `Missing ${key} in en.lproj/InfoPlist.strings`);
    assert.ok(zhInfo.includes(key), `Missing ${key} in zh-Hans.lproj/InfoPlist.strings`);
  }

  const enLaunch = read('ios/DaojiaShuoYisheng/en.lproj/LaunchScreen.strings');
  const zhLaunch = read('ios/DaojiaShuoYisheng/zh-Hans.lproj/LaunchScreen.strings');
  assert.match(enLaunch, /"I Am Home"/);
  assert.match(zhLaunch, /"到家了么"/);

  const enLocalizable = read('ios/DaojiaShuoYisheng/en.lproj/Localizable.strings');
  const zhLocalizable = read('ios/DaojiaShuoYisheng/zh-Hans.lproj/Localizable.strings');
  assert.match(enLocalizable, /"app\.display_name"\s*=\s*"I Am Home";/);
  assert.match(zhLocalizable, /"app\.display_name"\s*=\s*"到家了么";/);

  // Base Info.plist must remain intact for release-preflight gate; iOS resolves en.lproj at runtime.
  const infoPlist = read('ios/DaojiaShuoYisheng/Info.plist');
  assert.match(infoPlist, /<key>CFBundleDisplayName<\/key>\s*<string>到家了么<\/string>/);

  const pbxproj = read('ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj');
  assert.match(pbxproj, /zh-Hans/);
  assert.match(pbxproj, /GuardianLocalization\.swift in Sources/);
  assert.match(pbxproj, /InfoPlist\.strings in Resources/);
  assert.match(pbxproj, /Localizable\.strings in Resources/);
  assert.match(pbxproj, /LaunchScreen\.storyboard in Resources/);
});
