# 到家了么 · 全项目审查报告（REPORT）

> 本报告严格依据 [REVIEW.md](REVIEW.md) 的四条核心红线、自动化门禁标准、7 大模块深度审查清单、测试覆盖矩阵与发版验收规范，对当前项目源码、配置、测试与构建产物进行全量深度审计。

---

## Review 结论：有条件通过（待补 P1 修复与真机验收；当前不可直接发版）

### 1. 审查范围与基线

- **审查日期**：2026-12-25
- **源码基线**：`ab23bf6f1614b57d3319e619491453d1bdc8bbd4`（`main`，工作区干净，无未提交改动）
- **审查场景**：全项目深度审计（覆盖 [REVIEW.md](REVIEW.md) 全部模块 A / B / C / D / E / F / G、测试矩阵与历史 Mac 验收产物核查）
- **四条核心红线核查结论**：**无 P0 级安全红线违规**（`GuardianCriticalMessagingEnabled === false`、Bundle ID 锁定且无条件化覆写、损坏存储保守失败不覆盖、暂停意图不可被自动启动绕过、SOS 仅由 `USER_CONFIRMED_SAFE` 解除、诊断分享严格白名单零 PII 泄漏、所有自动门禁零失败零跳过）。但存在 **6 项 P1 问题**（其中 5 项为代码/状态/国际化缺陷，1 项为文档基线滞后与真机未验收发版阻塞）及 **9 项 P2 建议项**。

---

### 2. 已执行的自动化与人工验证

- [x] **仓库与依赖卫生核查**：`git status -sb --ignored` 确认无敏感信息、证书、真实手机号/坐标混入跟踪文件；`@react-native-async-storage/async-storage` 在 `package.json`、`package-lock.json`、`node_modules`、`ios/Podfile.lock` 四处一致锁定为 `3.1.1`；`ios/Podfile.lock` 与 `ios/Pods/Manifest.lock` 字节一致；全部 Swift 源码/测试文件唯一接入 Xcode 对应 Target 的 `PBXSourcesBuildPhase`。
- [x] **`npm run check:all`（本次审查实时执行，Exit 0）**：
  - `npm run check:release`：**8/8 项通过**（配置结构化解析、Bundle ID/版本一致、`GuardianCriticalMessagingEnabled=false`、后台模式与任务 ID 一致、隐私清单与 3 项 Required Reason API 声明完整、新装空设备+测试模式及 v1–v3 迁移保持测试模式、Swift 默认策略 `.test`、AsyncStorage `3.1.1` 与存储保护/完整性接线）。
  - `npm run typecheck`：`tsc --noEmit` 零错误通过。
  - `npm test`：**235/235 项通过**（0 失败、0 跳过、0 取消，覆盖 19 个 `.test.cjs` 文件）。
  - `npm run bundle:ios`：成功生成 `dist/main.jsbundle`（另见 P2-3 关于 `--assets-dest` 警告核查）。
- [ ] **`npm run check:mac -- --simulator <UUID>`（本次沙盒实时执行受限；已核查同源码树已有验收产物）**：
  - 本次审查受沙盒限制，实时执行 `xcrun simctl list` 失败（无法访问宿主机 CoreSimulator 服务），因此**未在本次会话中重新跑完 `check:mac`**。
  - 已核查仓库 `.build/mac-acceptance/2026-12-24T13-23-08-026Z-BVtnl0/`（运行时间 `2026-12-24T13:23:08Z–13:26:24Z`，Xcode `27.3` / `iPhone Duo` iOS `27.3` 模拟器，核对所有 Git 跟踪文件的修改时间均早于该报告生成时间，源码树与当前 `HEAD` 一致）：
    - `report.json`：`status === "passed"`，`expectedTests === 81`，`nativeTests: { total: 81, passed: 81, failed: 0, skipped: 0 }`；
    - `native-summary.log`：`runtimeWarnings: []`，`testFailures: []`；
    - Release 模拟器产物 `DaojiaShuoYisheng.app` 核查：`CFBundleIdentifier === "com.llingrui.iamhome"`、`GuardianCriticalMessagingEnabled === false`、`RCTAsyncStorageExcludeFromBackup === true`、`NSAllowsArbitraryLoads === false`、`main.jsbundle`（Hermes 字节码）、`assets/src/assets/guardian-shield.png`、`PrivacyInfo.xcprivacy`、`en.lproj` / `zh-Hans.lproj` 均已打入包内；
    - 构建日志存在 2 类非阻断 Xcode 警告（见 P2-3）。
  - 按诚实边界原则：以上仅构成“同源码树模拟器构建与单测证据”，在修复本文 P1 问题后，必须在 macOS 宿主机重新执行 `npm run check:mac -- --simulator <UUID>`。
- [ ] **真机同 Bundle ID（`com.llingrui.iamhome`）覆盖安装实测**：**尚未执行**（见第 4 节未验证边界）。

---

### 3. 发现的问题

#### P0（阻断）

本次全量审查未发现违反安全红线或导致自动化门禁失败的 P0 问题。

#### P1（高风险 — 建议合入/下阶段前修复，发版前必清零）

1. **[P1] `src/screens/DiagnosticsScreen.tsx:186-204` — 诊断摘要在存在活动风险或原生错误时仍展示“守护链路已就绪 / 正常”（违反 Fail-Closed 原则）**
   - **问题描述**：`guardianDiagnosticsSummary` 仅检查了 `isGuardianOn`、`isMonitoring`、权限（`always` / `full` / `available`）、`geofenceSyncStatus === 'synced'` 和 `geofenceCount > 0`，未检查 `status.isGuardianPaused`、`status.lastError`、`status.riskHealth?.locationReason` 和 `status.riskHealth?.lowBatteryActive`。
   - **触发条件**：当守护已开启（`isGuardianOn=true, isMonitoring=true`）且权限齐备时，若发生 `locationStale`、`locationFailed`、`locationServicesDisabled`、`lowBatteryActive` 或原生报错 `lastError`：首页 `OverviewScreen` 会因为 `App.tsx:470-474,509-520` 中的 `!hasNativeError && !nativeRiskActive` 正确切换为“守护需要处理”，但“我的 → 守护诊断”入口行仍显示“正常”，进入诊断页顶部卡片仍渲染绿色健康态“守护链路已就绪”。
   - **修复建议**：将 `!input.status.isGuardianPaused && !input.status.lastError && !input.status.riskHealth?.locationReason && !input.status.riskHealth?.lowBatteryActive` 纳入 `guardianDiagnosticsSummary` 的 `ready` 判定，并在 `tests/react.test.cjs` 或 `tests/diagnostic-privacy.test.cjs` 补充对应回归用例。

2. **[P1] `ios/GuardianCore/GuardianLocationService.swift:981-987` & `ios/GuardianCore/GuardianRuntime.swift:191-193,224-231,279-282` — 瞬态定位错误会导致 `runtime.lastError` 永久锁死，状态页无法自愈**
   - **问题描述**：`GuardianLocationService.locationManager(_:didFailWithError:)` 在非显式采点请求失败（包括室内/隧道常见的瞬态 `CLError.locationUnknown`）时调用 `onError?(error)`，触发 `GuardianRuntime.report(error)` 写入 `runtime.lastError`。而 `runtime.clearLastError()` 仅在 JS 主动调用配置写入接口（`startGuardian`、`stopGuardian`、`setGeofences`、`setMonitoringPolicy`、`setNotificationContacts` 等）或 `clearLocalData` 时才会被清空；后续定位恢复（`didUpdateLocations` 收到可信样本）、`restore()` 返回 `success == true`、App 回到前台，甚至用户点击“刷新诊断信息”（`App.tsx:436-467` 当 `policyReady === true` 时）**均不会清除 `runtime.lastError`**。
   - **触发条件**：后台守护运行期间发生一次短暂 `CLLocationManager` 定位失败并随后自动恢复。由于 `App.tsx:470` 将 `guardianControlState.nativeStatus?.lastError` 视为 `hasNativeError = true`，`deviceGuardianConfirmed`（`App.tsx:509-520`）会永久变为 `false`，导致状态页长期停留在 `!` 异常态（“守护同步遇到异常，请检查守护诊断或重试”），直到用户修改配置、重启守护或杀掉进程。
   - **修复建议**：
     1. 瞬态 `CLError.locationUnknown` 已由 `evaluateRisks(at:locationFailed:true)` 纳入位置中断状态机跟踪，不应将其永久锁死到 `runtime.lastError`；
     2. 当 `restore()` 成功完成且无持久性配置/存储故障，或在 `didUpdateLocations` 收到有效可信位置且风险检查通过后，自动清除此前由定位瞬态错误产生的 `lastError`；
     3. 在 `GuardianCoreTests.swift` 和 `tests/app-flows.test.cjs` 补充“瞬态定位失败后恢复可自愈”的回归测试。

3. **[P1] `App.tsx:91,148,509-520` & `src/screens/OverviewScreen.tsx:37-65` — 未设置“家”地点时，状态页可能以绿色 `✓` 盾牌掩盖“家外无活动未启用”的风险提示**
   - **问题描述**：`describeDeviceGuardian`（`App.tsx:91`）在 `!hasHomeGeofence` 时返回 `s.needHomePlace`（“设置一个‘家’地点后，才会启用家外长时间停留判断”），但 `deviceGuardianConfirmed`（`App.tsx:509-520`）只判断 `config.geofences.length > 0` 而未判断 `hasHomeGeofence`。
   - **触发条件**：用户仅添加“农场（`work`）”或“自定义（`waypoint`）”地点而未添加“家（`home`）”。当收到一次新鲜围栏进入事件（`ENTER_WORK_AREA` / `ENTER_WAYPOINT` 属于 `guardianProjection.ts:5-14` 的 `safetyTypes`）后，`snapshot.status` 变为 `'safe'`；由于 `overviewGuardianReady` 为 `true`，`OverviewScreen` 会渲染绿色安全背景、`✓` 盾牌与“状态正常”，`needHomePlace` 提示文案被完全隐藏，容易让用户误以为家外长时间停留和家外低电量守护已生效。
   - **修复建议**：当 `!hasHomeGeofence` 时，不展示完整的绿色安全确认态（或将 `hasHomeGeofence` 纳入 `deviceGuardianConfirmed`，或在状态页持续醒目展示缺少“家”地点的降级提示），并补充 `tests/app-flows.test.cjs` 用例。

4. **[P1] `ios/GuardianCore/GuardianLocationService.swift:209` — 原生错误文案遗漏英文国际化（硬编码中文）**
   - **问题描述**：`setGeofences(_:)` 中校验正式模式不可删除唯一“家”地点时，直接硬编码了中文字符串：
     `throw GuardianCoreError.standardModeRequirementsNotMet("正式模式下不能移除唯一的“家”地点，请先切回测试模式。")`
     而同一文件其他所有 `standardModeRequirementsNotMet`（第 245、250、255、260、265、279、304 行）均已使用 `GuardianL10n.text(en: ..., zh: ...)`。
   - **触发条件**：英文系统语言下触发原生 `setGeofences` 拒绝逻辑，向 JS 桥接返回中文错误文本。
   - **修复建议**：改为 `GuardianL10n.text(en: "Live Mode requires a Home place. Switch back to Test Mode first.", zh: "正式模式下不能移除唯一的“家”地点，请先切回测试模式。")`，并在 `GuardianCoreTests.swift` 的 `testEnglishNativeLocalizationForErrorsMessagesAndRiskReasons` 中补充覆盖。

5. **[P1] `src/screens/FootprintsScreen.tsx:60-68` & `src/screens/DiagnosticsScreen.tsx:144-150` — 英文环境下将中文地点名及“家的范围内”错误替换为“Outside monitored places（守护地点外）”**
   - **问题描述**：两处代码在英文环境下对 `event.locationLabel` 做了如下回退：只要 `hasCjk(locationLabel)` 为真且不是 `'家附近'` 或 `'位置未知'`，一律映射为 `strings().riskEngine.outsidePlaces`（`"Outside monitored places"`）。
   - **触发条件**：
     - 场景 A：用户从中文切换到英文系统语言后，历史中原生写入的 `RETURN_HOME` 事件（`GuardianLocationService.swift:748` 写入 `locationLabel: "家的范围内"`）会被同时渲染为标题 `"Returned home"` + 地点副标题 **`"Outside monitored places"`**，语义直接矛盾；
     - 场景 B：英文系统用户为地点起了中文名（如 `"老家"`、`"果园"`），其地点名称会在足迹和诊断时间线中被直接覆盖为 `"Outside monitored places"`。
   - **修复建议**：仅精确映射系统内置中文标签（如 `'家的范围内'` → `placePresence.withinHomeArea`、`'家外'` → `'Away from home'`、`'家附近'` → `nearHome`、`'位置未知'` → `locationUnknown`、`'守护地点外'` → `outsidePlaces`，以及 `'xxx附近'` 模式），保留用户自定义中文地点名称不被覆盖；在 `tests/i18n.test.cjs` 补充回归用例。

6. **[P1] `README.md:7-14,41,61,75`、`REVIEW.md:277-295` 及发版前真机验收阻塞项**
   - **文档基线滞后**：`README.md` 仍记录旧基线 `8a505c6`（2026-10-16）、`213` 项 JS 测试、`73` 项原生测试并声明尚未在 Mac 运行模拟器验收，与当前 `ab23bf6`（235 项 JS 测试、81 项原生 XCTest、新增 i18n 与 iPhone Duo 布局、已有 Xcode 27.3 模拟器验收记录）不符；`REVIEW.md` 第 5.1 节测试矩阵表遗漏了新增的 `tests/duo-layout.test.cjs`（7 项）与 `tests/i18n.test.cjs`（5 项）。
   - **发版阻塞（真机未验收）**：依据 [REVIEW.md](REVIEW.md) 第 2 节与第 6 节，当前所有真机实测项均未完成（详见第 4 节），属于发版前强制阻塞项。

---

#### P2（建议 — 可维护性、边界体验与工程卫生优化）

1. **[P2] `App.tsx:907-915` — 运行期写入失败（`saveStatus === 'memory' | 'error'`）缺少直接“重试保存”按钮**
   - `store.retry()` 仅在 `state.loadStatus === 'error'` 时暴露按钮（`App.tsx:909`）。当启动成功（`loadStatus === 'ready'`）后发生写入或存储保护失败（如增删联系人、修改半径或暂停守护时 `pausedSaveWarning` 提示“请重试保存”，且 `docs/privacy-data-notice.md:23` 声明“保护失败时不确认可靠保存，提供重试”），界面仅显示红色错误条而没有对应的“重试保存”按钮。建议在 `loadStatus === 'ready' && (saveStatus === 'memory' || saveStatus === 'error') && !dataBlocked` 时渲染调用 `store.retry()` 的操作按钮。

2. **[P2] `App.tsx:101,422-434,476-507` & `src/screens/DiagnosticsScreen.tsx:622-628` — `useMemo` 依赖数组未包含当前 `locale`**
   - 两处组件调用 `useAppLocale()` 但丢弃了返回值，导致 `snapshot`、`currentPlace`、`deviceGuardianDescription`、`recentConfirmation`、`todayTimeline`、`riskTimeline` 在进程内语言切换（如 `setAppLocale` 或不重启切换语言）时不会立即刷新，直到 30 秒定时器触发或其它依赖变更。建议捕获 `const locale = useAppLocale()` 并加入对应 `useMemo` 依赖。

3. **[P2] `ios/DaojiaShuoYisheng/AppDelegate.swift:74`、`ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj:311-324`、`package.json:14` — 构建期非阻断警告清理**
   - `AppDelegate.swift:74` 重写 `customize(_ rootView: RCTRootView)` 在 New Architecture（`RCTNewArchEnabled=true`）与 Xcode 27.3 下产生 4 条 `RCTRootView is deprecated` 编译警告；
   - `project.pbxproj:311-324` 的 `Bundle React Native code and images` 脚本阶段未配置输出路径，每次构建触发 Xcode 依赖分析警告；
   - `package.json:14` 的 `bundle:ios` 未传 `--assets-dest`，离线打包时输出 `Warning: Assets destination folder is not set, skipping...`（已核实 Xcode 实际 Release 构建脚本正确复制了 `assets/src/assets/guardian-shield.png` 到 `.app` 内）。

4. **[P2] `src/screens/OverviewScreen.tsx:200-207` — 水平折叠（`dual-vertical`）顶部窗格未扣除 `ScrollView` 顶部内边距**
   - `src/styles/appStyles.ts:21` 为 `container` 设置了 `paddingTop: 22`，而 `OverviewScreen.tsx:203` 直接使用 `minHeight: layout.verticalSplit.topHeight`（不同于 `dual-horizontal` 在 183–185 行精确扣除 `contentPaddingHorizontal`），在水平铰链（桌面/帐篷态）下可能使中缝间距向下偏移 22pt。

5. **[P2] `tools/shortcuts/signed/到家了么通知.shortcut` 与 `scripts/draw_guardian_shield.swift` — 仓库遗留未引用文件**
   - `tools/shortcuts/signed/到家了么通知.shortcut` 为早于 V3 的旧版快捷指令签名文件，代码、测试与 `tools/shortcuts/README.md` 均未引用，保留在 `signed/` 目录中容易在人工安装时造成误选；
   - `scripts/draw_guardian_shield.swift` 与 `src/assets/guardian-shield.svg` 为图标生成源文件，未在文档中说明用途，建议归档至 `design/assets/` 或补充说明。

6. **[P2] `ios/DaojiaShuoYisheng/Info.plist:31-36` & `ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj:675,695` — 发布前工程细节核对**
   - `Info.plist:35` 在 Release 配置中也携带 `NSAllowsLocalNetworking = true`（仅 Debug Metro 调试需要；虽满足 `NSAllowsArbitraryLoads = false`，上架 App Store 前建议确认是否仅限 Debug 配置）；
   - `DaojiaShuoYishengTests` 的 `IPHONEOS_DEPLOYMENT_TARGET` 为 `17.0`（`project.pbxproj:675,695`），高于 App Target 的 `15.1`（`480,507`），若未来需在 iOS 15/16 模拟器跑单测建议对齐。

7. **[P2] `ios/GuardianCore/GuardianRiskDetector.swift:184-186,212-215` — 位置异常原因升级时未发出更新事件**
   - 当 `locationReason` 从 `.locationStale` 切换为 `.locationPermissionDisabled` 时，因第 212 行仅在 `previousReason == nil` 时发射 `.locationLost(reason)`，事件流不会追加新的权限缺失事件（状态接口 `riskHealth.locationReason` 已实时更新，且恢复仍保守要求权限+新可信位置，不违反安全底线，但时间线记录略欠完整）。

8. **[P2] `ios/GuardianCore/GuardianCriticalMessaging.swift:42,368` — `applePhoneNumber` 剥离国际号码前缀 `+`**
   - `applePhoneNumber` 仅保留 ASCII 数字，会去掉国际 E.164 号码前的 `+`。未来取得 Critical Messaging entitlement 进行真机发送实测时，须重点核对 `MSRecipient(phoneNumber:)` 对含国码号码（如 `+86` / `+1`）的格式要求。

9. **[P2] `tests/app-flows.test.cjs:22,577` & `tests/release-preflight.test.cjs:56` — 个别测试仍直接依赖真实系统时钟 `Date.now()`**
   - 虽然当前未触发失败，但为避免跨午夜/时区偶发抖动，建议按 [REVIEW.md](REVIEW.md) 第 5.2 节规范改为注入固定时间戳常量。

---

### 4. 未验证边界与后续动作（必填）

严格遵循“诚实边界”原则，明确以下**本次审查未验证 / 尚未完成**的范围：

1. **Mac 原生与模拟器实时重跑**：本次审查在受限沙盒内无法直接调用 `xcrun simctl` 重跑 `npm run check:mac`；文中原生测试数据引自同源码树历史产物 `.build/mac-acceptance/2026-12-24T13-23-08-026Z-BVtnl0/`。**修复 P1 问题后，必须在 macOS 宿主机重新执行 `npm run check:mac -- --simulator <UUID>` 并确认 81+ 项 XCTest 零失败零跳过与 Release 构建通过。**
2. **真机安装、签名与覆盖升级（[REVIEW.md](REVIEW.md) §6.1）**：尚未在 Xcode 核对个人签名团队、最终构建参数及真机 `.app` 产物，尚未执行同 Bundle ID（`com.llingrui.iamhome`）不卸载覆盖安装实测。
3. **真机后台、权限与时钟可靠性（[REVIEW.md](REVIEW.md) §6.2）**：尚未实测锁屏、低电量模式、弱网/断网、系统回收进程、设备重启首次解锁前/后恢复、各项权限开关切换、前拨/回拨系统时间与切换时区，以及 [docs/bugfix-and-dead-code-cleanup.md](docs/bugfix-and-dead-code-cleanup.md) 所列 7 类真机回归。
4. **真机存储保护、备份排除与清除实测（[REVIEW.md](REVIEW.md) §6.3）**：特别注意 `ios/GuardianCore/GuardianStorageProtection.swift:118-125` 在模拟器下跳过 `FileProtectionType.completeUntilFirstUserAuthentication` 读回校验（`#if !targetEnvironment(simulator)`）。必须在真机验证真实文件保护属性、真实 iCloud/本地系统备份排除行为（检查实际备份产物）、内联/外置值切换及 5 阶段清除中途强杀恢复。
5. **实地场景、耗电与包体性能校准（[REVIEW.md](REVIEW.md) §6.4）**：尚未实地验证 150/300/500 米围栏边界、重叠地点、GPS 漂移、不同运动姿态下的误报/漏报率、长时间后台真实耗电以及真机 Release 包诊断分享人工通读。
6. **Critical Messaging 真实发送能力（[REVIEW.md](REVIEW.md) §6.5）**：当前工程无 `com.apple.developer.messages.critical-messaging` entitlement，`GuardianCriticalMessagingEnabled` 保持 `false`，未验证真实短信授权、后台发送、系统限频与合规隐私政策/商店申报。

---

## 附录：分模块深度审查核对表（Modules A–G & 测试矩阵）

### 模块 A：产品边界、交互与文案合规

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| 信息架构仅保留“状态 / 地点 / 我的”三 Tab，无地图/总开关/“我没事”按钮 | 通过 | `App.tsx:103-107`、`src/screens/*` |
| 业务硬约束一致（20 地点、150/300/500m、3 家人、每日单段同日时段） | 通过 | `App.tsx:51`、`PlacesScreen.tsx:14,132`、`FamilyScreen.tsx:66`、`validation.ts:54-110` |
| 测试/正式模式分离，切换正式模式前后端双校验 | 通过 | `monitoringPolicy.ts:20-34`、`App.tsx:338-346`、`GuardianLocationService.swift:241-290` |
| 文案诚实性（不夸大“已送达”“人在屋内”，异常时不假报安全） | **部分发现** | 短信/地点文案诚实无夸大；发现 **P1-1**（诊断摘要）、**P1-3**（缺“家”状态页）、**P1-5**（英文回退地点标签） |
| 足迹分页（40 条 + ID 锚点）与 30 秒刷新性能隔离 | 通过 | `FootprintsScreen.tsx:20,97-105`、`App.tsx:420-434`、`MyScreen.tsx:120` |
| 新增 iPhone Duo 适配与中英文 i18n | **部分发现** | 水平折叠分栏宽度计算准确；发现 **P1-4**、**P1-5**、**P2-2**、**P2-4** |

### 模块 B：风险引擎、投影归约与时间异常

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| `projectGuardianEvents` 去重排序、SOS 仅由 `USER_CONFIRMED_SAFE` 解除、回执按 `incidentId` 隔离 | 通过 | `guardianProjection.ts:25-146` |
| 独立风险解除边界（`MOTION_DETECTED`、`RETURN_HOME`、`LOW_BATTERY`、`LOCATION_LOST` 6 类原因） | 通过 | `guardianProjection.ts:116-143`、`GuardianRiskDetector.swift:41-218`（另见 **P2-7**） |
| 定位与运动过滤（年龄 `<=120s`、超前 `<=5s`、精度 `<=100m`、位移 `max(8m, hypot*1.25)` + 速度 `>=0.8m/s`、步数 `>=5`） | 通过 | `GuardianLocationPolicy.swift:32-70` |
| 地点状态展示解耦（25–50m 缓冲带、15s 双样本防抖、重叠保持原可信地点） | 通过 | `placePresence.ts:5-144` |
| 时间异常、未来记录隔离、时钟回拨不自动解除活动告警、DST 与非整小时时区 | 通过 | `riskEngine.ts:15-39`、`dataRetention.ts:7-33`、`GuardianInactivityDetector.swift:49-121`、`tests/time-anomalies.test.cjs` |

### 模块 C：原生运行时、后台恢复与跨端桥接同步

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| 冷启动与后台恢复顺序（`AppDelegate` 在 RN factory 前注册后台任务并恢复，`applicationProtectedDataDidBecomeAvailable` 复触发，`BGAppRefreshTask` 防重调 `setTaskCompleted`） | 通过 | `AppDelegate.swift:24-30,52-54`、`GuardianRuntime.swift:251-277` |
| 线程与队列隔离（守护方法主线程，`checkLocalStorage` 独立串行队列且普通检查不启动 `GuardianRuntime`） | 通过 | `GuardianNativeModule.swift:12-69,131-139` |
| 三端桥接契约一致性（`GuardianNative.ts` / `.m` / `.swift` 全部 23 项方法 1-to-1 吻合；保留 receiver；只读 8s 超时仅用于 `getCurrentStatus` 与 `getPermissions`） | 通过 | `GuardianNative.ts:64-106`、`nativeReadGuard.ts:9-40`、`GuardianNativeModule.m:1-86` |
| 持久化暂停、围栏 A→B→A 串行防误去重、草稿稳定 ID 重试、后台刷新受限阻断 | 通过 | `App.tsx:214,619-695`、`guardianGeofenceSync.ts:12-79`、`guardianControl.ts:36-122` |
| 原生错误状态自愈 | **发现问题** | 见 **P1-2**（瞬态定位错误导致 `runtime.lastError` 长期不清除） |

### 模块 D：本地存储、Schema 迁移、保护与分阶段清除

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| JS v1–v4 与原生 v1–v6 无损迁移、拒绝未知未来版本与损坏数据、旧版迁移默认测试模式 | 通过 | `guardianSchema.ts:44-106`、`GuardianEventStore.swift:35-146` |
| 原子写入与失败语义（原子替换后先更新内存再复查属性，写失败不提前确认消费事件） | 通过 | `GuardianEventStore.swift:799-811`、`guardianEventSync.ts:27-35`、`guardianStore.ts:41-72` |
| 存储保护与完整性门禁（不预建 `RCTAsyncLocalStorage_V1`、`receipt-v1.json` 零 PII、拒绝符号链接与沙盒外路径、多旧目录冲突与损坏 manifest 拦截） | 通过 | `GuardianStorageProtection.swift:16-163`、`GuardianStorageIntegrity.swift:44-168`、`asyncStorageGuardianStorage.ts:11-52` |
| 5 阶段清除协议与中断恢复（原生 tombstone 优先、定点清理历史 `Documents` 仅本应用键、任一侧 `dataDeletionPending=true` 启动锁定） | 通过 | `App.tsx:705-744`、`guardianStore.ts:199-231`、`GuardianRuntime.swift:195-218`、`GuardianStorageProtection.swift:36-64` |
| 运行期写入失败 UI 重试入口 | **建议改进** | 见 **P2-1** |

### 模块 E：Critical Messaging 状态机与快捷指令边界

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| `GuardianCriticalMessagingEnabled === false` 且无私自添加 entitlement；测试模式/`isTest` 多层拦截 | 通过 | `Info.plist:46-47`、`GuardianCriticalMessaging.swift:358-371,520-564`、`GuardianEventStore.swift:563-600` |
| 逐联系人状态机（后台限制、30m/3 次/1m&5m/10m 冷却、并发多风险发前复查、2m 租约结果未知止损、发送与落盘异常分离、原子入队） | 通过 | `GuardianCriticalMessaging.swift:92-117,331-343,572-611`、`GuardianEventStore.swift:580-665,677-796`（另见 **P2-8**） |
| 快捷指令严格隔离（原生零 `shortcuts://` 调用；V3 模板无真实手机号；仅人工测试入口） | 通过 | `tools/shortcuts/DaojiaNotification.plist`、`shortcutNotification.ts:1-42`（另见 **P2-5** 旧版签名文件） |

### 模块 F：隐私保护、安全与诊断脱敏

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| 诊断分享严格白名单（独立构建、不依赖正则、`hasOwnProperty` 防原型键、零 PII 与自由文本） | 通过 | `DiagnosticsScreen.tsx:417-513`、`tests/diagnostic-privacy.test.cjs` |
| 系统日志安全（全仓库仅 3 处 `NSLog`，均经 `GuardianCoreError.safeSummary` 脱敏，零 `print`/`console.log`） | 通过 | `GuardianCriticalMessaging.swift:616`、`GuardianRuntime.swift:113,295` |
| 沙盒、网络与隐私清单（`NSAllowsArbitraryLoads=false`、`RCTAsyncStorageExcludeFromBackup=true`、未公开文档目录、`NSPrivacyTracking=false`、3 项 Required Reason API 声明完整） | 通过 | `Info.plist:31-56`、`PrivacyInfo.xcprivacy:1-37`（另见 **P2-6** `NSAllowsLocalNetworking`） |

### 模块 G：构建配置、依赖锁文件与工程接线

| 核查项 | 结果 | 关键证据与备注 |
| --- | --- | --- |
| Bundle ID 与版本号锁定（Debug/Release 一致，无条件化覆写，`Info.plist` 不绕过工程配置） | 通过 | `project.pbxproj:474-525,671-705`、`Info.plist:13-25` |
| 工具链与依赖纪律（`mise.toml` Ruby `3.3.12`、`ios/Podfile` Apple Clang `fmt` 补丁与 iOS 15 最低目标对齐、AsyncStorage `3.1.1` 锁定） | 通过 | `mise.toml`、`ios/Podfile:35-55`、`scripts/check-release.cjs:98-124` |
| 全部测试文件与源文件唯一接入 Xcode Target，无测试弱化或跳过 | 通过 | `project.pbxproj:377-413`（16 个 App 源码 + 13 个 Test 源码）、`scripts/check-mac.cjs:48-77` |
| 构建警告、文档同步与测试质量细节 | **部分发现** | 见 **P1-6**、**P2-3**、**P2-5**、**P2-6**、**P2-9** |

---

## 建议的修复与验收顺序

1. **优先修复 5 项代码 P1**：`DiagnosticsScreen.tsx` 诊断摘要 Fail-Closed、`GuardianRuntime.swift` / `GuardianLocationService.swift` `lastError` 自愈、`App.tsx` 无“家”地点安全态提示、`GuardianLocationService.swift:209` 英文文案、`FootprintsScreen.tsx` / `DiagnosticsScreen.tsx` 英文地点标签映射，并同步补充 JS 与 Swift 回归测试。
2. **顺手处理高收益 P2 与文档同步**：为运行期保存失败补充 `store.retry()` 入口、修复 `useMemo` 缺 `locale` 依赖、移除旧版 `到家了么通知.shortcut`、更新 `README.md` 与 `REVIEW.md` 测试矩阵。
3. **在 Mac 宿主机重跑全套自动化门禁**：依次执行 `npm run check:all` 与 `npm run check:mac -- --simulator <UUID>`，确认全部 JS/React 测试与全部 Swift XCTest 零失败零跳过且 Release 模拟器构建通过。
4. **进入真机验收阶段**：按 [REVIEW.md](REVIEW.md) 第 6 节在测试 iPhone 上使用同一 Bundle ID（`com.llingrui.iamhome`）覆盖安装，逐项完成后台恢复、权限切换、调时、存储保护/真实系统备份排除、清除中断恢复、实地围栏与耗电验证后，再评估是否进入发版流程。
