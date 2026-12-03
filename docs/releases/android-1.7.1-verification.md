# Android 1.7.1 verification

The signed APK for `org.askarys.hrttracker` advances the version code from 15 to 16. It requires Android 7.0 (API 24) or later and targets API 36.

| Artifact                | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `hrt-tracker-1.7.1.apk` | `b5263d049ca8e60a6370b02399744d21c04629fb6db67ec36377ac88097a536c` |
| Signing certificate     | `6200ccd2efe6120d78b386298729d98d88dd5c4db4acb5c3adb3bf1d8bd2dac5` |

`apksigner` verified the APK with the same signing certificate as public 1.7.0. The APK passed `zipalign -c -P 16 4`.

## Signed offline upgrade

We reproduced the old landscape sidebar in the public 1.7.0 APK on an Android 17 emulator with 16 KiB pages and no active default network. After installing 1.7.1 in place and cold-starting it in landscape, the sidebar displayed **HRT Tracker** and the purple butterfly. The bundled sidebar image matches the Android launcher icon byte for byte.

The numeric Android app ID and first installation time matched across the upgrade. The two synthetic doses were still visible in landscape History, and both synthetic lab results were visible after rotating back to portrait.

## Automated checks

Vitest passed 2,074 tests, with four expected failures and 20 skips. All eight mobile logging and layout browser tests passed. Both TypeScript checks, ESLint, the web build and bundle budget, and upstream version consistency passed.
