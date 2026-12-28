# 到家了么 (I Am Home)

iOS 家庭安全守护 App（React Native + TypeScript + Swift）。

## 环境与验证

- Node：`^22.13.0 || ^24.3.0 || >=26.0.0`；Ruby / CocoaPods 统一通过 `mise exec --` 使用项目内 `vendor/bundle`。
- 安装：`npm ci && mise exec -- bundle install && mise exec -- bundle exec pod install --project-directory=ios --deployment`
- 检查：`npm run check:all`（JS/TS/发布防错/离线 bundle）与 `npm run check:mac -- --simulator <UUID>`（Xcode 原生测试与 Release 模拟器构建）。

## 自动化无法覆盖的边界

- 真机覆盖安装须保持 Bundle ID `com.llingrui.iamhome` 不变，切勿卸载旧 App。
- `GuardianCriticalMessagingEnabled=false`，快捷指令仅限用户手动测试；系统接受发送不代表送达或已阅读。
- 当前尚缺真机覆盖安装、实地围栏/耗电与真实系统备份排除验证。
