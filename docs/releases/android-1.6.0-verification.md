# Android 1.6.0 verification

The signed APK for `org.askarys.hrttracker` advances the version code from 13 to 14. It requires Android 7.0 (API 24) or later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-1.6.0.apk` | `9661f896662074411b977b1219261601dcf5a1377948496710c380958c6f645d` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

`apksigner verify --verbose --print-certs` verified the APK's v2 and v3 signatures and confirmed that its signing certificate matches the published 1.5.0 APK. `zipalign -c -P 16 4` passed. All 223 packaged web assets matched the offline build byte for byte.

We extracted the four `lib/*/libsqlcipher.so` files from the signed APK and checked each with `readelf -lW`. Each library also matches its counterpart in the published 1.5.0 APK byte for byte.

| ABI           | Minimum `LOAD` alignment |
| ------------- | ------------------------ |
| `arm64-v8a`   | `0x4000` (16 KiB)        |
| `armeabi-v7a` | `0x4000` (16 KiB)        |
| `x86`         | `0x4000` (16 KiB)        |
| `x86_64`      | `0x4000` (16 KiB)        |

`aapt2 dump xmltree` confirmed the manifest disables Android app backup and cleartext traffic. The packaged Capacitor configuration sets `android.webContentsDebuggingEnabled` to `false`.

The signed APK cold-launched to the language picker with no active default network on two Android 17 Google Play x86-64 `user` images. `getconf PAGE_SIZE` measured 4,096 bytes on API 37.0 and 16,384 bytes on API 37.2. While the picker was visible, neither image showed a WebView DevTools socket for the app process in `/proc/net/unix`. The Android 16 `userdebug` screenshot emulator exposed a DevTools socket under Chromium’s development-image policy. [Chromium WebView implementation](https://github.com/chromium/chromium/blob/133.0.6943.137/android_webview/glue/java/src/com/android/webview/chromium/SharedStatics.java#L110-L116)

## Signed offline upgrade

On an Android 16 emulator with no active network, we saved a synthetic dose and lab result in the published 1.5.0 APK. The numeric Android app ID (`appId` or `userId`) and first installation time in `adb shell dumpsys package` matched before and after the in-place update. Both records were visible after a cold launch on 1.6.0.

The signed app accepted two local dose times, displayed them as separate slots in Overview, and opened the editor for an individual dose. Android granted notification permission after we enabled dose reminders. Settings showed the option for precise timing.

We saved a password-protected complete backup in Android Downloads. We selected it through the import picker, unlocked it with the chosen password, and completed Merge. The app retained the existing medication plan.

## Automated checks and screenshots

Vitest passed 2,016 tests, with four expected failures and 20 skips. All 124 desktop Chromium tests and 151 mobile browser tests passed locally. Both TypeScript projects, ESLint, Prettier, the web build (`npm run build`), and the bundle budget and precache check (`npm run size`) passed. The Android Gradle release build passed when producing the signed APK above.

`python3 scripts/set_version.py --check` verified the upstream web and desktop versions. All six `tests/mobile/releaseMetadata.test.ts` cases passed with the published 1.5.0 metadata as the Android version baseline.

The eight screenshots are direct captures from the signed app on Android 16. The English and Simplified Chinese sets each show scheduled dose times, Android reminder settings, editing a dose from Overview, and password-protected complete backup. The dose-time screenshots show the same expanded plan in both languages. The Chinese capture uses the Simplified Chinese (China) system locale and displays the time fields as 08:00 and 20:00. Both backup screenshots use a masked synthetic password and show the enabled save button. The captures use synthetic records.
