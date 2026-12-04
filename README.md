# HRT Tracker Mobile

English · [简体中文](./README.zh-CN.md)

**HRT Tracker Mobile** is the independent Android port of [Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker), maintained by [SweetSophia](https://github.com/SweetSophia) at Askarys. It brings the upstream tracker and its hormone level model directly to your phone. The app is bundled in the APK and works offline from first launch, so you can use it without a server, an account, or a LAN or Tailscale connection.

## Android features

### Doses, reminders, and planning

- **Dose times.** In **Medication plan**, turn on **Set dose times** to set a local time for each dose. **Overview** shows each of today's scheduled doses on its own row with the planned time. You can log or skip each dose separately and undo a skip. A new plan can start today. Changes to an existing timed schedule start tomorrow.
- **Calendar export.** In **Medication plan**, tap **Remind me in my calendar** to create an `.ics` file offline and save it using Android's file picker. Event titles include medication names and doses or patch release rates. Open the file in your calendar app to import the events. After a schedule change, export and import an updated file, then remove any old reminders that remain in your calendar.
- **Offline dose reminders.** Turn on **Dose reminders** in **Settings → General** and allow notifications. The app schedules reminders for your active tracker mode. Notifications use generic text to keep medication names and doses private. Tap a reminder to review the matching dose before logging it. Android may deliver reminders late when precise timing is unavailable. Tap **Allow precise timing** when shown to open Android's alarm permission settings.
- **Edit a dose from Overview.** Tap **Edit** next to the logging button to record the dose or patch release rate you used for that entry.
- **Home-screen dose widgets.** Pin a tile for each medication and scheduled time, including separate morning and evening tiles for the same medication. Tap **Log dose** after taking today’s dose to record the actual time, including when you take it early. Dose reminders are optional. You can undo an unchanged widget entry, open a logged dose to edit, or tap **Review dose** when an earlier dose needs attention. Each tile has four background choices. See **Settings → Help → Widgets** for setup.
- **Quick log without a dose time.** Choose **Quick log** for a medication in your plan that has no set time. A tap logs it at the current time. The tile follows your plan’s frequency and offers **Undo** for the latest unchanged entry from the widget.
- **Home-screen hormone widget.** Choose an estimated level or your latest supported lab result. Keep an estimate tile compact for a quick reading or make it taller to show the last 24 hours when graph data is available. Each widget has its own data source and background.
- **Charts and planning.** View estimated hormone levels over time, compare estimates with labs, and use medication plans, supplies, and what-if forecasts. When logging a patch change, you can record removing the previous patch in the same step.

### Records and exports

- **On-device records.** Log doses and lab results in feminizing and masculinizing modes. Records are encrypted at rest in a local SQLCipher database with a key protected by Android Keystore.
- **Decimal entry.** Enter a dose or lab result as `1,5` or `1.5`. Both save the same value. Ambiguous entries such as `1,234` in English show a format hint.
- **Complete backups.** Use Android's file picker to save records from both modes, plans, supplies, calibration, and portable settings as readable JSON or a password-protected backup. Choose to merge or replace when restoring. Losing the password makes the protected backup unrecoverable. You can also import compatible backups from the web tracker and earlier Android previews.
- **Custom PDF exports.** Choose a date range, medications, and lab measurements. Add optional graphs for measured results and estimated levels. Review your selections and record counts before saving. The app generates the PDF offline in your app language.

### Using the app

- **Color themes.** Choose Terracotta, Plum, or Teal with Light, Dark, or System. Complete backups include your saved palette.
- **Phone controls and ten languages.** On a narrow phone with text enlarged, History and Labs headings and the bottom tab labels wrap when needed. Logging buttons have 48 dp touch targets on touch screens. The app also supports Android Back. The interface offers Simplified Chinese, Traditional Chinese, Cantonese, English, German, Japanese, Korean, Turkish, Russian, and Ukrainian.
- **Launcher shortcut.** After initial setup, long-press the app icon and choose **Add dose**. The shortcut uses your app language and opens the dose form. Tap **Save** to record the dose.
- **Optional update checks.** Check for new Android releases in **Settings → About**. Automatic checks are off by default and use public release information from GitHub. When an update is available, tap **Download** to save the verified APK, then open it to install.

## Download for Android

[Download the signed Android APK (1.8.0)](https://github.com/SweetSophia/hrt-tracker-mobile/releases/download/android-v1.8.0/hrt-tracker-1.8.0.apk) · [Release notes in English and Simplified Chinese](https://github.com/SweetSophia/hrt-tracker-mobile/releases/tag/android-v1.8.0)

HRT Tracker runs on Android 7.0 or newer. The shortcut requires Android 7.1 or newer and a compatible launcher. To update an earlier signed release or the private **HRT Tracker** beta, open the APK and choose **Update**. The Android package ID is `org.askarys.hrttracker`. An iPhone version is planned.

## Build and contribute

Use the Node version in [`.node-version`](./.node-version), JDK 21, and Android SDK Platform 36. Build the debug preview from the repository root:

```sh
npm ci
npm run android:sync
npm run build:mobile:offline-beta
./android/gradlew -p android -PofflineBeta :app:assembleOfflineBeta
```

The preview APK is at `android/app/build/outputs/apk/offlineBeta/app-offlineBeta.apk` and installs as the debug package `org.askarys.hrttracker.spike.offlinebeta`. These commands build the debug preview target only; the release target (`org.askarys.hrttracker`) is aligned and signed with the project keystore as described in the [Android signing guide](./docs/mobile/15-offline-beta-preview.md#build-and-sign-the-release-apk). Run `npm test` for unit tests and `npm run test:e2e:mobile` for browser checks of the mobile bundle.

Android testing, issue reports, translations, accessibility feedback, design, documentation, and code are welcome. Start with the [contributor guide](./CONTRIBUTING.md) or [open an issue](https://github.com/SweetSophia/hrt-tracker-mobile/issues/new/choose). Use sample records when reporting a problem.

## Upstream and attribution

The Android app bundles the shared React interface and TypeScript model in Capacitor. Android storage, file picking, and lifecycle adapters live at the platform boundary so changes from the web project can be reviewed and brought over. The [upstream sync log](./docs/upstream/SYNC-LOG.md) records that process.

[Oyama's HRT Tracker](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker) is the upstream web project. Its README covers the hosted web app, desktop versions, cloud backup, and share links. The original tracker and pharmacokinetic work come from [LaoZhong-Mihari's HRT-Recorder](https://github.com/LaoZhong-Mihari/HRT-Recorder-online) and [PK model repository](https://github.com/LaoZhong-Mihari/HRT-Recorder-PKcomponent-Test). See the [algorithm explanation](./Algorithm%20Explanation.md) and [MIT license](./LICENSE).

### Docker

For self-hosting the web tracker, follow the [upstream Docker guide](https://github.com/xunxunProjects/Oyama-s-HRT-Tracker#docker).

> **For information only.** The app shows model estimates that can differ from measured hormone levels. Discuss treatment decisions with a clinician.
