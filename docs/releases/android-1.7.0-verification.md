# Android 1.7.0 verification

The signed APK for `org.askarys.hrttracker` advances the version code from 14 to 15. It requires Android 7.0 (API 24) or later and targets API 36. The build uses public main at `3eba5a9` with the Android version bump in this release.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-1.7.0.apk` | `f959ef6af89b2b9acf83f795f7b67eaa4087076fa9c4bfb080f01ad3b61271dd` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

`apksigner` verified the APK's v2 and v3 signatures. Its certificate matches the published 1.6.0 APK. `zipalign -c -P 16 4` passed. The 226 packaged web assets match the offline build byte for byte. All four `libsqlcipher.so` files match 1.6.0, and `readelf -lW` reported at least `0x4000` alignment for every load segment.

The manifest disables Android app backup and cleartext traffic. The packaged Capacitor configuration disables WebView debugging.

## Signed offline upgrade

On a disposable Android 17 Google Play x86-64 emulator with 16 KiB memory pages (`getconf PAGE_SIZE` returned 16384), we first installed the published 1.6.0 APK and checked its SHA-256. With airplane mode on, Wi-Fi and mobile data off, and no active default network, we saved a synthetic dose and lab result. We installed 1.7.0 in place with `adb install -r`. The numeric Android app ID and first installation time matched across the update. Both records appeared on 1.7.0 after a cold launch.

We saved another synthetic dose and lab result on 1.7.0. All four records were still present after force-stopping and reopening the app.

We exported a complete backup through Android Files. After deleting the two synthetic lab rows, Merge preserved the local deletions. **Replace this device from a complete backup** restored both lab rows through the file picker. History still showed two dose rows.

**Settings → Help → Widgets** opened offline with its bundled illustration. The APK's compiled widget metadata includes `home_screen` and `not_keyguard`.

We confirmed the installed APK matched the SHA-256 above and pinned a **Scheduled dose** tile in Pixel Launcher for a due synthetic 08:00 dose. With the app in the background and no active default network, tapping **Log dose** kept the launcher in front. Reopening History showed exactly one new dose. Tapping **Undo** from the tile returned it to **Log dose**. After a cold launch, History showed the two original dose records and the widget entry was gone.

## Automated checks and screenshots

Vitest passed 2,074 tests, with four expected failures and 20 skips. All six release metadata cases passed with the published 1.6.0 version as the baseline. All 156 mobile Chromium cases and 49 Android release-variant JVM tests passed. The opt-in upstream policy and renderer replay checks passed.

Both TypeScript projects, Prettier, ESLint (zero errors and 333 warnings), web and Android builds, the web bundle budget and precache check, and upstream version consistency passed.

The English and Simplified Chinese widget screenshots are the synthetic examples from PR #47. Both attached PNGs match the committed images byte for byte. GitHub's Markdown renderer returned both images with localized alt text.
