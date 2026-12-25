# 到家了么 · 项目 Review 指南

本文档定义对「到家了么」项目进行**日常代码审查（PR Review）**、**全项目深度审计**以及**发版前验收 Review**的完整方法、自动化门禁、模块级核查清单与结论标准。

---

## 1. Review 核心原则与红线

本应用面向独居或独自劳作的亲人，涉及后台定位、状态判断与未来的紧急短信通知。任何审查必须坚持以下四条底线：

1. **Fail-Closed（保守失败，绝不假报安全）**
   - 权限缺失、后台刷新关闭、定位过期、存储损坏、桥接版本不匹配或时间异常时，必须显式暴露风险或阻断，**绝不能降级为“正常守护”或用默认配置覆盖旧数据**。
2. **诚实边界（禁止夸大能力与验证结论）**
   - `npm run check:all` / JS 打包通过 **≠** Swift 编译与原生测试通过；
   - 模拟桥接或模拟器通过 **≠** 真机文件保护、系统备份排除、锁屏后台唤醒或耗电达标；
   - 短信状态“已准备（`prepared`）”或“系统已接受（`accepted`）” **≠** 家人已送达或已阅读；
   - 旧版本的真机安装记录 **≠** 当前源码已完成验收。
3. **防数据丢失与防误发（安全优先于便利）**
   - 普通读取遇到损坏文件必须报错并保留原字节；只有用户明确确认清除且原生清除意图已落盘，才允许重建或清理。
   - 未取得真实 Critical Messaging entitlement 与真机发送验收前，`GuardianCriticalMessagingEnabled` 必须为布尔 `false`；测试模式与 `isTest` 告警在任何情况下都不得自动外发。
4. **强兼容意识（JS 与原生必须成对构建）**
   - 当前本地 schema 为 **JS v4 / 原生 v6**，强依赖 `getCurrentStatus().isGuardianPaused`、`startGuardian(config, resumePaused)` 与 `checkLocalStorage` / `checked-v2`。审查任何桥接或 schema 变更时，必须确认旧数据原地兼容且不静默截断或绕过。

---

## 2. Review 场景划分与准入门禁

| Review 场景 | 适用时机 | 必过自动化门禁 | 人工重点 |
| --- | --- | --- | --- |
| **A. 日常 PR / 增量 Review** | 每次功能修复、重构、配置或文档修改 | `npm run check:all`（含 8 组发布防错、TS 类型、235 项 JS/React 单测、iOS JS 打包） | 改动影响面、对应模块清单、死代码/样式卫生、跨端契约同步 |
| **B. Mac 原生与模拟器 Review** | 修改 Swift / ObjC / Xcode 工程 / Pod / 存储保护 / 依赖锁文件，或阶段性里程碑 | `npm run check:mac -- --simulator <UUID>`（含全部 81 项 XCTest 零失败零跳过 + Release 模拟器构建） | Xcode Target 接线、`report.json` 与 `.xcresult` 核对、Swift 线程与内存安全 |
| **C. 发版前 / 真机验收 Review** | 准备覆盖安装到真机、提交 TestFlight / App Store，或未来开启 Critical Messaging | 上述全部 + 真机同 Bundle ID Release 覆盖安装实测 | 签名/Bundle ID/隐私清单终检、真机后台/权限/调时/存储/耗电实测、隐私合规 |

> **注意**：当前 GitHub Actions（[.github/workflows/checks.yml](.github/workflows/checks.yml)）仅在 `windows-latest` 执行 JS 侧检查，**不会编译或测试任何 Swift 原生代码**。因此 CI 绿灯不能作为原生改动放行依据。

---

## 3. 第一步：前置核查与自动化门禁执行

开始人工逐行 Review 前，先按顺序运行机器检查，避免浪费人工时间在可自动拦截的错误上。

### 3.1 仓库与依赖卫生核查

```bash
git status -sb
git diff --stat
```

重点检查：
- 是否混入敏感信息或本地忽略产物（`.bundle/config`、`ios/.xcode.env.local`、`.build/`、证书、真实家人号码/坐标）。
- `package.json`、`package-lock.json`、`Gemfile.lock`、`ios/Podfile.lock`、`mise.toml` 是否有非预期变动；特别是 `@react-native-async-storage/async-storage` 是否仍锁定为 `3.1.1`（详见 [docs/local-storage-protection.md](docs/local-storage-protection.md)）。
- 新增或删除的 `.ts/.tsx` 是否被 `App.tsx` 可达，且 `src/styles/appStyles.ts` 无缺失或未使用样式（由 `tests/code-hygiene.test.cjs` 自动校验）。
- 新增的 `.swift` 源文件与测试文件是否已**唯一**加入 `DaojiaShuoYisheng` 或 `DaojiaShuoYishengTests` 的 `PBXSourcesBuildPhase`。

### 3.2 JS 侧完整门禁（跨平台可执行）

```bash
npm run check:all
```

该命令依次执行以下 4 步，审查时应确认**零跳过、零警告级异常掩盖**：

1. **`npm run check:release`（[scripts/check-release.cjs](scripts/check-release.cjs)）** — 8 组结构化静态与行为防错检查：
   - Xcode 工程、`Info.plist`、`PrivacyInfo.xcprivacy` 可结构化解析（拒绝重复键、坏 XML、自定义实体）；
   - App（`com.llingrui.iamhome`）与测试包（`com.llingrui.iamhome.tests`）Debug/Release 标识、版本号、构建号一致且无条件化覆写；
   - `GuardianCriticalMessagingEnabled === false`、显示名“到家了么”、4 项权限文案完整、`NSAllowsArbitraryLoads === false`；
   - `UIBackgroundModes`（`fetch`、`location`）、后台任务 ID（`com.llingrui.iamhome.guardian.refresh`）与 `AppDelegate.swift` / `GuardianRuntime.swift` 一致；
   - `PrivacyInfo.xcprivacy` 已加入 App 资源，`NSPrivacyTracking === false`，3 项必需 API 声明（`FileTimestamp`、`UserDefaults`、`SystemBootTime`）未丢失；
   - 隔离内存环境验证新安装为空设备态 + 默认测试模式，v1/v2/v3 迁移保持测试模式；
   - `GuardianRiskDetector.swift` 默认策略源码防回退检查（`.test`）；
   - AsyncStorage `3.1.1` 依赖一致性、默认兼容后端、`RCTAsyncStorageExcludeFromBackup=true`、沙盒目录未公开、存储保护与完整性源码及桥接接线完整。
2. **`npm run typecheck`** — TypeScript 严格静态类型检查（`tsc --noEmit`）。
3. **`npm test`** — 运行 `tests/*.test.cjs` 全部 **235 项**回归测试（见第 5 节测试映射表）。
4. **`npm run bundle:ios`** — 离线 Release JS 打包至 `dist/main.jsbundle`（同时触发 `prebundle:ios` 再次校验发布配置）。

### 3.3 Mac 原生与模拟器完整门禁（仅 macOS + Xcode 27+）

先确认环境（Node 满足 engines、mise Ruby `3.3.12`、项目内 `vendor/bundle`、`ios/Pods/Manifest.lock` 与 `ios/Podfile.lock` 一致）：

```bash
npm run check:mac -- --plan
npm run check:mac -- --list-simulators
npm run check:mac -- --simulator <UUID>
```

审查 [scripts/check-mac.cjs](scripts/check-mac.cjs) 生成在 `.build/mac-acceptance/<timestamp>/` 下的产出物：
- `report.json`：`status` 必须为 `"passed"`，`nativeTests.total === expectedTests`（当前为 **81**）、`passed === 81`、`failed === 0`、`skipped === 0`。
- 各阶段日志（`windows-checks.log`、`native-tests.log`、`native-summary.log`、`release-build.log`）无异常静默降级或编译器新增高危警告。
- 注意：`check:mac` 显式使用 `CODE_SIGNING_ALLOWED=NO` 仅验模拟器，**不得将其等同于真机签名包验收**。

---

## 4. 第二步：分模块深度代码审查清单

按风险等级将系统拆为 7 个模块。全量 Review 应覆盖全部模块；增量 PR 可按改动文件精准命中对应模块及其上下游关联模块。

### 模块 A：产品边界、交互与文案合规

**核心文件**：[App.tsx](App.tsx)、[src/screens/](src/screens/)、[src/styles/appStyles.ts](src/styles/appStyles.ts)、[docs/product-design.md](docs/product-design.md)

审查要点：
- [ ] **信息架构不越界**：主界面仅保留“状态 / 地点 / 我的”三个 Tab；未引入地图、常驻守护总开关、向本人发送的无活动确认通知或“我没事”按钮。
- [ ] **业务硬约束一致**：地点最多 20 个，类型仅“家 / 农场 / 自定义”，半径仅 `150 / 300 / 500` 米；家人最多 3 位；守护时段仅每日单段同日（开始包含、结束不包含，禁止跨夜或起止相同）。
- [ ] **测试/正式模式清晰区分**：测试模式事件标题含“测试”且含 `isTest`；切换至正式模式需用户确认，且前后端同时校验前提条件（真实“家”、至少 1 位家人、始终定位、精确位置、后台刷新、围栏同步）。
- [ ] **文案诚实性**：
  - 缺少权限、后台刷新关闭、定位过期、桥接/存储异常或存在未来时钟异常时，状态页绝不展示“正常守护/安全盾牌”。
  - 短信状态严格区分“已准备（`prepared`）”“发送中（`sending`）”“等待重试（`retryScheduled`）”“系统已接受（`accepted`）”“失败/受限/过期/已取消”，绝不表述为“已送达”或“家人已收到”。
  - 地点展示使用保守文案（如“家的范围内”），不声称“人在屋内”。
- [ ] **性能与渲染**：`FootprintsScreen.tsx` 维持每页最多 40 条分页 + 记录 ID 锚点保位（新事件到达不把旧页顶走）；列表过滤与“我的”统计按事件数组 memo 化，30 秒刷新时钟不触发全量重排。

### 模块 B：风险引擎、投影归约与时间异常

**核心文件**：
- JS：[src/domain/guardianProjection.ts](src/domain/guardianProjection.ts)、[src/domain/riskEngine.ts](src/domain/riskEngine.ts)、[src/domain/placePresence.ts](src/domain/placePresence.ts)、[src/domain/dataRetention.ts](src/domain/dataRetention.ts)、[src/domain/monitoringPolicy.ts](src/domain/monitoringPolicy.ts)、[src/domain/guardianSchedule.ts](src/domain/guardianSchedule.ts)、[src/domain/validation.ts](src/domain/validation.ts)
- 原生：[ios/GuardianCore/GuardianInactivityDetector.swift](ios/GuardianCore/GuardianInactivityDetector.swift)、[ios/GuardianCore/GuardianRiskDetector.swift](ios/GuardianCore/GuardianRiskDetector.swift)、[ios/GuardianCore/GuardianLocationPolicy.swift](ios/GuardianCore/GuardianLocationPolicy.swift)

审查要点：
- [ ] **事件归约不变量**（`projectGuardianEvents`）：
  - 按事件 ID 去重并按 UTC 时间戳排序；
  - 主动 `SOS_SENT` 进入紧急态且**只允许 `USER_CONFIRMED_SAFE` 解除**，不被移动、回家、低电量恢复、`GUARDIAN_SESSION_RESET` 覆盖；
  - 被动告警升级为 `SOS_SENT` 时创建独立告警，旧告警的 `FAMILY_NOTIFIED`/`FAMILY_ACKNOWLEDGED` 回执不得按不匹配的 `incidentId` 推进新告警；
  - 家人已通知/接手不等于本人安全，不自动解除告警。
- [ ] **独立风险解除边界**：
  - `MOTION_DETECTED` 只解除 `LONG_STAY` 与 `NO_MOTION_FOR_LONG_TIME`；
  - `RETURN_HOME` 解除家外无活动、停留与家外低电量，**不得解除权限/后台能力导致的 `LOCATION_LOST`**（仅兼容旧版无 `riskReason` 的记录）；
  - `LOW_BATTERY` 仅在确认家外 + 已知电量 `<20%` + 明确未充电时触发；未知电量（如 `-1`）或未知充电状态不误报；充电、电量 `>=20%` 或回家触发 `BATTERY_RECOVERED` 并取消未发送操作；
  - `LOCATION_LOST` 区分 6 种原因（`locationStale`、`locationFailed`、`locationServicesDisabled`、`locationPermissionDisabled`、`preciseLocationDisabled`、`backgroundRefreshDisabled`）；权限/能力异常在获得执行机会时立即记录，在家或非守护时段停止连续定位不得计为 `locationStale`。
- [ ] **定位与运动过滤策略**（`GuardianLocationPolicy.swift`）：
  - 拒绝年龄 `>120s`、超前 `>5s`、精度 `>100m` 或无效坐标；
  - 只有通过策略的 GPS 样本才更新 `lastTrustedLocationAt`（围栏、步数、运动识别、Visit 不能冒充 GPS）；
  - 初次定位不算移动；有效位移满足 `max(8m, hypot(前后精度) × 1.25)` 且速度 `>= 0.8 m/s`；计步至少增加 5 步才计为活动。
- [ ] **地点状态展示解耦**（`placePresence.ts`）：
  - 纯展示判断，不影响原生围栏或风险执行器；
  - 25–50m 缓冲带显示“附近”，状态切换需 2 个独立有效样本且间隔 `>=15s`，重叠地点优先保持原可信地点避免抖动，风险事件附带的缓存坐标不算新位置。
- [ ] **时间异常与时区边界**：
  - 所有晚于 `now` 的事件不提前参与状态回放，防止未来恢复记录提前解除当前告警；
  - 存在晚于 `now + 5s` 的记录时，状态页与诊断提示检查系统时间并阻止新的安全结论；
  - 历史整理按普通记录（30 天 / 2,000 条 + 活动告警状态变化证据 + 240 分钟内最后可信活动）与未来记录分开处理，避免时钟回拨后未来 GPS 样本挤掉新记录；
  - 原生侧时钟回拨时协调未来 GPS 锚点并重设无活动计时，但**不自动解除已存在的活动告警**；
  - 守护时段按本地时间判断，位置年龄与保留期按绝对毫秒差计算，兼容非整小时偏移（如加德满都 +05:45）及夏令时跳时/重复小时。

### 模块 C：原生运行时、后台恢复与跨端桥接同步

**核心文件**：
- 原生：[ios/DaojiaShuoYisheng/AppDelegate.swift](ios/DaojiaShuoYisheng/AppDelegate.swift)、[ios/DaojiaShuoYisheng/SceneDelegate.swift](ios/DaojiaShuoYisheng/SceneDelegate.swift)、[ios/GuardianCore/GuardianRuntime.swift](ios/GuardianCore/GuardianRuntime.swift)、[ios/GuardianCore/GuardianLocationService.swift](ios/GuardianCore/GuardianLocationService.swift)、[ios/GuardianCore/GuardianNativeModule.swift](ios/GuardianCore/GuardianNativeModule.swift)、[ios/GuardianCore/GuardianNativeModule.m](ios/GuardianCore/GuardianNativeModule.m)
- JS：[src/native/GuardianNative.ts](src/native/GuardianNative.ts)、[src/native/nativeReadGuard.ts](src/native/nativeReadGuard.ts)、[src/native/guardianControl.ts](src/native/guardianControl.ts)、[src/native/guardianGeofenceSync.ts](src/native/guardianGeofenceSync.ts)、[src/native/guardianPolicySync.ts](src/native/guardianPolicySync.ts)、[src/native/guardianEventSync.ts](src/native/guardianEventSync.ts)、[src/state/guardianStore.ts](src/state/guardianStore.ts)

审查要点：
- [ ] **冷启动与后台恢复顺序**：
  - `AppDelegate.didFinishLaunchingWithOptions` 在主线程、RN factory 创建前调用 `GuardianBootstrap.registerBackgroundTasks()` 与 `GuardianBootstrap.restore(reason:)`（区分 `location-event` 与 `application-launch`）；
  - `applicationProtectedDataDidBecomeAvailable` 触发再次恢复；
  - 恢复流程幂等：仅增删实际变化的系统围栏（不先清空全部围栏），先取新可信位置并重放可用 Core Motion 历史再判断无活动超时；后台恢复使用有限 UIKit background task；`BGAppRefreshTask` 回调必调 `setTaskCompleted` 且防重复调用。
- [ ] **线程与队列隔离**：
  - `GuardianNativeModule` 的守护/系统方法统一派发主线程；
  - `checkLocalStorage` 在独立串行队列执行，普通检查不启动 `GuardianRuntime`、不触发定位权限；清除修复分支必须先在主线程确认持久化 `dataDeletionPending == true`。
- [ ] **桥接契约与运行时防错**：
  - `GuardianNative.ts`、`GuardianNativeModule.m`、`GuardianNativeModule.swift` 三处方法名、参数类型、返回结构完全一致；
  - 显式代理原生方法并保留 receiver（不可解构或展开 NativeModule）；缺失必需方法时直接报版本不匹配；
  - `getCurrentStatus` 与 `getPermissions` 经 `guardedNativeRead` 做严格类型/枚举校验和 8 秒只读超时，并发去重且屏蔽迟到旧结果；
  - **禁止**对有副作用接口（`startGuardian`、`stopGuardian`、`setGeofences`、`setMonitoringPolicy`、`acknowledgeEvents`、`getPendingEvents`、`getCriticalMessagingPreparation`、`checkLocalStorage`、`beginDataDeletion`、`clearLocalData`）套用 JS 超时解锁或自动重试。
- [ ] **持久化暂停与关键并发回归**：
  - `stopGuardian` 原子落盘 `userPaused=true`；启动预检先接纳原生暂停，自动启动传 `resumePaused=false` 不得绕过，恢复前权限检查失败不清除暂停；
  - 围栏同步（`guardianGeofenceSync.ts`）严格串行，在途写入 B 时收到改回 A 的请求（A→B→A）不得被历史成功值误去重；
  - 地点添加草稿持有稳定 ID，同步/磁盘失败重试更新同一条（含第 20 个地点边界）并在同步前重读最新配置；
  - 后台刷新为 `denied`/`restricted` 时阻断自动启动与正常状态展示，且不反复重启已运行的守护。

### 模块 D：本地存储、Schema 迁移、保护与分阶段清除

**核心文件**：
- JS：[src/storage/guardianSchema.ts](src/storage/guardianSchema.ts)、[src/storage/guardianRepository.ts](src/storage/guardianRepository.ts)、[src/storage/guardianStorage.ts](src/storage/guardianStorage.ts)、[src/storage/asyncStorageGuardianStorage.ts](src/storage/asyncStorageGuardianStorage.ts)、[src/native/storageProtection.ts](src/native/storageProtection.ts)
- 原生：[ios/GuardianCore/GuardianEventStore.swift](ios/GuardianCore/GuardianEventStore.swift)、[ios/GuardianCore/GuardianStorageProtection.swift](ios/GuardianCore/GuardianStorageProtection.swift)、[ios/GuardianCore/GuardianStorageIntegrity.swift](ios/GuardianCore/GuardianStorageIntegrity.swift)

审查要点：
- [ ] **Schema 迁移无损与安全默认**：
  - JS `parseStoredState` 兼容 v1/v2/v3 → v4，拒绝未来未知版本、损坏 JSON 与空字符串（仅真正的 `null` 视为无数据）；旧版本迁移默认进入测试模式，保留联系人、地点、历史与暂停意图；
  - 原生 `GuardianEventStore` 兼容 v1–v5 → v6，升级时取消旧的待发短信操作与历史快捷指令待尝试记录，防止历史测试告警带入正式模式。
- [ ] **原子写入与失败语义**：
  - 原生写入使用原子文件替换（`completeFileProtectionUntilFirstUserAuthentication`），替换成功后先更新内存再复查属性，避免后置检查失败导致旧内存覆盖已提交磁盘数据；
  - 写入失败不提前推进检测去重状态，不确认消费原生事件；JS 写入失败显式返回非持久状态并保留内存最新草稿供重试，不静默把内存降级当作保存成功。
- [ ] **底层存储保护与完整性门禁**：
  - 跨实例串行执行 `before → AsyncStorage 操作 → after/failed`；
  - 仅操作原生固定路径，拒绝符号链接、沙盒外路径与异常文件类型，错误消息不泄漏路径或个人数据；
  - 准备受保护的 bundle ID 父目录，但**绝不预建 `RCTAsyncLocalStorage_V1` 最终目录**（否则会阻断 AsyncStorage 从 `Documents` 迁移旧数据）；
  - `receipt-v1.json` 仅存版本号与 `hasValue` 布尔值，不含任何 PII 或内容摘要；曾观测到有数据但随后消失时不得当作全新安装；
  - 当前目录缺失且多个旧 `Documents` 副本冲突、或 manifest/外置值文件损坏时，在库调用前拦截失败，防止 AsyncStorage 3.1.1 兼容后端把坏数据静默当空数据覆盖。
- [ ] **5 阶段清除协议与中断恢复**（[docs/data-lifecycle-and-place-status.md](docs/data-lifecycle-and-place-status.md)）：
  1. 用户二次确认后，JS 立即锁定操作、停止所有同步并等待在途写入结束；
  2. 原生 `beginDataDeletion` 原子写入 `dataDeletionPending=true` 并停用守护、停止监听与后台任务（即使原文件损坏，明确清除允许重建空的“清除中”状态）；
  3. JS 持久写入空配置 + 暂停 + `dataDeletionPending=true`（不接受内存降级）；
  4. 原生 `clearLocalData` 先清理三个固定 `Documents` 历史目录中**仅属于本应用键**的条目及 MD5 外置文件（先原子更新 manifest 再删外置文件，保留其他键与目录），再原子替换原生空状态、清零诊断与未保存队列、推进代次使在途回调失效；任一历史目录失败则保留清除标记；
  5. JS 写入无清除标记的空设备状态（保持暂停与测试模式），持久成功后才提示完成。
  - 核查冷启动逻辑：**只要 JS 或原生任一侧存在 `dataDeletionPending=true`**，启动必须进入恢复锁定页，严禁导入旧事件、上传旧配置或自动开启守护。

### 模块 E：Critical Messaging 状态机与快捷指令边界

**核心文件**：[ios/GuardianCore/GuardianCriticalMessaging.swift](ios/GuardianCore/GuardianCriticalMessaging.swift)、[src/native/criticalMessaging.ts](src/native/criticalMessaging.ts)、[src/native/shortcutNotification.ts](src/native/shortcutNotification.ts)、[tools/shortcuts/](tools/shortcuts/)

审查要点：
- [ ] **双层安全开关与测试隔离**：
  - `Info.plist` 中 `GuardianCriticalMessagingEnabled` 保持布尔 `false`，工程未私自添加 entitlement；
  - 测试模式与 `isTest` 操作在协调器入口与发送网关入口**双层拦截**，即使未来开启 entitlement 也不会自动发送测试短信。
- [ ] **逐联系人状态机与防重发机制**：
  - 仅在 App 处于后台时调用发送（遵循 Apple `MSCriticalSMSMessenger` 后台限制）；
  - 策略参数未被随意改动：30 分钟有效期、最多 3 次尝试、失败后 1 分钟与 5 分钟重试、同联系人 10 分钟冷却；
  - **并发多风险冷却复查**：不仅在入队时计算冷却，在真正发起每次发送前也按同联系人其他风险的实际尝试时间复查（不同联系人互不阻塞，未到时机不消耗尝试次数）；
  - **结果未知保护**：提交前先原子落盘 `sending`；进程在结果返回前消失，2 分钟租约后标为结果未知并停止自动重试（宁可停止也不重发骚扰）；
  - **发送成功但结果落盘失败**：发送异常与持久化异常分开捕获，绝不把存储失败误判为发送失败而重发；已 `accepted` 操作不被迟到失败回调降级；
  - 新风险事件、检测状态更新与每位联系人的待发送操作在**同一次原子写入**中完成。
- [ ] **快捷指令严格隔离**：
  - 原生风险检测绝不打开 `shortcuts://run-shortcut`；
  - 快捷指令 V3 仅用于“家人联系方式”页的人工测试发送，其执行结果绝不改写 Critical Messaging 状态；
  - 若更新 `tools/shortcuts/DaojiaNotification.plist` 或签名产物，必须同步检查模板无硬编码真实号码、且 JS/Swift/测试中的名称与 URL 同步更新。

### 模块 F：隐私保护、安全与诊断脱敏

**核心文件**：[src/screens/DiagnosticsScreen.tsx](src/screens/DiagnosticsScreen.tsx)、[ios/DaojiaShuoYisheng/Info.plist](ios/DaojiaShuoYisheng/Info.plist)、[ios/DaojiaShuoYisheng/PrivacyInfo.xcprivacy](ios/DaojiaShuoYisheng/PrivacyInfo.xcprivacy)、[docs/privacy-data-notice.md](docs/privacy-data-notice.md)

审查要点：
- [ ] **诊断分享严格白名单**：
  - 分享报告与本机详情视图分离构建，**绝不依赖正则脱敏**；
  - 仅输出白名单状态标签、数量、格式化时间及“是否存在错误”布尔/分类；
  - 确认不会导出：家人姓名、关系、电话号码、地点名称、原始 ID、经纬度、短信正文、事件自由文本标题/描述、原始系统错误正文或未知枚举原文（未知枚举必须回退为“尚未确认”）。
- [ ] **系统日志与错误提示安全**：
  - 检查 Swift `NSLog` / `print` 与 JS `console` / 错误消息，确认不打印手机号、坐标、姓名、短信内容或沙盒完整绝对路径。
- [ ] **沙盒与网络配置**：
  - `Info.plist`：`NSAllowsArbitraryLoads=false`，`RCTAsyncStorageExcludeFromBackup=true`，未启用 `UIFileSharingEnabled` 或 `LSSupportsOpeningDocumentsInPlace`；
  - `PrivacyInfo.xcprivacy`：若新增涉及文件时间戳、UserDefaults、系统启动时间、磁盘空间等 Apple Required Reason API 的代码或依赖，须同步审计声明。

### 模块 G：构建配置、依赖锁文件与工程接线

**核心文件**：[ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj](ios/DaojiaShuoYisheng.xcodeproj/project.pbxproj)、[ios/Podfile](ios/Podfile)、[ios/Podfile.lock](ios/Podfile.lock)、[package.json](package.json)、[mise.toml](mise.toml)、[scripts/check-release.cjs](scripts/check-release.cjs)、[scripts/check-mac.cjs](scripts/check-mac.cjs)

审查要点：
- [ ] **Bundle ID 与版本锁定**：App 为 `com.llingrui.iamhome`，测试为 `com.llingrui.iamhome.tests`，Debug/Release 一致且无条件化 build setting；`Info.plist` 使用 `$(PRODUCT_BUNDLE_IDENTIFIER)`、`$(MARKETING_VERSION)`、`$(CURRENT_PROJECT_VERSION)` 不绕过工程配置。
- [ ] **工具链与依赖纪律**：
  - Ruby 命令通过 `mise exec --` 与项目内 `vendor/bundle` 执行，不引入全局 CocoaPods 依赖；
  - 确认 `ios/Podfile` 中针对 Apple Clang 的 `fmt` 兼容补丁未被破坏；
  - 若升级 `async-storage`、React Native 或原生 Pod，必须重新审查文件存储路径、后端类型、备份排除与隐私清单。
- [ ] **测试防退化**：不得为了通过检查而弱化 `check-release.cjs`、`check-mac.cjs` 的校验项或注释/跳过 XCTest；新增 Swift 测试方法须遵循 `func test...()` 命名以便验收计数器准确核对总数。

---

## 5. 第三步：测试覆盖审查矩阵

Review 任何代码变更时，必须核对相应测试是否同步补充且真正覆盖了失败分支与边界条件，而不是只测“正常路径”。

### 5.1 JS / React 测试套件（235 项）

| 测试文件 | 核心覆盖范围 | 改动以下目录时必须核对/补充 |
| --- | --- | --- |
| `tests/release-preflight.test.cjs` | 发布防错脚本各配置故障注入 | `scripts/check-release.cjs`、`Info.plist`、`pbxproj`、`PrivacyInfo.xcprivacy` |
| `tests/mac-acceptance.test.cjs` | Mac 验收脚本参数、顺序、日志、XCTest 计数与失败阻断 | `scripts/check-mac.cjs`、`ios/GuardianCoreTests/` 文件增减 |
| `tests/code-hygiene.test.cjs` | `App.tsx` 模块可达性、共享样式零缺失/零冗余 | `App.tsx`、`src/**/*`、`src/styles/appStyles.ts` |
| `tests/domain.test.cjs` | 风险投影、SOS 优先级、规则与输入校验 | `src/domain/*` |
| `tests/monitoring-policy.test.cjs` | 测试/正式模式分离、阈值边界与切换规则 | `src/domain/monitoringPolicy.ts`、`RulesScreen.tsx` |
| `tests/place-presence.test.cjs` | 地点内/附近/外/未知、缓冲带、15s 双样本防抖、重叠地点 | `src/domain/placePresence.ts` |
| `tests/time-anomalies.test.cjs` | 6 时区子进程、夏令时、未来恢复隔离、时钟回拨与保留例外 | `src/domain/guardianProjection.ts`、`dataRetention.ts`、`guardianSchedule.ts` |
| `tests/storage.test.cjs` | JS schema v1–v4 迁移、串行写、失败保留草稿、非持久降级 | `src/storage/*`、`src/state/guardianStore.ts` |
| `tests/storage-protection.test.cjs` | `checkLocalStorage`/`checked-v2` 前后置检查、损坏阻断、并发串行 | `src/native/storageProtection.ts`、`asyncStorageGuardianStorage.ts` |
| `tests/data-lifecycle.test.cjs` | 30 天/2,000 条保留、活动证据例外、5 阶段清除与中断恢复 | `src/domain/dataRetention.ts`、`src/storage/*`、`DataManagementScreen.tsx` |
| `tests/native-read-guard.test.cjs` | 只读格式校验、8s 超时、迟到结果隔离、缺字段兼容 | `src/native/nativeReadGuard.ts`、`GuardianNative.ts` |
| `tests/native-sync.test.cjs` | 暂停持久化、围栏 A→B→A、规则/事件同步、短信状态解析 | `src/native/*` |
| `tests/diagnostic-privacy.test.cjs` | 诊断分享白名单、自由文本/PII 防泄漏、未知枚举回退 | `src/screens/DiagnosticsScreen.tsx` |
| `tests/footprints-pagination.test.cjs` | 2,001 条 40 条分页、ID 锚点稳定、淘汰回退与时钟隔离 | `src/screens/FootprintsScreen.tsx` |
| `tests/history-stress.test.cjs` | 60 天/7,200 采点、8,000 突发写失败重试、10,000 状态转换 | `src/domain/dataRetention.ts`、`src/state/guardianStore.ts` |
| `tests/app-flows.test.cjs` | 整页启动阻断/重试、暂停恢复、清除中断、地点重试（含 20 上限） | `App.tsx`、跨页面流程 |
| `tests/react.test.cjs` | 各主要页面渲染、交互、文案与状态反馈 | `src/screens/*`、`src/components/*` |

### 5.2 iOS 原生 XCTest 套件（81 项，须在 Mac 模拟器实跑）

| 测试文件 | 核心覆盖范围 |
| --- | --- |
| `ios/GuardianCoreTests/GuardianCoreTests.swift` | 定位质量策略、家外无活动状态机、低电量与位置中断执行器、v1–v6 迁移、暂停持久化、时钟锚点协调、Critical Messaging 状态机/租约/写失败防重发/多风险冷却、清除协议与代次失效 |
| `ios/GuardianCoreTests/GuardianStorageProtectionTests.swift` | `completeUntilFirstUserAuthentication` 与 `isExcludedFromBackup` 属性读写、不预建最终目录、符号链接与路径越界拒绝、历史 Documents 项定点清除（保留其他键） |
| `ios/GuardianCoreTests/GuardianStorageIntegrityTests.swift` | manifest/外置值损坏拦截、多旧目录冲突、库返回与落盘值不一致检测、`receipt-v1.json` 存在性标记、明确清除修复路径 |

**审查测试质量时警惕以下反模式**：
- 只测“修改后通过”，未针对修复的 Bug 写**能复现旧 Bug 的回归用例**；
- 在测试里 mock 掉了本该验证的核心逻辑（如绕过 `parseStoredState` 或跳过 `checkLocalStorage` 协议断言）；
- 使用真实系统时钟（`Date.now()`）导致跨午夜、跨时区或 CI 偶发抖动（应注入 `now`）；
- 测试中写入真实个人手机号、地址或依赖本机特定绝对路径。

---

## 6. 第四步：真机与发版前验收 Review 清单

自动化与静态代码审查通过后，发版或里程碑签收前必须逐项核对以下真机实测证据（**使用合成测试数据或隔离设备，严禁用真实家人的线上数据做破坏性测试**）：

### 6.1 安装与升级安全
- [ ] 在 Mac Xcode 核对个人签名团队、最终构建参数及产物 `.app` 内的 `Info.plist`、`PrivacyInfo.xcprivacy`、`CFBundleIdentifier == com.llingrui.iamhome`、`GuardianCriticalMessagingEnabled == false`。
- [ ] **不卸载旧 App**，以同一 Bundle ID 覆盖安装；验证旧版地点、家人、历史、暂停意图完整保留，升级后处于测试模式且旧待发操作已取消。

### 6.2 后台、权限与时钟可靠性
- [ ] 锁屏、低电量模式、弱网/断网、系统回收进程、设备重启**首次解锁前与解锁后**、前后台切换：记录真实回调时间与延迟，验证不重复报警、不覆盖数据。
- [ ] 分别关闭/恢复：系统定位服务、始终定位、精确位置、运动与健身、后台 App 刷新；验证受限状态及时暴露，不被误报为“正常守护”，且运动信号不误解除定位权限异常。
- [ ] 修改系统时间（前拨/回拨）与切换时区：验证未来记录提示检查时间、原生新 GPS/运动仍可推进判断、既有未解除告警不因调时误恢复、夏令时边界调度与 JS 展示一致。
- [ ] 复测 7 类关键回归（暂停写失败后重启、明确恢复与权限失败、围栏 150→300→150 连续切换、第 20 个地点失败重试、后台刷新关闭、调时协调、假发送器下的结果写失败与并发风险冷却），详见 [docs/bugfix-and-dead-code-cleanup.md](docs/bugfix-and-dead-code-cleanup.md)。

### 6.3 存储保护、完整性与清除实测
- [ ] 实测真实 AsyncStorage 3.1.1 目录与 `GuardianCore/state-v1.json` 的保护属性（`completeUntilFirstUserAuthentication`）和 `isExcludedFromBackup`，并检查**真实系统备份产物**（不仅看属性返回值）。
- [ ] 验证内联值 ↔ 外置值切换、Documents 历史副本迁移、损坏文件与存在性标记异常阻断、只读/空间不足写入失败重试。
- [ ] 在清除协议各阶段强杀进程后重启：确认始终锁定在清除恢复页，不回传旧配置或旧事件；完成后系统围栏、重大位置变化/Visit、运动监听、后台任务和旧目录本应用键均已清空，且可重新配置恢复。

### 6.4 实地场景与性能校准
- [ ] 实地测试 150/300/500 米围栏边界、重叠地点、GPS 漂移、位置过期与展示防抖。
- [ ] 实地校准活动识别（原地拿手机、小范围劳作、步行、骑车、坐车、农机振动）下的误报、漏报与真实耗电。
- [ ] Release 包下核验长历史足迹翻页流畅度、诊断分享实际导出内容（人工通读确保零 PII）、内存占用与包体积。

### 6.5 未来开启 Critical Messaging 专项 Review（当前未开启）
若未来计划开启真实短信，**必须单独执行专项 Review**，同时满足全部条件方可放行：
- [ ] 已取得 Apple 官方 `com.apple.developer.messages.critical-messaging` entitlement，并核对 App ID 与 provisioning profile；
- [ ] 有意识地同步更新 `Info.plist`、`scripts/check-release.cjs` 及对应测试；
- [ ] 使用明确同意的测试号码，实测逐联系人授权、前台准备切后台提交、锁屏、拒权/恢复、无网/系统限频、风险解除取消、进程终止租约过期、10 分钟冷却与 30 分钟过期；
- [ ] 正式隐私政策、开发者主体、联系方式与 App Store 隐私申报全部补齐并与产品行为一致。

---

## 7. 问题严重级别与放行标准

| 级别 | 定义 | 典型示例 | 处理要求 |
| --- | --- | --- | --- |
| **P0（阻断）** | 违反安全红线、数据丢失/损坏风险、误发真实短信、假报安全、自动化门禁失败或破坏覆盖升级 | 意外开启 `GuardianCriticalMessagingEnabled`；Bundle ID 漂移；损坏文件被覆盖为默认数据；暂停意图被自动启动绕过；SOS 被移动/重置误解除；诊断分享泄漏手机号/坐标；`check:all` 或 81 项 XCTest 任一项失败/跳过 | **必须修复并重新验证后方可合入或发布** |
| **P1（高风险）** | 边界逻辑缺陷、竞态隐患、缺少关键回归测试、文档/契约不一致或未履行必需的原生验证 | 仅修改了 Swift 却未在 Mac 实跑 `check:mac`；缺少失败路径单测；前后端校验不一致；时钟/时区边界未覆盖；清除中途失败提示不清 | **合入前修复**；若因硬件环境暂缺（如尚待真机实测），必须显式记录为“未验证阻塞项”且不得进入发版 |
| **P2（建议）** | 可维护性、可读性、轻量性能优化或非阻塞文档完善 | 重复代码提取、注释与命名清晰度、样式微调、非关键文档措辞优化 | 可随本次或后续迭代处理 |

---

## 8. Review 结论输出模板

完成一次 Review 后，建议按以下固定格式输出结论，确保**已验证范围**与**未验证边界**一目了然：

```markdown
## Review 结论：[通过 / 有条件通过（待补验证） / 退回修改]

### 1. 审查范围与基线
- 源码基线：<commit hash / PR>
- 涉及模块：<A/B/C/D/E/F/G>

### 2. 已执行的自动化与人工验证
- [ ] `npm run check:all`（8 组发布防错 / TS 类型 / 235 项单测 / iOS JS 打包）
- [ ] `npm run check:mac -- --simulator <UUID>`（81 项 XCTest 零失败零跳过 / Release 模拟器构建）
- [ ] 真机同 Bundle ID（`com.llingrui.iamhome`）覆盖安装实测

### 3. 发现的问题
- **[P0]** `文件路径:行号` — 问题描述、触发条件与修复建议
- **[P1]** ...
- **[P2]** ...

### 4. 未验证边界与后续动作（必填）
- 明确列出本次因环境或阶段限制未覆盖的项（例如：尚未执行 Mac 原生编译与 XCTest、尚未做真机锁屏/备份/耗电实测、Critical Messaging 保持关闭未验真机发送等）。
```
