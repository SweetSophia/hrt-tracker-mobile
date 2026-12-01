# HRT Tracker Mobile

[English](./README.md) · 简体中文

**HRT Tracker Mobile** 是 [Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker) 的独立 Android 移植版，由 Askarys 的 [SweetSophia](https://github.com/SweetSophia) 维护。它把上游的记录工具和激素水平模型直接带到手机上。应用及所需资源随 APK 一起安装，首次启动也可以离线使用，无需服务器、账号、局域网或 Tailscale 连接。

## Android 版功能

- **本机记录。** 支持女性化和男性化模式，可以记录用药和化验结果。记录加密保存在本机的 SQLCipher 数据库中，数据库密钥由 Android Keystore 保护。
- **图表与用药计划。** 查看随时间变化的激素水平估算，与化验结果对照，并使用用药计划、库存和方案试算功能。换贴片时，也可以顺手把揭下旧贴片的时间一起记下来。
- **小数输入。** 记用药或填化验结果时，输入 `1,5` 或 `1.5` 都会记成 `1.5`。遇到英文界面里的 `1,234` 这类有歧义的写法，应用会提示你改一下再保存。
- **主题配色。** 可以选陶土色、梅紫色或青绿色，搭配浅色、深色或跟随系统。完整备份也会保存你选好的配色。
- **可迁移的备份。** 通过 Android 系统文件选择器备份两种模式的记录、药品库存和设置。可以保存为明文 JSON，也可以给备份加密。还原完整备份时，可以选择合并或替换本机记录。网页版和早期 Android 预览版导出的兼容备份也能导入。
- **可选的更新检查。** 在「设置 → 关于」里可以检查 Android 版有没有更新。自动检查默认关闭，开启后会读取 GitHub 上的公开发布信息。
- **手机操作与十种语言。** 支持 Android 返回操作。在小屏手机上调大字号后，「记录」和「检查」的标题以及底部标签放不下时会换行。触屏上，记录用的按钮至少有 48 × 48 dp 的点击范围。可选简体中文、繁体中文、粤语、英语、德语、日语、韩语、土耳其语、俄语和乌克兰语。
- **桌面快捷方式。** 首次设置完成后，长按应用图标，点「新增用药」就能打开表单，点「保存」才会记下来。快捷方式会使用你在应用里选的语言。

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
