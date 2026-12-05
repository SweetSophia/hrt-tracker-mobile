# HRT Tracker Mobile

[English](./README.md) · 简体中文

**HRT Tracker Mobile** 是 [Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker) 的独立 Android 移植版，由 Askarys 的 [SweetSophia](https://github.com/SweetSophia) 维护。它把上游的记录工具和激素水平模型直接带到手机上。应用及所需资源随 APK 一起安装，首次启动也可以离线使用，无需服务器、账号、局域网或 Tailscale 连接。

## Android 版功能

### 用药、提醒与计划

- **安排用药时间。** 在「用药方案」里打开「设置用药时间」，按本地时间安排每次用药。「概览」会逐条显示当天的用药和计划时间，可分别记录或跳过，跳过后还能撤销。新方案可以从今天开始。修改已有的用药时间后，新安排从明天起生效。
- **导出日历文件。** 在「用药方案」里点「在日历里提醒我」，应用会离线生成 `.ics` 文件，再通过 Android 系统文件选择器保存。日历事件的标题会写明药物名称，以及剂量或贴片释放速率。用日历应用打开文件即可导入。用药方案变动后，可重新导出并导入。如果日历里还有旧提醒，可以在日历应用里删掉。
- **离线用药提醒。** 在「设置 → 常规设置」里开启「用药提醒」并允许通知。Android 会按当前模式的用药时间提醒你，通知里不显示用药详情。点开通知即可查看对应的那次用药，确认后再记录。精确提醒不可用时，Android 可能会晚一点发出通知。看到「允许精确提醒」时，可以点进去设置 Android 的闹钟权限。
- **编辑本次用药。** 在「概览」里点快捷记录按钮旁的「编辑」，就能为本次记录填入实际使用的剂量或贴片释放速率。
- **桌面用药小组件。** 可以按药物和用药时间分别添加小组件，同一种药的早晚两次也可以分开放。今天用药后，点「记录用药」就能记下实际时间，提前用药也可以记。用药提醒可以不开。还没编辑过的小组件记录可以撤销。之前有一次没记时，可以点「核对本次用药」。每个小组件都有四种背景可选，设置方法见「设置 → 帮助 → 小组件」。
- **没有固定时间也能快速记录。** 给用药方案里没设时间的药物添加小组件时，选择「快速记录」。用药后点一下就能记下实际时间。小组件按方案里的用药频率记录，最近一条还没编辑过的小组件记录可以撤销。
- **桌面激素水平小组件。** 可以显示激素水平估算值，也可以查看最近一次的雌二醇或睾酮化验结果。小尺寸方便快速看数值。有曲线数据时，把估算小组件拉高就能看到过去 24 小时的变化。每个小组件都能单独选择显示内容和背景。
- **图表与用药计划。** 查看激素水平随时间变化的估算曲线，与化验结果对照，也可以制定用药计划、管理库存和试算不同方案。换贴片时可以一并记录揭下旧贴片的时间。

### 记录与导出

- **本机记录。** 女性化和男性化模式都能记录用药和化验结果。记录加密保存在本机的 SQLCipher 数据库中，密钥由 Android Keystore 保护。
- **小数输入。** 记录用药或填写化验结果时，`1,5` 和 `1.5` 都会保存为 `1.5`。英文界面遇到 `1,234` 这类有歧义的写法时会提示调整格式。
- **完整备份。** 通过 Android 系统文件选择器保存两种模式的记录，以及用药方案、药品库存、校准数据和可恢复的设置。可以保存为明文 JSON，也可以用密码保护。恢复时可合并或替换本机数据。丢失密码后就无法恢复受保护的备份。也支持导入网页版和早期 Android 预览版导出的兼容备份。
- **自定义 PDF 报告。** 导出时可按日期范围、药物和检查项目筛选。实测结果图表和估算浓度图表可以分别添加。保存前可以先核对所选项和记录数量。PDF 在手机上离线生成，语言跟随应用设置。

### 日常使用

- **主题配色。** 可以选陶土色、梅紫色或青绿色，搭配浅色、深色或跟随系统模式。完整备份也会保存所选配色。
- **手机操作与十种语言。** 支持 Android 返回操作。小屏手机调大字号后，「记录」和「检查」的标题以及底部标签会按需换行。触屏上的记录按钮至少有 48 × 48 dp 的触控区域。可选简体中文、繁体中文、粤语、英语、德语、日语、韩语、土耳其语、俄语和乌克兰语。
- **桌面快捷方式。** 首次设置完成后，长按应用图标，点「新增用药」即可打开表单，点「保存」后才会写入记录。快捷方式会使用应用所选语言。
- **可选的更新检查。** 在「设置 → 关于」里可以检查 Android 版更新。自动检查默认关闭，开启后会读取 GitHub 上的公开发布信息。有更新时，可以在应用内点「下载」，保存校验后的 APK，再打开安装。

## 下载 Android 版

[下载已签名的 Android 安装包（1.8.0）](https://github.com/SweetSophia/hrt-tracker-mobile/releases/download/android-v1.8.0/hrt-tracker-1.8.0.apk) · [查看英文和简体中文更新说明](https://github.com/SweetSophia/hrt-tracker-mobile/releases/tag/android-v1.8.0)

HRT Tracker 支持 Android 7.0 及以上版本。桌面快捷方式需要 Android 7.1 及以上版本，且手机桌面需支持应用快捷方式。如果已经装过正式版或 **HRT Tracker** 签名测试版，打开安装包，点「更新」即可。Android 包名为 `org.askarys.hrttracker`。iPhone 版计划在后续阶段推出。

## 构建与贡献

使用 [`.node-version`](./.node-version) 中指定的 Node 版本、JDK 21 和 Android SDK Platform 36。在仓库根目录构建调试预览版：

```sh
npm ci
npm run android:sync
npm run build:mobile:offline-beta
./android/gradlew -p android -PofflineBeta :app:assembleOfflineBeta
```

预览版 APK 位于 `android/app/build/outputs/apk/offlineBeta/app-offlineBeta.apk`，以调试包名 `org.askarys.hrttracker.spike.offlinebeta` 安装。以上命令只构建调试预览版。正式版（`org.askarys.hrttracker`）的对齐与签名步骤见 [Android 签名指南](./docs/mobile/15-offline-beta-preview.md#build-and-sign-the-release-apk)。运行 `npm test` 执行单元测试，运行 `npm run test:e2e:mobile` 在浏览器中验证移动版构建。

欢迎参与 Android 测试、报告问题、翻译、反馈无障碍问题，也欢迎贡献设计、文档和代码。请参阅[贡献指南](./CONTRIBUTING.md)或[提交问题](https://github.com/SweetSophia/hrt-tracker-mobile/issues/new/choose)。反馈问题时请使用示例数据。

## 上游项目与致谢

Android 版通过 Capacitor 打包共享的 React 界面和 TypeScript 模型。存储、文件选择和应用生命周期由 Android 平台适配层处理，便于审查和移植网页版的后续改动。集成过程记录在[上游同步日志](./docs/upstream/SYNC-LOG.md)中。

[Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker) 是上游网页项目。网页版、桌面版、云备份和分享链接的说明见其 README。原始记录工具和药代动力学模型来自 LaoZhong-Mihari 的 [HRT-Recorder](https://github.com/LaoZhong-Mihari/HRT-Recorder-online) 与[药代动力学模型仓库](https://github.com/LaoZhong-Mihari/HRT-Recorder-PKcomponent-Test)。另请参阅[算法说明](./Algorithm%20Explanation.md)和 [MIT 许可证](./LICENSE)。

### Docker

如需自行部署网页端，请参阅[上游 Docker 指南](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker#docker)。

> **仅供参考。** 应用展示的模型估算值可能与实际测得的激素水平不同。请与医生讨论治疗方案。
