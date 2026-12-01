# HRT Tracker Mobile

[English](./README.md) · 简体中文

**HRT Tracker Mobile** 是 [Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker) 的独立 Android 移植版，由 Askarys 的 [SweetSophia](https://github.com/SweetSophia) 维护。它把上游的记录工具和激素水平模型直接带到手机上。应用及所需资源随 APK 一起安装，首次启动也可以离线使用，无需服务器、账号、局域网或 Tailscale 连接。

## Android 版功能

### 用药与提醒

- **安排用药时间。** 在「用药方案」里打开「设置用药时间」，按本地时间安排每次用药。「概览」会逐条显示当天的用药和计划时间，可分别记录或跳过。点「在日历里提醒我」可导出到日历。新方案可以从今天开始。已有用药时间的话，改动从明天起生效。
- **离线用药提醒。** 在「设置 → 常规设置」里开启「用药提醒」并允许通知。Android 会按当前模式的用药时间提醒你，通知里不显示用药详情。点开通知就能查看对应的那一次用药，确认后再记录。
- **编辑本次用药。** 在「概览」点快捷记录按钮旁的「编辑」，就能为本次记录填入实际使用的剂量或贴片释放速率。
- **图表与用药计划。** 查看随时间变化的激素水平估算，与化验结果对照，也可以制定用药计划、管理库存和试算不同方案。换贴片时可以一并记录揭下旧贴片的时间。

### 记录与导出

- **本机记录。** 女性化和男性化模式都能记录用药和化验结果。记录加密保存在本机的 SQLCipher 数据库中，密钥由 Android Keystore 保护。
- **小数输入。** 记录用药或填写化验结果时，`1,5` 和 `1.5` 都会保存为 `1.5`。英文界面遇到 `1,234` 这类有歧义的写法时会提示调整格式。
- **完整备份。** 通过 Android 系统文件选择器保存两种模式的记录，以及用药方案、药品库存、校准数据和可恢复的设置。可以保存为明文 JSON，也可以用密码保护。恢复时可合并或替换本机数据。丢失密码后就无法恢复受保护的备份。也支持导入网页版和早期 Android 预览版导出的兼容备份。
- **离线 PDF 报告。** 导出时可按日期范围、药物和检查项目筛选，也可分别添加实测结果和估算浓度图表。PDF 在手机上按应用语言生成，保存前可预览。

### 日常使用

- **主题配色。** 可以选陶土色、梅紫色或青绿色，搭配浅色、深色或跟随系统。完整备份也会保存所选配色。
- **手机操作与十种语言。** 支持 Android 返回操作。小屏手机调大字号后，「记录」和「检查」的标题以及底部标签会按需换行。触屏上的记录按钮至少有 48 × 48 dp 的点击范围。可选简体中文、繁体中文、粤语、英语、德语、日语、韩语、土耳其语、俄语和乌克兰语。
- **桌面快捷方式。** 首次设置完成后，长按应用图标，点「新增用药」即可打开表单，点「保存」才会记下来。快捷方式会使用应用所选语言。
- **可选的更新检查。** 在「设置 → 关于」里可以检查 Android 版更新。自动检查默认关闭，开启后会读取 GitHub 上的公开发布信息。

## 下载 Android 版

[下载已签名的 Android 安装包（1.6.0）](https://github.com/SweetSophia/hrt-tracker-mobile/releases/download/android-v1.6.0/hrt-tracker-1.6.0.apk) · [查看英文和简体中文更新说明](https://github.com/SweetSophia/hrt-tracker-mobile/releases/tag/android-v1.6.0)

HRT Tracker 支持 Android 7.0 及以上版本。桌面快捷方式需要 Android 7.1 或更新版本，手机桌面也要支持应用快捷方式。如果已经装过正式版或 **HRT Tracker** 签名测试版，打开安装包，点“更新”就行。Android 包名为 `org.askarys.hrttracker`。iPhone 版计划在后续阶段推出。

## 构建与贡献

使用 [`.node-version`](./.node-version) 中指定的 Node 版本、JDK 21 和 Android SDK Platform 36。在仓库根目录构建调试预览版：

```sh
npm ci
npm run android:sync
npm run build:mobile:offline-beta
./android/gradlew -p android -PofflineBeta :app:assembleOfflineBeta
```

预览版 APK 位于 `android/app/build/outputs/apk/offlineBeta/app-offlineBeta.apk`，以调试包名 `org.askarys.hrttracker.spike.offlinebeta` 安装。以上命令只构建调试预览目标；正式版目标（`org.askarys.hrttracker`）的对齐与签名步骤见 [Android 签名指南](./docs/mobile/15-offline-beta-preview.md#build-and-sign-the-release-apk)。运行 `npm test` 执行单元测试，运行 `npm run test:e2e:mobile` 在浏览器中验证移动版构建。

欢迎参与 Android 测试、报告问题、翻译、反馈无障碍问题，也欢迎贡献设计、文档和代码。请参阅[贡献指南](./CONTRIBUTING.md)或[提交问题](https://github.com/SweetSophia/hrt-tracker-mobile/issues/new/choose)。反馈问题时请使用示例记录。

## 上游项目与致谢

Android 版通过 Capacitor 打包共享的 React 界面和 TypeScript 模型。存储、文件选择和应用生命周期由 Android 平台适配层处理，便于审查和移植网页版的后续改动。集成过程记录在[上游同步日志](./docs/upstream/SYNC-LOG.md)中。

[Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker) 是上游网页项目。网页版、桌面版、云备份和分享链接的说明见其 README。原始记录工具和药代动力学模型来自 LaoZhong-Mihari 的 [HRT-Recorder](https://github.com/LaoZhong-Mihari/HRT-Recorder-online) 与[药代动力学模型仓库](https://github.com/LaoZhong-Mihari/HRT-Recorder-PKcomponent-Test)。参阅[算法说明](./Algorithm%20Explanation.md)和 [MIT 许可证](./LICENSE)。

### Docker

如需自行部署网页端，请参阅[上游 Docker 指南](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker#docker)。

> **仅供参考。** 应用展示的模型估算值可能与实际测得的激素水平不同。请与医生讨论治疗决定。
