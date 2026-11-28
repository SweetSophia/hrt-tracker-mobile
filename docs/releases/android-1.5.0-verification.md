# Android 1.5.0 verification

The signed APK for `org.askarys.hrttracker` advances the version code from 12 to 13. It requires Android 7.0 (API 24) or later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-1.5.0.apk` | `f7e6fe6014868ac796e62744ed50ac848d131d09ef44b167b8e6813d909677e5` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

Android's signing tool verified the v2 and v3 signatures. The certificate matches the published 1.4.0 APK. The APK passed the 16 KiB ZIP alignment check. Every ELF load segment in the four packaged SQLCipher libraries has 16 KiB alignment. The libraries match the published 1.4.0 APK byte for byte. All 208 packaged web assets matched the offline build byte for byte, including the PDF renderer. The release manifest disables Android app backup, cleartext traffic, and app debugging. The packaged Capacitor configuration disables WebView debugging.

On an Android 17 emulator (API 37, x86-64, 16 KiB memory pages), the signed APK displayed the language picker and Overview. With the WebView renderer running, the Android socket table showed no WebView DevTools socket for the app process.

## Signed offline upgrade

On an Android 16 emulator with no active network, we saved a synthetic dose and lab result in the published 1.4.0 APK. Installing the signed 1.5.0 APK in place preserved the app's Android user ID and first installation time. Both records were visible after a cold launch on 1.5.0.

We exported a complete backup through Android's file picker and deleted both synthetic records. **Merge** preserved the device's deletions. **Replace this device from a complete backup** brought the dose and lab result back in History and Labs.

On the same offline emulator, we saved two PDFs through Android's file picker. One contained the filtered records with graphs off. The other rendered the measured estradiol result and the estimated level as separate graphs.

## Automated checks and screenshots

Vitest passed 1,922 tests, with four expected failures and 20 skips. All 108 mobile browser tests passed. In the desktop browser run, 105 tests passed on the first attempt. The `renders XSS payloads as text and never executes them` case in `e2e/entropy-xss.spec.ts` and the `encrypted export waits for cancelled before exposing a new password` case in `e2e/export-files.spec.ts` passed on retry and again in a separate run with retries disabled. The two TypeScript projects, ESLint, Prettier, version consistency, web build, bundle size check, and Android release build passed.

The English and Simplified Chinese screenshots show the PDF options in the mobile bundle and the first page of a report exported from each locale. The examples use synthetic records.
