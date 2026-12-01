# Android 1.6.0 verification

The signed APK for `org.askarys.hrttracker` advances the version code from 13 to 14. It requires Android 7.0 (API 24) or later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-1.6.0.apk` | `9661f896662074411b977b1219261601dcf5a1377948496710c380958c6f645d` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

Android's signing tool verified the v2 and v3 signatures. The certificate matches the published 1.5.0 APK. The APK passed the 16 KiB ZIP alignment check. All 223 packaged web assets matched the offline build byte for byte. All four packaged SQLCipher native libraries have a minimum ELF load alignment of 16 KiB. Android app backup, cleartext traffic, and WebView debugging are disabled.

## Signed offline upgrade

On an Android 16 emulator with no active network, we saved a synthetic dose and lab result in the published 1.5.0 APK. Installing the signed 1.6.0 APK in place preserved the app's Android ID and first installation time. Both records were visible after a cold launch on 1.6.0.

The signed app accepted two local dose times, displayed them as separate slots in Overview, and opened the editor for an individual dose. Android granted notification permission after we enabled dose reminders. Settings showed the option for precise timing.

We saved a password-protected complete backup in Android Downloads. We selected it through the import picker, unlocked it with the chosen password, and completed Merge. The app retained the existing medication plan.

## Automated checks and screenshots

Vitest passed 2,016 tests, with four expected failures and 20 skips. All 151 mobile browser tests and 14 focused browser tests for password-protected backups and timed plans passed. Both TypeScript projects, ESLint, Prettier, version consistency, and the Android release build passed.

The eight screenshots are direct captures from the signed app on Android 16. The English and Simplified Chinese sets each show scheduled dose times, Android reminder settings, editing a dose from Overview, and password-protected complete backup. The captures use synthetic records.
