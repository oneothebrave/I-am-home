# 到家了么

面向独居或经常独自劳作亲人的 iOS 家庭安全守护 App，采用 React Native、TypeScript 和 Swift。产品原则是“尽可能不打扰，在后台安静守护”。

## 当前状态与验证基线

更新时间：2026-10-16；源码基线：`8a505c6`。后续待办见 [开发计划](docs/development-plan.md)，项目审查流程见 [REVIEW.md](REVIEW.md)。

- **已接入能力**：地点围栏、家外无活动、低电量与可信位置中断三类原生风险检测、测试/正式模式分离、数据保留与分阶段清除、本机存储保护与完整性检查、诊断脱敏分享以及逐联系人短信操作状态机。新功能开发当前暂停。
- **真实短信保持关闭**：target 未配置 Critical Messaging entitlement，`GuardianCriticalMessagingEnabled=false`；快捷指令 V3 仅用于用户主动发送测试短信。“已准备”“系统已接受”均不能表述为“已送达”。
- **强兼容要求（JS + 原生须同步重建）**：JS 本地数据 schema 为 **v4**，原生为 **v6**。新 JS 依赖 `getCurrentStatus().isGuardianPaused`、`startGuardian(config, resumePaused)` 及 `checkLocalStorage` / `checked-v2`，**不可仅替换 JS 包在旧原生包上运行**。
- **已通过检查（仅 JS 侧与工程接线）**：`npm run check:all` 已通过（8 组发布防错检查、TypeScript 类型检查、213 项 JS/React 测试与 iOS 离线 JS 打包）；已核对 76 个 Pods 与 `ios/Podfile.lock` 一致、Apple Clang 的 fmt 兼容补丁及全部 73 项原生测试的 Xcode 工程接线。
- **尚未完成的验收**：本机尚未安装 iOS 模拟器运行时，**73 项原生 XCTest、Release 原生/模拟器构建及当前版本 iPhone 实地验收均未执行**。旧版本的模拟器或真机安装记录不能作为当前源码的验收结论。

## 环境准备与开发入口

环境要求以 `package.json`、`mise.toml` 和锁文件为准，本机参考基线为 Apple Silicon / macOS 27.0、完整 Xcode 27.0（iOS SDK 27.0）：

- **Node**：`^22.13.0 || ^24.3.0 || >=26.0.0`（本机使用 fnm 管理的 Node `24.21.0` / npm `11.19.0`）。
- **Ruby / Bundler / CocoaPods**：通过 Homebrew 安装 `mise`，使用 `mise.toml` 固定的 Ruby `3.3.12` 与 Bundler `2.5.22`，gems 安装在项目内 `vendor/bundle`（CocoaPods `1.15.2`）。**统一使用 `mise exec -- ...`，不要使用系统 Ruby 2.6，也不要全局安装 CocoaPods。**
- **本地忽略配置**：
  - `.bundle/config` 将 gems 指向 `vendor/bundle`；
  - `ios/.xcode.env.local` 将 `NODE_BINARY` 指向稳定的 Node 二进制路径（如 fnm 固定版本目录，避免 Xcode 引用临时会话路径；更换 Node 版本后须同步更新）。
  - `node_modules`、`vendor/bundle`、`ios/Pods`、`dist`、`.build` 及上述本地配置均已由 Git 忽略；无需额外安装 Watchman，证书、账号凭据与真机家人数据不得进入仓库。

在项目根目录（首次配置或换机重建依赖）执行：

```bash
npm ci
mise exec -- bundle config set --local path vendor/bundle
mise exec -- bundle install
mise exec -- bundle exec pod install --project-directory=ios --deployment
```

打开 Xcode 工作区：`ios/DaojiaShuoYisheng.xcworkspace`。常用验证与运行命令：

```bash
npm run check:all
npm run check:mac -- --list-simulators
npm run check:mac -- --simulator <UUID>
```

- `npm run check:all`：执行发布防错检查、类型检查、JS/React 回归测试与离线 iOS JS 打包。
- `npm run check:mac -- --simulator <UUID>`：需先在 Xcode 安装 iOS 模拟器运行时，顺序运行环境核对、`check:all`、全部 73 项 Debug 原生 XCTest（核对零失败/零跳过）与 Release 模拟器构建；日志与报告输出至 `.build/mac-acceptance/`，详见 [存储完整性与 Mac 验收](docs/storage-integrity-and-mac-acceptance.md)。
- 本地调试：Metro 开发服务使用 `npm start`，启动模拟器 App 使用 `npm run ios`。

## 开发与产品约束

- **界面边界**：主界面仅为“状态 / 地点 / 我的”三个 Tab，不增加地图、本人无活动确认通知或“我没事”按钮。
- **启停与地点**：自动守护尊重持久化暂停意图，恢复必须由用户明确操作；地点半径仅支持 150 / 300 / 500 米，最多 20 个地点，家人最多 3 位。
- **守护时段与模式**：家外无活动仅在每日单段同日守护时段内判断；测试模式阈值允许 1–240 分钟，正式模式 15–240 分钟（默认 120 分钟，仍需实地校准）。
- **暂缓与待确认事项**：家中无活动、多段/跨夜守护时段、家人端或服务器通知需产品确认；适老化继续暂缓。
- **协作约定**：改动前核对 `git status` 与 `git diff`，保留已有修改；远端仓库为 `https://github.com/oneothebrave/I-am-home.git`。

## 真机覆盖安装与签名注意

- **固定 Bundle ID**：App Debug/Release 固定为 `com.llingrui.iamhome`，测试包为 `com.llingrui.iamhome.tests`，并已纳入发布防错检查。在 Mac Xcode 中需单独配置个人签名团队，并核对最终构建参数与安装包标识；外部覆盖参数改变 Bundle ID 会产生第二个 App 且无法迁移旧数据。
- **保留旧数据**：覆盖安装时保持同一 Bundle ID，**不要卸载真机旧 App**。核对本机 Apple 登录、设备信任、开发签名、Always 定位、精确位置、运动与健身及后台 App 刷新。真机地点、足迹、家人号码、系统授权和快捷指令安装状态均不属于 Git 仓库。
- **Critical Messaging 启用前提**：必须先取得并核对真实 entitlement、App ID 与 provisioning profile，再同步开启 `GuardianCriticalMessagingEnabled` 及更新发布防错规则；随后在前台准备、切后台、锁屏、授权拒绝/恢复、无网络、风险解除和进程终止等真机场景完整测试。不得仅凭开发者会员或模拟器编译宣称可用。

## 下一步

1. 在 Xcode 安装 iOS 模拟器运行时，执行 `npm run check:mac -- --simulator <UUID>`，完成全部 73 项原生测试和 Release 模拟器构建。
2. 在 Mac 配置签名并以同一 Bundle ID（`com.llingrui.iamhome`）覆盖安装到 iPhone，按 [开发计划](docs/development-plan.md) 实测锁屏、恢复、权限变化、调时、暂停持久化、围栏、存储保护与耗电。
3. 取得 Critical Messaging entitlement 后，再单独安排真实短信能力开启与真机验收。

## 项目结构与核心代码入口

| 路径 | 用途与关键文件 |
| --- | --- |
| `App.tsx`、`src/screens/` | 三 Tab 协调与原生状态回读；主页面（`OverviewScreen`、`PlacesScreen`、`MyScreen`）与子页面（`FamilyScreen`、`FootprintsScreen`、`DiagnosticsScreen`、`RulesScreen`、`DataManagementScreen`） |
| `src/domain/` | 风险投影（`guardianProjection.ts`、`riskEngine.ts`）、规则与时段、数据保留、地点展示（`placePresence.ts`）与输入校验 |
| `src/state/`、`src/storage/` | 集中状态管理（`guardianStore.ts`、`guardianReducer.ts`）、JS 本地 schema v4、迁移、持久化与清除协调（`guardianSchema.ts`、`guardianRepository.ts`） |
| `src/native/` | 原生桥接类型与校验（`GuardianNative.ts`、`criticalMessaging.ts`、`storageProtection.ts`）、启停/围栏/规则/事件同步与只读保护 |
| `ios/GuardianCore/` | 位置与无活动检测（`GuardianLocationService.swift`、`GuardianInactivityDetector.swift`）、低电量与位置中断执行器（`GuardianRiskDetector.swift`）、持久化 schema v6（`GuardianEventStore.swift`）、存储保护与底层完整性（`GuardianStorageProtection.swift`、`GuardianStorageIntegrity.swift`）、短信适配与状态机（`GuardianCriticalMessaging.swift`）、运行时与 RN 桥接（`GuardianRuntime.swift`、`GuardianNativeModule.swift/.m`） |
| `tests/`、`ios/GuardianCoreTests/` | JS/React（213 项）与原生 XCTest（73 项）回归测试 |
| `scripts/` | 发布防错检查（`check-release.cjs`）与 Mac 本地验收及日志入口（`check-mac.cjs`） |
| `tools/shortcuts/` | 人工短信测试快捷指令模板、签名产物与说明 |

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [项目 Review 指南](REVIEW.md) | 架构、安全、存储、原生守护、测试与真机审查全流程 |
| [开发计划](docs/development-plan.md) | 待办、产品待确认事项与发布检查 |
| [产品约束](docs/product-design.md) | 产品范围、交互与守护边界 |
| [风险状态](docs/risk-engine.md) | 事件归约、风险解除与兼容规则 |
| [iOS 原生模块](docs/ios-native-module.md) | 桥接接口、原生职责与后台恢复 |
| [模式与风险执行器](docs/testing-mode-and-risk-executors.md) | 测试/正式模式、低电量与位置中断 |
| [数据生命周期与地点状态](docs/data-lifecycle-and-place-status.md) | 保留期限、清除协议与地点展示 |
| [数据使用说明](docs/privacy-data-notice.md) | 数据用途、外部副本和隐私政策待办 |
| [本地存储保护](docs/local-storage-protection.md) | 文件保护、备份排除和历史副本清理 |
| [存储完整性与 Mac 验收](docs/storage-integrity-and-mac-acceptance.md) | 底层校验、验收命令与日志 |
| [读取恢复与诊断](docs/windows-reliability-hardening.md) | 只读超时、分享白名单与足迹分页 |
| [发布检查与时间异常](docs/release-preflight-and-time.md) | 构建防错、时区与时钟回拨 |
| [关键回归与接口兼容](docs/bugfix-and-dead-code-cleanup.md) | 暂停、同步、调时及短信防重发回归 |
| [短信测试快捷指令](tools/shortcuts/README.md) | 模板源文件、签名产物与使用范围 |

---

普通历史保留最近 30 天、最多 2,000 条，活动风险证据和时间异常记录存在例外。数据主要保存在本机，没有家人端、服务器同步或短信送达回执。关机、强制退出、权限关闭及系统调度限制会影响守护；本机检测或系统接受发送均不能证明家人已经收到通知。
