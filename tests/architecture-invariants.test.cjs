const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parsePlist, parsePbxProject } = require('../scripts/config-parsers.cjs');
const { createLoader } = require('./loadTs.cjs');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');

function walkFiles(dir, predicate) {
  const results = [];
  for (const entry of fs.readdirSync(path.join(root, ...dir.split('/')), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(rel, predicate));
    else if (predicate(rel)) results.push(rel);
  }
  return results.sort();
}

function stripSwiftComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
}

test('all native source and test files are uniquely wired into Xcode PBXSourcesBuildPhase', () => {
  const { objects } = parsePbxProject(read('ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj'));
  const targetSources = (targetName) => {
    const target = Object.values(objects).find(
      (entry) => entry.isa === 'PBXNativeTarget' && entry.name === targetName,
    );
    assert.ok(target, `missing target ${targetName}`);
    return target.buildPhases
      .map((id) => objects[id])
      .filter((phase) => phase?.isa === 'PBXSourcesBuildPhase')
      .flatMap((phase) => phase.files ?? [])
      .map((id) => objects[objects[id]?.fileRef]?.path);
  };

  const appSources = targetSources('DaojiaShuoYisheng');
  const expectedCore = fs
    .readdirSync(path.join(root, 'ios/GuardianCore'))
    .filter((f) => /\.(swift|m|mm)$/.test(f));
  const expectedApp = fs
    .readdirSync(path.join(root, 'ios/DaojiaShuoYisheng'))
    .filter((f) => /\.(swift|m|mm)$/.test(f))
    .map((f) => `DaojiaShuoYisheng/${f}`);
  for (const file of [...expectedCore, ...expectedApp]) {
    assert.equal(
      appSources.filter((s) => s === file).length,
      1,
      `expected ${file} uniquely in DaojiaShuoYisheng Sources`,
    );
  }

  const testSources = targetSources('DaojiaShuoYishengTests');
  const expectedTests = fs
    .readdirSync(path.join(root, 'ios/GuardianCoreTests'))
    .filter((f) => f.endsWith('.swift'));
  for (const file of expectedTests) {
    assert.equal(
      testSources.filter((s) => s === file).length,
      1,
      `expected ${file} uniquely in DaojiaShuoYishengTests Sources`,
    );
  }
});

test('JS, Objective-C, and Swift native bridge contracts match 1-to-1 and preserve receiver', () => {
  const mSource = read('ios/GuardianCore/GuardianNativeModule.m');
  const swiftSource = read('ios/GuardianCore/GuardianNativeModule.swift');
  const tsSource = read('src/native/GuardianNative.ts');
  const storageProtectionSource = read('src/native/storageProtection.ts');

  const mMethods = [...mSource.matchAll(/RCT_EXTERN_METHOD\((\w+)/g)].map((m) => m[1]).sort();
  const swiftMethods = [...swiftSource.matchAll(/@objc\((\w+):/g)].map((m) => m[1]).sort();
  assert.deepEqual(mMethods, swiftMethods, 'ObjC .m and Swift @objc methods must match 1-to-1');

  const tsDelegated = [...tsSource.matchAll(/delegate\('(\w+)'\)/g)].map((m) => m[1]);
  assert.ok(
    storageProtectionSource.includes('native.checkLocalStorage('),
    'checkLocalStorage must remain wired through storageProtection.ts',
  );
  const jsBridged = new Set([...tsDelegated, 'checkLocalStorage']);
  for (const method of mMethods) {
    assert.ok(jsBridged.has(method), `native method ${method} missing JS bridge binding`);
  }
  assert.doesNotMatch(
    tsSource,
    /\.\.\.\s*native\b/,
    'GuardianNative.ts must never spread NativeModules.GuardianNative',
  );
});

test('guardedNativeRead timeout is restricted strictly to side-effect-free reads', () => {
  const tsSource = read('src/native/GuardianNative.ts');
  const guardedBindings = [
    ...tsSource.matchAll(/(\w+)\s*:\s*guardedNativeRead\s*\(/g),
  ].map((m) => m[1]).sort();
  assert.deepEqual(
    guardedBindings,
    ['getCurrentStatus', 'getPermissions'],
    'only side-effect-free read methods may use guardedNativeRead',
  );
  for (const file of walkFiles('src', (rel) => /\.(ts|tsx)$/.test(rel) && !rel.endsWith('nativeReadGuard.ts'))) {
    if (file === 'src/native/GuardianNative.ts') continue;
    assert.doesNotMatch(
      read(file),
      /\bguardedNativeRead\s*\(/,
      `${file} must not wrap additional native operations in guardedNativeRead`,
    );
  }
});

test('runtime logging omits raw errors, PII, coordinates, and debug console calls', () => {
  for (const file of ['App.tsx', ...walkFiles('src', (rel) => /\.(ts|tsx)$/.test(rel))]) {
    assert.doesNotMatch(
      read(file),
      /\bconsole\.(log|warn|error|info|debug)\s*\(/,
      `unexpected console call in ${file}`,
    );
  }
  const swiftFiles = [
    ...walkFiles('ios/GuardianCore', (rel) => rel.endsWith('.swift')),
    ...walkFiles('ios/DaojiaShuoYisheng', (rel) => rel.endsWith('.swift')),
  ];
  for (const file of swiftFiles) {
    const clean = stripSwiftComments(read(file));
    assert.doesNotMatch(clean, /\bprint\s*\(/, `unexpected print() in ${file}`);
    for (const line of clean.split(/\r?\n/)) {
      if (!/\bNSLog\s*\(/.test(line)) continue;
      assert.match(
        line,
        /GuardianCoreError\.safeSummary\(/,
        `NSLog in ${file} must sanitize errors with GuardianCoreError.safeSummary`,
      );
      assert.doesNotMatch(
        line,
        /localizedDescription|phoneNumber|coordinate|messageText|fileURL/,
        `NSLog in ${file} must not log raw PII or paths`,
      );
    }
  }
});

test('Shortcuts stay strictly manual-test-only with no native URL launches or hardcoded phones', () => {
  const nativeFiles = [
    ...walkFiles('ios/GuardianCore', (rel) => /\.(swift|m|mm)$/.test(rel)),
    ...walkFiles('ios/DaojiaShuoYisheng', (rel) => /\.(swift|m|mm|plist)$/.test(rel)),
  ];
  for (const file of nativeFiles) {
    const source = read(file);
    assert.doesNotMatch(source, /shortcuts:\/\/|run-shortcut/, `native code must not invoke Shortcuts: ${file}`);
  }
  const plist = parsePlist(read('tools/shortcuts/DaojiaNotification.plist'));
  assert.equal(plist.WFWorkflowHasShortcutInputVariables, true);
  const sendAction = plist.WFWorkflowActions.find(
    (action) => action.WFWorkflowActionIdentifier === 'is.workflow.actions.sendmessage',
  );
  assert.ok(sendAction, 'shortcut template must include sendmessage action');
  assert.equal(sendAction.WFWorkflowActionParameters.ShowWhenRun, false);
  const rawPlist = read('tools/shortcuts/DaojiaNotification.plist')
    .replace(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/gi, '')
    .replace(/<key>TeamIdentifier<\/key>\s*<string>0+<\/string>/g, '')
    .replace(/<integer>\d+<\/integer>/g, '');
  assert.doesNotMatch(rawPlist, /\d{7,}/, 'shortcut template must not embed phone numbers');
});

test('Critical Messaging stays disabled without entitlements and enforces dual-layer safety guards', () => {
  const info = parsePlist(read('ios/DaojiaShuoYisheng/Info.plist'));
  assert.equal(info.GuardianCriticalMessagingEnabled, false);
  const entitlements = walkFiles('ios', (rel) => rel.endsWith('.entitlements'));
  assert.deepEqual(entitlements, [], 'no .entitlements files permitted while Critical Messaging is disabled');
  assert.doesNotMatch(
    read('ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj'),
    /CODE_SIGN_ENTITLEMENTS|critical-messaging/i,
  );

  const cm = stripSwiftComments(read('ios/GuardianCore/GuardianCriticalMessaging.swift'));
  assert.match(cm, /static let validityInterval:\s*TimeInterval\s*=\s*30 \* 60/);
  assert.match(cm, /static let retryDelays:\s*\[TimeInterval\]\s*=\s*\[60,\s*5 \* 60\]/);
  assert.match(cm, /static let cooldownInterval:\s*TimeInterval\s*=\s*10 \* 60/);
  assert.match(cm, /static let sendingLease:\s*TimeInterval\s*=\s*2 \* 60/);
  assert.match(cm, /guard operation\.isTest != true else/);
  assert.match(cm, /guard GuardianCriticalMessagingCapability\.enabledForBuild else/);
});

test('product architecture hard limits and honest copy boundaries stay enforced', () => {
  const app = read('App.tsx');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies['react-native-maps'], undefined, 'no map dependency allowed');
  assert.match(app, /type TabKey = 'status' \| 'places' \| 'me';/);
  assert.match(app, /allowedPlaceRadii = new Set\(\[150, 300, 500\]\)/);
  assert.match(read('src/screens/PlacesScreen.tsx'), /radiusOptions = \[150, 300, 500\] as const/);

  const validation = read('src/domain/validation.ts');
  assert.match(validation, /geofences\.length <= 20/);
  assert.match(validation, /contacts\.length <= 3/);
  assert.match(read('ios/GuardianCore/GuardianGeofence.swift'), /fences\.count <= 20/);
  assert.match(read('ios/GuardianCore/GuardianCriticalMessaging.swift'), /contacts\.count <= 3/);

  for (const file of ['App.tsx', ...walkFiles('src', (rel) => /\.(ts|tsx)$/.test(rel))]) {
    assert.doesNotMatch(read(file), /我没事/, `self-check button copy forbidden in ${file}`);
  }

  for (const file of ['src/i18n/zh.ts', 'src/i18n/en.ts']) {
    for (const [index, line] of read(file).split(/\r?\n/).entries()) {
      if (/(已送达|家人已收到|人在屋内|guaranteed delivery|indoors)/i.test(line)) {
        assert.match(
          line,
          /(不代表|不等于|不能|不会|not\s+)/i,
          `dishonest delivery/indoor claim without negation at ${file}:${index + 1}`,
        );
      }
    }
  }
});

test('Swift native core has no unlocalized hardcoded Chinese string literals', () => {
  const swiftFiles = [
    ...walkFiles('ios/GuardianCore', (rel) => rel.endsWith('.swift')),
    ...walkFiles('ios/DaojiaShuoYisheng', (rel) => rel.endsWith('.swift')),
  ];
  const offenders = [];
  for (const file of swiftFiles) {
    const lines = stripSwiftComments(read(file)).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const prev = (lines[i - 1] ?? '').trim();
      if (!/[\u4e00-\u9fff]/.test(line)) continue;
      if (/\bzh:\s*"/.test(line)) continue;
      if (/GuardianL10n\.isChinese/.test(line) || /GuardianL10n\.isChinese/.test(prev)) continue;
      if (file.endsWith('GuardianCriticalMessaging.swift') && line.includes('"家外"')) continue;
      offenders.push(`${file}:${i + 1}: ${line}`);
    }
  }
  assert.deepEqual(offenders, [], `unlocalized Chinese strings in Swift:\n${offenders.join('\n')}`);
});

test('storage protection and schema version invariants stay aligned across JS v4 and native v6', () => {
  assert.match(read('src/storage/guardianSchema.ts'), /schemaVersion:\s*4;/);
  const storeSwift = stripSwiftComments(read('ios/GuardianCore/GuardianEventStore.swift'));
  assert.match(storeSwift, /var version = 6\b/);
  assert.match(
    storeSwift,
    /state = next[\s\S]{0,120}try GuardianStorageProtection\.protectFile\(fileURL\)/,
    'GuardianEventStore.commit must update in-memory state after atomic replace and before protectFile check',
  );

  const protectionSwift = stripSwiftComments(read('ios/GuardianCore/GuardianStorageProtection.swift'));
  assert.match(protectionSwift, /FileProtectionType\.completeUntilFirstUserAuthentication/);
  assert.match(protectionSwift, /values\.isExcludedFromBackup = true/);
  assert.doesNotMatch(
    protectionSwift,
    /prepareDirectory\([^)]*RCTAsyncLocalStorage_V1/,
    'never pre-create RCTAsyncLocalStorage_V1 final directory',
  );
});

test('all delegated native write, control, and deletion methods bypass guardedNativeRead timeouts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tsSource = read('src/native/GuardianNative.ts');
  const delegated = [...tsSource.matchAll(/delegate\('(\w+)'\)/g)]
    .map((m) => m[1])
    .filter((name) => !['getCurrentStatus', 'getPermissions'].includes(name));
  assert.ok(delegated.includes('setNotificationContacts'));
  assert.ok(delegated.includes('setGeofences'));
  assert.ok(delegated.includes('setMonitoringPolicy'));
  assert.ok(delegated.includes('clearLocalData'));
  assert.ok(delegated.includes('beginDataDeletion'));

  let resolveGate;
  const gate = new Promise((resolve) => {
    resolveGate = resolve;
  });
  const raw = {
    getCurrentStatus: async () => ({
      isGuardianOn: false,
      isGuardianPaused: true,
      isMonitoring: false,
      isInActiveWindow: false,
      pendingEventCount: 0,
    }),
    getPermissions: async () => ({
      location: 'notDetermined',
      locationAccuracy: 'unknown',
      motion: 'notDetermined',
      notifications: 'notDetermined',
      backgroundRefresh: 'available',
    }),
  };
  for (const name of delegated) raw[name] = () => gate;

  const nativeLoad = createLoader({
    'react-native': { Platform: { OS: 'ios' }, NativeModules: { GuardianNative: raw } },
  });
  const native = nativeLoad('src/native/GuardianNative.ts').getGuardianNative();
  for (const name of delegated) {
    assert.equal(native[name](), gate, `${name} must preserve the original pending operation`);
  }
  t.mock.timers.tick(60_000);
  await Promise.resolve();
  resolveGate();
  await gate;
});

test('App.tsx serializes geofence/policy writes, flushes before beginDataDeletion, and guards foreground retry', () => {
  const appSource = read('App.tsx');
  assert.doesNotMatch(
    appSource,
    /(?:native|getGuardianNative\(\))\.set(?:Geofences|MonitoringPolicy)\s*\(/,
    'App.tsx must route geofence and policy writes through serialized sync controllers',
  );

  const activeStart = appSource.indexOf("AppState.addEventListener('change'");
  assert.ok(activeStart >= 0, 'AppState active listener missing');
  const activeSlice = appSource.slice(activeStart, activeStart + 500);
  assert.match(activeSlice, /if\s*\(!canUseData\(\)\)\s*return/, 'foreground retry must check canUseData() first');

  const clearStart = appSource.indexOf('const clearLocalData = async () =>');
  const clearEnd = appSource.indexOf('beginDataDeletion()', clearStart);
  assert.ok(clearStart >= 0 && clearEnd > clearStart, 'clearLocalData -> beginDataDeletion sequence missing');
  const clearSlice = appSource.slice(clearStart, clearEnd);
  for (const handle of ['eventSync', 'fences', 'control', 'policies']) {
    assert.match(clearSlice, new RegExp(`${handle}\\?\\.stop\\(\\)`), `${handle} must stop before beginDataDeletion`);
    assert.match(clearSlice, new RegExp(`${handle}\\?\\.flush\\(`), `${handle} must flush before beginDataDeletion`);
  }
});

test('diagnostic report and summary fail closed on prototype keys and non-string enum poison inputs', () => {
  const mocks = {
    'react-native': {
      Platform: { OS: 'ios', select: (x) => x.ios ?? x.default },
      StyleSheet: { create: (v) => v },
      Share: { async share() {} },
    },
  };
  for (const lang of ['zh', 'en']) {
    const load = createLoader({ ...mocks, 'react-native': { ...mocks['react-native'] } });
    load('src/i18n/index.ts').setAppLocale(lang);
    const { buildGuardianDiagnosticReport, guardianDiagnosticsSummary } = load('src/screens/DiagnosticsScreen.tsx');
    const summary = guardianDiagnosticsSummary({
      mode: 'device',
      now: Date.parse('2026-10-15T12:00:00Z'),
      status: {
        isGuardianOn: true,
        isMonitoring: true,
        isGuardianPaused: false,
        isInActiveWindow: true,
        pendingEventCount: 0,
        lastError: '',
        riskHealth: { lowBatteryActive: false },
      },
      permissions: {
        location: 'always',
        locationAccuracy: 'full',
        motion: 'authorized',
        notifications: 'notDetermined',
        backgroundRefresh: 'available',
      },
      geofenceSyncStatus: 'synced',
      geofenceCount: 1,
      currentLocationState: 'ready',
      events: [],
    });
    assert.equal(summary.value, lang === 'zh' ? '正常' : 'Healthy');

    for (const poison of ['__proto__', 'constructor', 'toString', 1, null, { nested: 'PRIVATE_LEAK' }]) {
      const report = buildGuardianDiagnosticReport({
        mode: poison,
        now: Date.parse('2026-10-15T12:00:00Z'),
        status: {
          isGuardianOn: true,
          isGuardianPaused: poison,
          isMonitoring: true,
          isInActiveWindow: true,
          pendingEventCount: 0,
          monitoringMode: poison,
        },
        permissions: {
          location: poison,
          locationAccuracy: poison,
          motion: poison,
          notifications: poison,
          backgroundRefresh: poison,
        },
        geofenceSyncStatus: poison,
        geofenceCount: 1,
        currentLocationState: poison,
        events: [{ id: '1', type: poison, source: poison, title: 'x', description: 'y', timestamp: '2026-10-15T11:59:00Z' }],
      });
      assert.doesNotMatch(report, /__proto__|constructor|toString|PRIVATE_LEAK/);
      assert.match(report, lang === 'zh' ? /尚未确认/ : /Unconfirmed/);
    }
  }
});

test('agent-facing markdown doc bloat stays pruned', () => {
  for (const forbidden of [
    'AGENTS.md',
    'CLAUDE.md',
    'REVIEW.md',
    '.cursorrules',
    '.clauderules',
    '.github/copilot-instructions.md',
    'docs',
    'skills',
    'tools/shortcuts/README.md',
  ]) {
    assert.equal(
      fs.existsSync(path.join(root, forbidden)),
      false,
      `pruned doc path must remain absent: ${forbidden}`,
    );
  }
  const readme = read('README.md');
  assert.ok(Buffer.byteLength(readme, 'utf8') <= 1000, 'README.md must stay minimal (<= 1000 bytes)');
  assert.match(readme, /pod install/, 'README.md must retain pod install reference expected by check-mac.cjs');
});
