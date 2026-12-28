const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { create, act } = require('react-test-renderer');
const { createLoader } = require('./loadTs.cjs');

global.IS_REACT_ACT_ENVIRONMENT = true;

const load = createLoader({
  '@react-native-async-storage/async-storage': {},
  '../assets/guardian-shield.png': 'shield.png',
  'react-native': {
    Alert: { alert() {} },
    Image: 'Image',
    Linking: { async openSettings() {}, async openURL() {} },
    NativeModules: {},
    Platform: { OS: 'ios' },
    Share: { async share() {} },
    StyleSheet: { create: (value) => value },
    Text: 'Text',
    TextInput: 'TextInput',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
  },
});

const {
  SIDE_RAIL_WIDTH,
  fallbackLayoutMetrics,
  parseLayoutMetrics,
  resolveDuoLayout,
} = load('src/layout/duoLayout.ts');
const { OverviewScreen } = load('src/screens/OverviewScreen.tsx');
const { PlacesScreen } = load('src/screens/PlacesScreen.tsx');
const { MyScreen } = load('src/screens/MyScreen.tsx');
const { createInitialStoredState } = load('src/storage/guardianSchema.ts');

test('folded 5.4-inch iPhone Duo cover screen keeps compact single-pane layout and bottom bar', () => {
  const layout = resolveDuoLayout({
    width: 466,
    height: 678,
    horizontalSizeClass: 'compact',
    verticalSizeClass: 'regular',
    safeAreaInsets: { top: 54, right: 0, bottom: 34, left: 0 },
    divisionRegions: [],
    occlusionRegions: [],
  });
  assert.equal(layout.navigationPlacement, 'bottom');
  assert.equal(layout.sideRailWidth, 0);
  assert.equal(layout.paneLayout, 'single');
  assert.equal(layout.useMasterDetail, false);
  assert.equal(layout.hasActiveHinge, false);
  assert.equal(layout.isNarrow, false);
  assert.deepEqual(layout.insets, { top: 54, right: 0, bottom: 34, left: 0 });
});

test('unfolded 7.6-inch iPhone Duo with vertical hinge uses side rail and crease-free dual panes', () => {
  const layout = resolveDuoLayout({
    width: 626,
    height: 890,
    horizontalSizeClass: 'regular',
    verticalSizeClass: 'regular',
    safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 },
    divisionRegions: [{ x: 308, y: 0, width: 10, height: 890 }],
    occlusionRegions: [{ x: 580, y: 8, width: 32, height: 32 }],
  });
  assert.equal(layout.navigationPlacement, 'side');
  assert.equal(layout.sideRailWidth, SIDE_RAIL_WIDTH);
  assert.equal(layout.paneLayout, 'dual-horizontal');
  assert.equal(layout.useMasterDetail, true);
  assert.equal(layout.hasActiveHinge, true);
  // Top-right corner camera occlusion expands top inset independently without doubling left/right.
  assert.equal(layout.insets.top, 40);
  assert.equal(layout.insets.left, 0);
  assert.equal(layout.insets.right, 0);
  assert.ok(layout.horizontalSplit);
  assert.ok(layout.horizontalSplit.leftWidth >= 200);
  assert.ok(layout.horizontalSplit.rightWidth >= 200);
  assert.ok(layout.horizontalSplit.gapWidth >= 16);
  assert.equal(
    SIDE_RAIL_WIDTH +
      layout.horizontalSplit.leftWidth +
      layout.horizontalSplit.gapWidth +
      layout.horizontalSplit.rightWidth <=
      626,
    true,
  );
});

test('half-folded flex mode with horizontal hinge splits top and bottom panes around the crease', () => {
  const layout = resolveDuoLayout({
    width: 890,
    height: 626,
    horizontalSizeClass: 'regular',
    verticalSizeClass: 'regular',
    safeAreaInsets: { top: 20, right: 0, bottom: 20, left: 0 },
    divisionRegions: [{ x: 0, y: 308, width: 890, height: 10 }],
    occlusionRegions: [],
  });
  assert.equal(layout.navigationPlacement, 'side');
  assert.equal(layout.paneLayout, 'dual-vertical');
  assert.equal(layout.hasActiveHinge, true);
  assert.ok(layout.verticalSplit);
  assert.ok(layout.verticalSplit.topHeight >= 180);
  assert.ok(layout.verticalSplit.bottomHeight >= 180);
  assert.ok(layout.verticalSplit.gapHeight >= 16);
});

test('asymmetric safe areas and narrow Split View widths are preserved independently', () => {
  const asymmetric = resolveDuoLayout({
    width: 480,
    height: 680,
    horizontalSizeClass: 'compact',
    verticalSizeClass: 'regular',
    safeAreaInsets: { top: 20, right: 44, bottom: 20, left: 8 },
    divisionRegions: [],
    occlusionRegions: [],
  });
  assert.deepEqual(asymmetric.insets, { top: 20, right: 44, bottom: 20, left: 8 });

  const narrowSplit = resolveDuoLayout(fallbackLayoutMetrics(320, 844));
  assert.equal(narrowSplit.isNarrow, true);
  assert.equal(narrowSplit.contentPaddingHorizontal, 14);
  assert.equal(narrowSplit.navigationPlacement, 'bottom');
  assert.equal(narrowSplit.paneLayout, 'single');
});

test('parseLayoutMetrics validates native payloads and rejects malformed data', () => {
  assert.equal(parseLayoutMetrics(null), undefined);
  assert.equal(parseLayoutMetrics({ width: 0, height: 800 }), undefined);
  assert.equal(parseLayoutMetrics({ width: NaN, height: 800 }), undefined);
  const parsed = parseLayoutMetrics({
    width: 626,
    height: 890,
    horizontalSizeClass: 'regular',
    verticalSizeClass: 'unknown',
    safeAreaInsets: { top: 24, right: -5, bottom: 20, left: 'bad' },
    divisionRegions: [{ x: 308, y: 0, width: 10, height: 890 }, { x: 0, y: 0, width: 0, height: 10 }],
    occlusionRegions: [],
  });
  assert.equal(parsed.horizontalSizeClass, 'regular');
  assert.equal(parsed.verticalSizeClass, 'unspecified');
  assert.deepEqual(parsed.safeAreaInsets, { top: 24, right: 0, bottom: 20, left: 0 });
  assert.equal(parsed.divisionRegions.length, 1);
});

test('OverviewScreen, PlacesScreen and MyScreen render crease-avoiding dual panes when unfolded', async () => {
  const now = Date.parse('2026-09-28T10:00:00Z');
  const unfolded = resolveDuoLayout({
    width: 890,
    height: 626,
    horizontalSizeClass: 'regular',
    verticalSizeClass: 'regular',
    safeAreaInsets: { top: 20, right: 0, bottom: 20, left: 0 },
    divisionRegions: [{ x: 440, y: 0, width: 10, height: 626 }],
    occlusionRegions: [],
  });
  const seed = createInitialStoredState(now, 'demo');
  let renderer;
  await act(async () => {
    renderer = create(
      React.createElement(MyScreen, {
        contacts: seed.config.contacts,
        geofenceSyncStatus: 'synced',
        events: [],
        layout: unfolded,
        now,
        schedule: seed.config.schedule,
        onAddContact() {},
        onChangeSchedule() {},
        async onClearLocalData() {},
        async onRefreshPermissions() {},
        onRemoveContact() {},
        async onRequestCriticalMessagingAuthorization() {},
        async onRefreshCriticalMessagingAuthorization() {},
        async onRequestMotionPermission() {},
        async onRequestPermissions() {},
        async onRetryGeofenceSync() {},
      }),
    );
  });
  try {
    const copy = renderer.root.findAllByType('Text').map((n) => n.children.join('')).join('\n');
    // Master menu AND default detail pane ("守护诊断") render simultaneously without a back button.
    assert.match(copy, /家人联系方式/);
    assert.match(copy, /今天的守护记录/);
    assert.doesNotMatch(copy, /‹ 我的/);
  } finally {
    await act(async () => renderer.unmount());
  }

  await act(async () => {
    renderer = create(
      React.createElement(OverviewScreen, {
        currentLocationState: 'idle',
        geofences: seed.config.geofences,
        guardianReady: true,
        guardianStatus: '',
        isGuardianOn: true,
        layout: unfolded,
        mode: 'device',
        now,
        snapshot: {
          status: 'safe',
          headline: '状态正常',
          detail: '最近活动正常',
          lastSafeSignal: '刚刚',
          locationLabel: '家的范围内',
          events: [],
        },
        tone: { label: '安全', background: '#E8F5EF', foreground: '#17684A', accent: '#2E8B68' },
      }),
    );
  });
  try {
    const copy = renderer.root.findAllByType('Text').map((n) => n.children.join('')).join('\n');
    assert.match(copy, /状态正常/);
    assert.match(copy, /家人短信尚未准备/);
  } finally {
    await act(async () => renderer.unmount());
  }

  await act(async () => {
    renderer = create(
      React.createElement(PlacesScreen, {
        geofences: seed.config.geofences,
        geofenceSyncStatus: 'synced',
        guardianReady: true,
        isGuardianOn: true,
        isGuardianPaused: false,
        layout: unfolded,
        mode: 'device',
        onActivateDeviceMode() {},
        onAdjustRadius() {},
        async onGetCurrentLocation() { throw Error('unused'); },
        onOpenSettings() {},
        onRemoveGeofence() {},
        async onRetryGeofenceSync() {},
        async onSaveCurrentLocation() {},
      }),
    );
  });
  try {
    const copy = renderer.root.findAllByType('Text').map((n) => n.children.join('')).join('\n');
    assert.match(copy, /已守护 3 个地点/);
    assert.match(copy, /添加守护地点/);
  } finally {
    await act(async () => renderer.unmount());
  }

  const flexHorizontal = resolveDuoLayout({
    width: 890,
    height: 626,
    horizontalSizeClass: 'regular',
    verticalSizeClass: 'regular',
    safeAreaInsets: { top: 20, right: 0, bottom: 20, left: 0 },
    divisionRegions: [{ x: 0, y: 308, width: 890, height: 10 }],
    occlusionRegions: [],
  });
  await act(async () => {
    renderer = create(
      React.createElement(OverviewScreen, {
        currentLocationState: 'idle',
        geofences: seed.config.geofences,
        guardianReady: true,
        guardianStatus: '',
        isGuardianOn: true,
        layout: flexHorizontal,
        mode: 'device',
        now,
        snapshot: {
          status: 'safe',
          headline: '状态正常',
          detail: '最近活动正常',
          lastSafeSignal: '刚刚',
          locationLabel: '家的范围内',
          events: [],
        },
        tone: { label: '安全', background: '#E8F5EF', foreground: '#17684A', accent: '#2E8B68' },
      }),
    );
  });
  try {
    const topPane = renderer.root.findAllByType('View').find(
      (node) => Array.isArray(node.props.style) && node.props.style.some((part) => part && typeof part.minHeight === 'number'),
    );
    assert.ok(topPane);
    const minHeightEntry = topPane.props.style.find((part) => part && typeof part.minHeight === 'number');
    assert.equal(minHeightEntry.minHeight, flexHorizontal.verticalSplit.topHeight - 22);
  } finally {
    await act(async () => renderer.unmount());
  }
});

test('iOS native code avoids UIScreen.main.bounds and bridges iOS 27.1 reserved regions', () => {
  const appDelegate = fs.readFileSync(
    path.join(__dirname, '../ios/DaojiaShuoYisheng/AppDelegate.swift'),
    'utf8',
  );
  const swiftBridge = fs.readFileSync(
    path.join(__dirname, '../ios/GuardianCore/GuardianNativeModule.swift'),
    'utf8',
  );
  const objcBridge = fs.readFileSync(
    path.join(__dirname, '../ios/GuardianCore/GuardianNativeModule.m'),
    'utf8',
  );
  const plist = fs.readFileSync(
    path.join(__dirname, '../ios/DaojiaShuoYisheng/Info.plist'),
    'utf8',
  );
  assert.doesNotMatch(appDelegate, /UIScreen\.main/);
  assert.match(appDelegate, /GuardianLayoutMetricsCenter\.shared\.attach/);
  assert.match(swiftBridge, /reservedRegions\(kind:\s*\.division\)/);
  assert.match(swiftBridge, /reservedRegions\(kind:\s*\.occlusion\)/);
  assert.match(swiftBridge, /func getLayoutMetrics\(/);
  assert.match(objcBridge, /RCT_EXTERN_METHOD\(getLayoutMetrics:/);
  assert.match(plist, /UIInterfaceOrientationPortraitUpsideDown/);
});
